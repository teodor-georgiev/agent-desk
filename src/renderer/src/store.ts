import { create } from 'zustand'
import type {
  AgentEvent,
  AttachmentImage,
  AvailableCommand,
  BackendId,
  BackendInfo,
  CloneRepoResult,
  ConfigOptionView,
  ModesView,
  PermissionOption,
  PlanEntry,
  ProjectUpload,
  SessionSummary,
  Theme,
  ToolCallInfo
} from '../../shared/types'
import { parseSlashInput, resolveSlashDispatch, slashCommandText } from './lib/slash'

export type Item =
  | { kind: 'user'; id: string; text: string; images?: string[] }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  | { kind: 'thought'; id: string; text: string; streaming: boolean; startedAt?: number; durationMs?: number }
  | { kind: 'tool'; id: string; toolCall: ToolCallInfo }
  | { kind: 'plan'; id: string; entries: PlanEntry[] }
  | { kind: 'error'; id: string; text: string }

export interface PendingPermission {
  requestId: string
  toolCall?: Partial<ToolCallInfo> & { id?: string }
  options: PermissionOption[]
}

export interface SubagentState {
  id: string
  title?: string
  role?: string
  description?: string
  cwd?: string
  prompt?: string
  state?: string
  stopReason?: string
  text?: string
  items?: Item[]
  usage?: { used?: number; size?: number; cost?: number; currency?: string }
  turns?: number
  toolUses?: number
  durationMs?: number
  updatedAt?: number
}

export interface SessionState {
  id: string
  backend: BackendId
  cwd: string
  title?: string
  loading?: boolean
  /** Optimistic pane created before the backend session exists. */
  starting?: boolean
  items: Item[]
  busy: boolean
  queue: string[]
  pendingSteer?: string
  plan?: PlanEntry[]
  subagents?: SubagentState[]
  stopReason?: string
  configOptions: ConfigOptionView[]
  modes: ModesView | null
  availableCommands?: AvailableCommand[]
  pendingPermissions: PendingPermission[]
  usage?: { used?: number; size?: number; cost?: number; currency?: string }
  hintSent?: boolean
  lastDelegateCount?: number
}

const DATA_VIZ_HINT =
  '[agent-desk chat UI] This chat renders rich visuals natively. When showing data, you may include: ' +
  'a fenced code block with language `chart` containing a JSON chart spec: ' +
  '{"type":"bar|hbar|grouped|stacked|line|area|pie|donut","title":"...","subtitle":"...","unit":"..."} ' +
  'plus either "data":[{"label":"A","value":10,"color":"#4a7fe8"},...] (simple bar/hbar/pie/donut; ' +
  'optional "colors":[...] or per-item "color") or "labels":[...] with "series":[{"name":"...","values":[...],"color":"#..."},...] ' +
  '(grouped/stacked/line/area); optional "showValues":true; ' +
  'a fenced code block with language `csv` (first row is the header) renders as a styled table; ' +
  'LaTeX math renders via $inline$ and $$display$$ (or \\(...\\) / \\[...\\]); markdown pipe tables render as styled tables. ' +
  'Prefer these over ASCII art when presenting data.'

let seq = 0
const nid = (): string => `i${++seq}`
let tmpSeq = 0
const tempSessionId = (): string => `tmp:${Date.now().toString(36)}-${++tmpSeq}`

function loadTheme(): Theme {
  try {
    const v = localStorage.getItem('agent-desk-theme')
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* ignore */
  }
  return 'dark'
}

function loadBusyEnter(): 'steer' | 'queue' {
  try {
    const v = localStorage.getItem('agent-desk-busy-enter')
    if (v === 'steer' || v === 'queue') return v
  } catch {
    /* ignore */
  }
  return 'steer'
}

function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem('agent-desk-sidebar-collapsed') === '1'
  } catch {
    return false
  }
}

function loadStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function loadStringMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    return obj && typeof obj === 'object' ? (obj as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function loadGridCols(): number {
  try {
    const v = Number(localStorage.getItem('agent-desk-grid-cols'))
    if (Number.isInteger(v) && v >= 0 && v <= 4) return v
  } catch {
    /* ignore */
  }
  return 0
}

const DEFAULT_MODES_KEY = 'agent-desk-default-modes'

function loadDefaultModes(): Record<string, string> {
  const raw = loadStringMap(DEFAULT_MODES_KEY)
  const out: Record<string, string> = {}
  for (const [backend, mode] of Object.entries(raw)) {
    if (typeof mode === 'string' && mode.trim()) out[backend] = mode
  }
  return out
}

const AUTO_DELEGATE_MAX = 10

function delegationDirective(maxAgents: number): string {
  return (
    '[agent-desk · delegation mode]\n' +
    'Do not do all the work alone. Split this task and delegate independent parts to subagents in parallel using your native subagent tool ' +
    '(Claude Code: the Task tool with an appropriate subagent_type; Codex: spawn subagents; Command Code: the agent/subagent tool). ' +
    `Run at most ${maxAgents} subagents concurrently (hard limit ${maxAgents}; fewer if the task has fewer independent parts). ` +
    'Give each subagent a complete, self-contained prompt with a disjoint scope; avoid duplicate work across them; ' +
    'then wait for their results, verify them yourself, and integrate them.'
  )
}

function withDelegation(text: string, maxAgents: number): string {
  return `${delegationDirective(maxAgents)}\n\n${text}`
}

/**
 * Always-on automatic delegation: estimate the task's complexity from the
 * prompt and choose how many subagents to allow (0 = let the main agent do it
 * alone; plans/architecture get larger teams up to AUTO_DELEGATE_MAX).
 */
function estimateDelegation(text: string): { count: number; reason: string } {
  const t = text.trim()
  const lower = t.toLowerCase()
  if (t.length < 20) return { count: 0, reason: 'too short to delegate' }

  const explicit = lower.match(
    /\b(?:use|spawn|run|send|delegate(?: to)?)\s+(?:up to\s+)?(\d{1,2})\s+(?:sub-?agents?|agents?|workers?)\b/
  )
  if (explicit) {
    const n = Math.max(1, Math.min(AUTO_DELEGATE_MAX, Math.round(Number(explicit[1]))))
    return { count: n, reason: `prompt asked for ${n} agents` }
  }

  let score = 0
  const signals: string[] = []
  if (t.length > 120) {
    score += 1
    signals.push('long prompt')
  }
  if (t.length > 320) {
    score += 1
    signals.push('very long prompt')
  }
  if (t.length > 900) {
    score += 1
    signals.push('huge prompt')
  }

  const bullets = (t.match(/(^|\n)\s*(?:\d+[.)]|[-*•])\s+\S/g) || []).length
  if (bullets >= 2) {
    score += 1
    signals.push(`${bullets} list items`)
  }
  if (bullets >= 4) {
    score += 2
    signals.push('many list items')
  }
  if (bullets >= 8) {
    score += 2
    signals.push('very many list items')
  }

  const multiRe =
    /\b(multiple|several|all the|each|every|across|modules?|components?|files?|folders?|subprojects?|packages?|datasets?|experiments?|benchmarks?|audit|migrat\w*|refactor\w*|research|survey|compare|comparison|analysis|analy[sz]e|implement|build|design|investigate|evaluate|optimi[sz]e|milestones?|phases?|epics?|workstreams?|requirements?)\b/g
  const multi = (lower.match(multiRe) || []).length
  if (multi >= 2) {
    score += 1
    signals.push('multi-part scope')
  }
  if (multi >= 4) {
    score += 1
    signals.push('broad scope')
  }

  const ands = (lower.match(/\band\b|&|\+|\balso\b/g) || []).length
  if (ands >= 2) {
    score += 1
    signals.push('multiple asks')
  }
  if (ands >= 4) {
    score += 1
    signals.push('many asks')
  }

  const planLike =
    /\b(plan|planning|roadmap|architecture|blueprint|strategy|technical design|design doc|implementation plan|work breakdown|project plan|migration plan|milestones?|multi-phase)\b/.test(
      lower
    )
  if (planLike) {
    score += 5
    signals.push('plan / architecture')
    if (bullets >= 4 || multi >= 4) {
      score += 3
      signals.push('plan with many parts')
    }
  }

  if (/\b(sub-?agents?|swarm|team of|parallel|delegate|split)\b/.test(lower)) {
    score += 2
    signals.push('asks for agents/parallel')
  }

  const trivialQ = /^(what|why|who|when|where|is |are |can |does |do )\b/.test(lower) && t.length < 120
  if (trivialQ) score -= 2

  if (score <= 1) {
    return { count: 0, reason: signals.length ? `simple task (${signals.join(', ')})` : 'simple task' }
  }
  let count: number
  if (score <= 3) count = 2
  else if (score <= 5) count = 3
  else if (score <= 7) count = 4
  else if (score <= 9) count = 6
  else if (score <= 11) count = 8
  else count = 10
  count = Math.min(AUTO_DELEGATE_MAX, count)
  return { count, reason: `complexity ${score} (${signals.join(', ') || 'multi-part'})` }
}

function loadProjectRepo(): string {
  try {
    return localStorage.getItem('agent-desk-project-repo') ?? ''
  } catch {
    return ''
  }
}

function projectContext(state: {
  cwd: string
  homeDir: string
  projectRepo: string
  projectMemory: string
  projectUploads: ProjectUpload[]
}): string {
  const dir = state.cwd || state.homeDir || '~'
  const lines: string[] = ['[agent-desk · project context]', `Project folder: ${dir}`]
  if (state.projectRepo.trim()) {
    lines.push(
      `GitHub repository: ${state.projectRepo.trim()} (this project's repository — clone/pull it here if the folder is empty, and work inside it).`
    )
  }
  const uploads = state.projectUploads ?? []
  if (uploads.length > 0) {
    lines.push(
      `Project uploads (research papers, images, data) are in .agent-desk/uploads/: ${uploads
        .map((u) => u.name)
        .join(', ')} — read and use those files directly from that folder.`
    )
  }
  if (state.projectMemory.trim()) {
    lines.push(
      'Shared project memory from earlier sessions: .agent-desk/MEMORY.md — READ THIS FILE FIRST so you continue previous progress instead of starting over, and append a short note there when you finish.'
    )
  } else {
    lines.push(
      'Shared project memory: .agent-desk/MEMORY.md — read it if it exists, and append your findings there so future sessions keep the progress.'
    )
  }
  lines.push(
    '[agent-desk · rules] Never close, kill or restart the running agent-desk app/window (no taskkill/Stop-Process on electron.exe, no closing the window, no relaunch). To implement and test changes to agent-desk, use the isolated QA instance (`npm run qa`, builds into out-qa with its own profile); the live window\'s auto-build/hot-reload is paused while QA is running. Only apply updates to the live app via the Update button when the user asks.'
  )
  return lines.join('\n')
}

export function autoGridCols(n: number): number {
  if (n <= 1) return 1
  if (n <= 4) return 2
  if (n <= 9) return 3
  return 4
}

export function effectiveGridCols(n: number, pref: number): number {
  if (n <= 0) return 1
  return pref > 0 ? Math.min(pref, n) : autoGridCols(n)
}

function closeThoughts(items: Item[]): Item[] {
  return items.map((it) =>
    it.kind === 'thought' && it.streaming
      ? { ...it, streaming: false, durationMs: Date.now() - (it.startedAt ?? Date.now()) }
      : it
  )
}

function newSessionState(id: string, backend: BackendId, cwd: string): SessionState {
  return {
    id,
    backend,
    cwd,
    items: [],
    busy: false,
    queue: [],
    configOptions: [],
    modes: null,
    pendingPermissions: []
  }
}

interface AppState {
  backends: BackendInfo[]
  backend: BackendId
  cwd: string
  homeDir: string
  projectMemory: string
  projectUploads: ProjectUpload[]
  projectRepo: string
  projectOpen: boolean
  sessions: Record<string, SessionState>
  order: string[]
  activeId: string | null
  sidebarSessions: SessionSummary[]
  sidebarLoading: boolean
  toast: string | null
  fullscreen: boolean
  theme: Theme
  busyEnter: 'steer' | 'queue'
  sidebarCollapsed: boolean
  paletteOpen: boolean
  pinned: string[]
  archived: string[]
  titleOverrides: Record<string, string>
  terminalOpen: boolean
  gridCols: number
  defaultModes: Record<string, string>
  updating: boolean
  isQa: boolean
  terminalLogin: { backend: BackendId; nonce: number } | null

  loadBackends: () => Promise<void>
  setBackend: (b: BackendId) => void
  setCwd: (cwd: string) => void
  pickCwd: () => Promise<void>
  loadProject: (dir?: string) => Promise<void>
  setProjectRepo: (repo: string) => void
  saveProjectMemory: (text: string) => Promise<void>
  addProjectUploads: () => Promise<void>
  cloneProjectRepo: () => Promise<string | null>
  setProjectOpen: (open: boolean) => void
  captureLearning: (sessionId: string) => Promise<void>
  refreshSessions: () => Promise<void>
  newSession: () => Promise<void>
  openSession: (summary: SessionSummary) => Promise<void>
  reloadSession: (sessionId?: string) => Promise<void>
  activateSession: (id: string) => void
  closePane: (id: string) => void
  movePane: (dragId: string, targetId: string, after: boolean) => void
  sendPrompt: (text: string, sessionId?: string, images?: AttachmentImage[]) => Promise<void>
  cancel: (sessionId?: string) => Promise<void>
  flushSession: (sessionId: string) => Promise<void>
  removeQueued: (sessionId: string, index: number) => void
  promoteQueued: (sessionId: string, index: number) => Promise<void>
  reorderQueued: (sessionId: string, from: number, to: number) => void
  toggleSidebar: () => void
  setPaletteOpen: (open: boolean) => void
  togglePin: (id: string) => void
  archiveSession: (id: string) => void
  unarchiveSession: (id: string) => void
  renameSession: (id: string, title: string) => void
  deleteSession: (summary: SessionSummary) => Promise<void>
  copyLastReply: (sessionId?: string) => Promise<void>
  toggleTerminal: (open?: boolean) => void
  updateApp: () => Promise<void>
  openLogin: () => void
  clearTerminalLogin: () => void
  setGridCols: (n: number) => void
  clearPlan: (sessionId?: string) => void
  answerPermission: (requestId: string, optionId: string | null, sessionId?: string) => Promise<void>
  setConfig: (configId: string, value: string, sessionId?: string) => Promise<void>
  setMode: (modeId: string, sessionId?: string) => Promise<void>
  setDefaultMode: (backend: BackendId, modeId: string | null) => void
  handleEvent: (ev: AgentEvent) => void
  setToast: (t: string | null) => void
  setFullscreen: (v: boolean) => void
  toggleFullscreen: () => Promise<void>
  setTheme: (t: Theme) => void
  setBusyEnter: (m: 'steer' | 'queue') => void
}

function reduceBatch(state: AppState, batch: AgentEvent[]): AppState {
  if (batch.length === 0) return state
  const sessions: Record<string, SessionState> = { ...state.sessions }
  const drafts = new Map<string, SessionState>()
  let order: string[] | undefined
  let activeId: string | undefined
  let sidebarSessions: SessionSummary[] | undefined
  let toast: string | undefined
  let changed = false

  const draftFor = (sid: string): SessionState | null => {
    const existing = drafts.get(sid)
    if (existing) return existing
    const cur = sessions[sid]
    if (!cur) return null
    const d: SessionState = {
      ...cur,
      items: [...cur.items],
      pendingPermissions: [...cur.pendingPermissions]
    }
    drafts.set(sid, d)
    changed = true
    return d
  }

  const closeThoughtsInPlace = (items: Item[]): void => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.kind === 'thought' && it.streaming) {
        items[i] = { ...it, streaming: false, durationMs: Date.now() - (it.startedAt ?? Date.now()) }
      }
    }
  }

  const subagentFor = (d: SessionState, id: string): SubagentState => {
    const list = [...(d.subagents ?? [])]
    const idx = list.findIndex((x) => x.id === id)
    if (idx < 0) {
      const created: SubagentState = { id }
      list.push(created)
      d.subagents = list
      return created
    }
    const copy = { ...list[idx] }
    list[idx] = copy
    d.subagents = list
    return copy
  }

  const subagentLaunchOf = (tc: ToolCallInfo): { role: string; title: string; prompt?: string } | null => {
    const ri: any = tc.rawInput
    if (!ri || typeof ri !== 'object') return null
    const type = typeof ri.subagent_type === 'string' && ri.subagent_type.trim() ? ri.subagent_type.trim() : ''
    const isAgentTool = /^agent$/i.test((tc.title ?? '').trim()) || !!type
    if (!isAgentTool) return null
    const prompt = typeof ri.prompt === 'string' ? ri.prompt : undefined
    if (!prompt && !type) return null
    const role = type || 'general'
    const title =
      typeof ri.description === 'string' && ri.description.trim() ? ri.description.trim() : tc.title || role
    return { role, title, prompt }
  }

  const subagentStateOf = (status: ToolCallInfo['status']): string =>
    status === 'completed' ? 'idle' : status === 'failed' ? 'failed' : status === 'in_progress' ? 'running' : 'pending'

  const closeSubStreaming = (sub: SubagentState): void => {
    if (!sub.items) return
    let any = false
    const next = sub.items.map((it) => {
      if ((it.kind === 'assistant' || it.kind === 'thought') && it.streaming) {
        any = true
        return { ...it, streaming: false } as Item
      }
      return it
    })
    if (any) sub.items = next
  }

  const deepText = (v: unknown, depth = 0): string => {
    if (depth > 5 || v == null) return ''
    if (typeof v === 'string') return v
    if (Array.isArray(v)) {
      return v
        .map((x) => deepText(x, depth + 1))
        .filter(Boolean)
        .join('\n')
    }
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>
      if (typeof o.text === 'string' && (o.type === 'text' || o.type === undefined)) return o.text
      if (o.content !== undefined) return deepText(o.content, depth + 1)
      if (o.output !== undefined) return deepText(o.output, depth + 1)
      if (o.result !== undefined) return deepText(o.result, depth + 1)
    }
    return ''
  }

  const parseSubResult = (
    raw: string
  ): { text: string; used?: number; turns?: number; toolUses?: number; durationMs?: number } => {
    let text = raw
    let used: number | undefined
    let turns: number | undefined
    let toolUses: number | undefined
    let durationMs: number | undefined
    const m = raw.match(/<usage>([\s\S]*?)<\/usage>/)
    if (m) {
      const inner = m[1]
      const n = (k: string): number | undefined => {
        const mm = inner.match(new RegExp(k + ':\\s*(\\d+)'))
        return mm ? Number(mm[1]) : undefined
      }
      used = n('total_tokens')
      toolUses = n('tool_uses')
      turns = n('turns')
      durationMs = n('duration_ms')
      text = raw.replace(/<usage>[\s\S]*?<\/usage>/g, '').trim()
    }
    return { text, used, turns, toolUses, durationMs }
  }

  const subAppendChunk = (sub: SubagentState, text: string, thought: boolean): void => {
    sub.items = [...(sub.items ?? [])]
    const items = sub.items
    const closeKind = thought ? 'assistant' : 'thought'
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.kind === closeKind && it.streaming) items[i] = { ...it, streaming: false }
    }
    const last = items[items.length - 1]
    if (thought) {
      if (last && last.kind === 'thought' && last.streaming) {
        items[items.length - 1] = { ...last, text: last.text + text }
      } else {
        items.push({ kind: 'thought', id: nid(), text, streaming: true, startedAt: Date.now() })
      }
    } else if (last && last.kind === 'assistant' && last.streaming) {
      items[items.length - 1] = { ...last, text: last.text + text }
    } else {
      items.push({ kind: 'assistant', id: nid(), text, streaming: true })
    }
  }

  const subSetResultText = (sub: SubagentState, text: string): void => {
    if (!text.trim()) return
    sub.items = [...(sub.items ?? [])]
    const items = sub.items
    const last = items[items.length - 1]
    if (last && last.kind === 'assistant' && text.startsWith(last.text)) {
      items[items.length - 1] = { ...last, text, streaming: false }
    } else {
      items.push({ kind: 'assistant', id: nid(), text, streaming: false })
    }
  }

  for (const ev of batch) {
    if (ev.type === 'session_started') {
      const rep = ev.replaces
      if (rep && sessions[rep]) {
        const ph = sessions[rep]
        delete sessions[rep]
        if (!sessions[ev.sessionId]) {
          sessions[ev.sessionId] = {
            ...ph,
            id: ev.sessionId,
            backend: ev.backend,
            cwd: ev.cwd,
            starting: false,
            loading: false
          }
        }
        order = order ?? [...state.order]
        const oi = order.indexOf(rep)
        if (oi >= 0) order[oi] = ev.sessionId
        order = order.filter((x, i, arr) => arr.indexOf(x) === i)
        if (state.activeId === rep) activeId = ev.sessionId
        changed = true
        continue
      }
      if (sessions[ev.sessionId]) continue
      sessions[ev.sessionId] = newSessionState(ev.sessionId, ev.backend, ev.cwd)
      order = order ?? [...state.order]
      if (!order.includes(ev.sessionId)) order.push(ev.sessionId)
      changed = true
      continue
    }
    if (!ev.sessionId) {
      if (ev.type === 'error') {
        const active = state.activeId
        if (active && (drafts.get(active) ?? sessions[active])) {
          const d = draftFor(active)!
          d.items.push({ kind: 'error', id: nid(), text: ev.message })
        } else {
          toast = ev.message
          changed = true
        }
      }
      continue
    }
    const cur = drafts.get(ev.sessionId) ?? sessions[ev.sessionId]
    if (!cur) continue

    switch (ev.type) {
      case 'message_chunk': {
        const d = draftFor(ev.sessionId)!
        closeThoughtsInPlace(d.items)
        const last = d.items[d.items.length - 1]
        if (last && last.kind === 'assistant' && last.streaming) {
          d.items[d.items.length - 1] = { ...last, text: last.text + ev.text }
        } else {
          d.items.push({ kind: 'assistant', id: nid(), text: ev.text, streaming: true })
        }
        break
      }
      case 'thought_chunk': {
        const d = draftFor(ev.sessionId)!
        const last = d.items[d.items.length - 1]
        if (last && last.kind === 'thought' && last.streaming) {
          d.items[d.items.length - 1] = { ...last, text: last.text + ev.text }
        } else {
          d.items.push({ kind: 'thought', id: nid(), text: ev.text, streaming: true, startedAt: Date.now() })
        }
        break
      }
      case 'tool_call': {
        const d = draftFor(ev.sessionId)!
        closeThoughtsInPlace(d.items)
        const launch = subagentLaunchOf(ev.toolCall)
        if (launch) {
          const sub = subagentFor(d, `tool:${ev.toolCall.id}`)
          sub.role = launch.role
          sub.title = launch.title
          if (launch.prompt) sub.prompt = launch.prompt
          sub.state = subagentStateOf(ev.toolCall.status)
          sub.updatedAt = Date.now()
          break
        }
        const idx = d.items.findIndex((it) => it.kind === 'tool' && it.toolCall.id === ev.toolCall.id)
        if (idx >= 0) {
          const t = d.items[idx] as Extract<Item, { kind: 'tool' }>
          d.items[idx] = { ...t, toolCall: ev.toolCall }
        } else {
          d.items.push({ kind: 'tool', id: nid(), toolCall: ev.toolCall })
        }
        break
      }
      case 'tool_call_update': {
        const d = draftFor(ev.sessionId)!
        const idx = d.items.findIndex((it) => it.kind === 'tool' && it.toolCall.id === ev.toolCallId)
        if (idx >= 0) {
          const t = d.items[idx] as Extract<Item, { kind: 'tool' }>
          d.items[idx] = { ...t, toolCall: { ...t.toolCall, ...ev.patch } }
          break
        }
        const subId = `tool:${ev.toolCallId}`
        if (d.subagents?.some((x) => x.id === subId)) {
          const sub = subagentFor(d, subId)
          if (ev.patch.status) sub.state = subagentStateOf(ev.patch.status)
          const rawTxt = deepText(ev.patch.content) || deepText(ev.patch.rawOutput)
          if (rawTxt) {
            const parsed = parseSubResult(rawTxt)
            if (parsed.text) subSetResultText(sub, parsed.text)
            if (parsed.used != null) sub.usage = { ...(sub.usage ?? {}), used: parsed.used }
            if (parsed.turns != null) sub.turns = parsed.turns
            if (parsed.toolUses != null) sub.toolUses = parsed.toolUses
            if (parsed.durationMs != null) sub.durationMs = parsed.durationMs
          }
          if (ev.patch.status && ev.patch.status !== 'in_progress' && ev.patch.status !== 'pending') {
            closeSubStreaming(sub)
            if (sub.state === 'pending' || sub.state === 'running') sub.state = 'idle'
          }
          sub.updatedAt = Date.now()
        }
        break
      }
      case 'plan': {
        const d = draftFor(ev.sessionId)!
        d.plan = ev.entries
        const last = d.items[d.items.length - 1]
        if (last && last.kind === 'plan') {
          d.items[d.items.length - 1] = { ...last, entries: ev.entries }
        } else {
          d.items.push({ kind: 'plan', id: nid(), entries: ev.entries })
        }
        break
      }
      case 'permission_request': {
        const d = draftFor(ev.sessionId)!
        d.pendingPermissions.push({ requestId: ev.requestId, toolCall: ev.toolCall, options: ev.options })
        break
      }
      case 'permission_resolved': {
        const d = draftFor(ev.sessionId)!
        d.pendingPermissions = d.pendingPermissions.filter((p) => p.requestId !== ev.requestId)
        break
      }
      case 'mode_changed': {
        if (!cur.modes) break
        const d = draftFor(ev.sessionId)!
        d.modes = { ...d.modes!, current: ev.modeId }
        break
      }
      case 'config_options': {
        const d = draftFor(ev.sessionId)!
        d.configOptions = ev.options
        break
      }
      case 'session_title': {
        const d = draftFor(ev.sessionId)!
        d.title = ev.title
        sidebarSessions = (sidebarSessions ?? [...state.sidebarSessions]).map((s) =>
          s.id === ev.sessionId ? { ...s, title: ev.title } : s
        )
        break
      }
      case 'available_commands': {
        const d = draftFor(ev.sessionId)!
        d.availableCommands = ev.commands
        break
      }
      case 'usage': {
        const d = draftFor(ev.sessionId)!
        d.usage = { used: ev.used, size: ev.size, cost: ev.cost, currency: ev.currency }
        break
      }
      case 'subagent_update': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        if (ev.title !== undefined) sub.title = ev.title
        if (ev.role !== undefined) sub.role = ev.role
        if (ev.description !== undefined) sub.description = ev.description
        if (ev.cwd !== undefined) sub.cwd = ev.cwd
        if (ev.state !== undefined) {
          sub.state = ev.state
          if (ev.state !== 'running' && ev.state !== 'pending') closeSubStreaming(sub)
        }
        if (ev.stopReason !== undefined) sub.stopReason = ev.stopReason
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_prompt': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        sub.prompt = ev.text
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_chunk': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        subAppendChunk(sub, ev.text, !!ev.thought)
        if (!ev.thought) {
          sub.text = ((sub.text ?? '') + ev.text).slice(-1200)
        }
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_tool': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        sub.items = [...(sub.items ?? [])]
        const sidx = sub.items.findIndex((it) => it.kind === 'tool' && it.toolCall.id === ev.toolCall.id)
        if (sidx >= 0) {
          const t = sub.items[sidx] as Extract<Item, { kind: 'tool' }>
          sub.items[sidx] = { ...t, toolCall: ev.toolCall }
        } else {
          sub.items.push({ kind: 'tool', id: nid(), toolCall: ev.toolCall })
        }
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_tool_update': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        sub.items = [...(sub.items ?? [])]
        const sidx = sub.items.findIndex((it) => it.kind === 'tool' && it.toolCall.id === ev.toolCallId)
        if (sidx >= 0) {
          const t = sub.items[sidx] as Extract<Item, { kind: 'tool' }>
          sub.items[sidx] = { ...t, toolCall: { ...t.toolCall, ...ev.patch } }
        }
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_usage': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        sub.usage = { used: ev.used, size: ev.size, cost: ev.cost, currency: ev.currency }
        sub.updatedAt = Date.now()
        break
      }
      case 'subagent_result': {
        const d = draftFor(ev.sessionId)!
        const sub = subagentFor(d, ev.subagentId)
        if (ev.text) subSetResultText(sub, ev.text)
        if (ev.state) sub.state = ev.state
        if (ev.role && !sub.role) sub.role = ev.role
        if (ev.used != null) sub.usage = { ...(sub.usage ?? {}), used: ev.used }
        if (ev.turns != null) sub.turns = ev.turns
        if (ev.toolUses != null) sub.toolUses = ev.toolUses
        if (ev.durationMs != null) sub.durationMs = ev.durationMs
        closeSubStreaming(sub)
        sub.updatedAt = Date.now()
        break
      }
      case 'turn_end': {
        const d = draftFor(ev.sessionId)!
        closeThoughtsInPlace(d.items)
        for (let i = 0; i < d.items.length; i++) {
          const it = d.items[i]
          if (it.kind === 'assistant' || it.kind === 'thought') {
            if (it.streaming) d.items[i] = { ...it, streaming: false }
          }
        }
        d.busy = false
        d.stopReason = ev.stopReason
        break
      }
      case 'error': {
        const d = draftFor(ev.sessionId)!
        d.items.push({ kind: 'error', id: nid(), text: ev.message })
        break
      }
      default:
        break
    }
  }

  if (!changed) return state
  for (const [sid, d] of drafts) sessions[sid] = d
  const next: AppState = { ...state, sessions }
  if (order) next.order = order
  if (activeId !== undefined) next.activeId = activeId
  if (sidebarSessions) next.sidebarSessions = sidebarSessions
  if (toast !== undefined) next.toast = toast
  return next
}

const pendingReplay = new Map<string, AgentEvent[]>()
let eventQueue: AgentEvent[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null

export const useApp = create<AppState>((set, get) => ({
  backends: [],
  backend: 'commandcode',
  cwd: '',
  homeDir: '',
  projectMemory: '',
  projectUploads: [],
  projectRepo: loadProjectRepo(),
  projectOpen: false,
  sessions: {},
  order: [],
  activeId: null,
  sidebarSessions: [],
  sidebarLoading: false,
  toast: null,
  fullscreen: false,
  theme: loadTheme(),
  busyEnter: loadBusyEnter(),
  sidebarCollapsed: loadSidebarCollapsed(),
  paletteOpen: false,
  pinned: loadStringArray('agent-desk-pinned'),
  archived: loadStringArray('agent-desk-archived'),
  titleOverrides: loadStringMap('agent-desk-titles'),
  terminalOpen: (() => {
    try {
      return localStorage.getItem('agent-desk-terminal-open') === '1'
    } catch {
      return false
    }
  })(),
  gridCols: loadGridCols(),
  defaultModes: loadDefaultModes(),
  updating: false,
  isQa: false,
  terminalLogin: null,

  async loadBackends() {
    try {
      const backends = await window.agentApi.getBackends()
      const isQa = await window.agentApi.isQa().catch(() => false)
      const current = get().backend
      const firstAvail = backends.find((b) => b.available)?.id ?? current
      const keep = backends.find((b) => b.id === current)?.available ? current : firstAvail
      set({ backends, backend: keep, isQa })
      void window.agentApi.prewarm(keep, get().cwd || undefined).catch(() => {})
    } catch (e) {
      set({ toast: `Failed to load backends: ${String((e as Error)?.message ?? e)}` })
    }
  },

  setBackend(b) {
    set({ backend: b })
    void window.agentApi.prewarm(b, get().cwd || undefined).catch(() => {})
  },

  setCwd(cwd) {
    set({ cwd })
    void window.agentApi.prewarm(get().backend, cwd || undefined).catch(() => {})
    void get().loadProject(cwd)
  },

  async pickCwd() {
    const dir = await window.agentApi.pickFolder()
    if (dir) {
      set({ cwd: dir })
      void window.agentApi.prewarm(get().backend, dir).catch(() => {})
      void get().loadProject(dir)
    }
  },

  async loadProject(dir) {
    try {
      const st = await window.agentApi.projectLoad(dir ?? (get().cwd || undefined))
      set({
        homeDir: st.dir || '',
        projectMemory: st.memory ?? '',
        projectUploads: st.uploads ?? []
      })
    } catch {
      /* ignore */
    }
  },

  setProjectRepo(repo) {
    const r = repo.trim()
    set({ projectRepo: r })
    try {
      localStorage.setItem('agent-desk-project-repo', r)
    } catch {
      /* ignore */
    }
  },

  async saveProjectMemory(text) {
    await window.agentApi.projectWriteMemory(get().cwd || undefined, text).catch(() => {})
    set({ projectMemory: text })
  },

  async addProjectUploads() {
    try {
      const uploads = await window.agentApi.projectAddUploads(get().cwd || undefined)
      set({ projectUploads: uploads })
    } catch (e) {
      set({ toast: `Could not add files: ${String((e as Error)?.message ?? e)}` })
    }
  },

  async cloneProjectRepo() {
    const repo = get().projectRepo.trim()
    if (!repo) {
      set({ toast: 'Set a GitHub repository URL first' })
      return null
    }
    set({ toast: 'Cloning repository…' })
    const res: CloneRepoResult = await window.agentApi
      .projectCloneRepo(get().cwd || undefined, repo)
      .catch((e): CloneRepoResult => ({ ok: false, error: String((e as Error)?.message ?? e) }))
    if (res.ok && res.path) {
      set({ cwd: res.path, toast: null })
      await get().loadProject(res.path)
      return res.path
    }
    set({ toast: `Clone failed: ${res.error ?? 'unknown error'}` })
    return null
  },

  setProjectOpen(open) {
    set({ projectOpen: open })
  },

  async captureLearning(sessionId) {
    const s = get().sessions[sessionId]
    if (!s) return
    const assistant = [...s.items].reverse().find((it) => it.kind === 'assistant' && it.text.trim())
    if (!assistant || assistant.kind !== 'assistant') return
    const user = [...s.items].reverse().find((it) => it.kind === 'user' && it.text.trim())
    const asked = user && user.kind === 'user' ? user.text.trim().slice(0, 220) : ''
    const outcome = assistant.text.trim().slice(0, 700)
    const title = s.title?.trim() || 'Session'
    const when = new Date().toLocaleString()
    const entry = `## ${when} — ${title}\n- Session: ${sessionId}\n- Asked: ${asked || '(n/a)'}\n- Outcome: ${outcome}`
    const targetDir = s.cwd || ''
    try {
      const mem = await window.agentApi.projectAppendMemory(targetDir || undefined, entry)
      if (targetDir.toLowerCase() === (get().cwd || '').toLowerCase()) set({ projectMemory: mem })
    } catch {
      /* ignore */
    }
  },

  async refreshSessions() {
    const { backend } = get()
    set({ sidebarLoading: true })
    try {
      const sessions = await window.agentApi.listSessions(backend)
      sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      set({ sidebarSessions: sessions })
    } catch (e) {
      set({ sidebarSessions: [], toast: `Session list failed: ${String((e as Error)?.message ?? e)}` })
    } finally {
      set({ sidebarLoading: false })
    }
  },

  async newSession() {
    const { cwd, backend, defaultModes } = get()
    const tempId = tempSessionId()
    const placeholder: SessionState = {
      ...newSessionState(tempId, backend, cwd),
      starting: true
    }
    set((st) => ({
      sessions: { ...st.sessions, [tempId]: placeholder },
      order: [...st.order, tempId],
      activeId: tempId,
      toast: null
    }))
    try {
      const mode = defaultModes[backend]
      const opts = mode ? { cwd, mode, clientTempId: tempId } : { cwd, clientTempId: tempId }
      const res = await window.agentApi.createSession(backend, opts)
      const stNow = get()
      const stillOpen = stNow.order.includes(tempId) || stNow.order.includes(res.sessionId)
      if (!stillOpen) {
        window.agentApi.disposeSession(res.sessionId).catch(() => {})
        set((st) => {
          const sessions = { ...st.sessions }
          delete sessions[tempId]
          delete sessions[res.sessionId]
          return { sessions }
        })
        return
      }
      set((st) => {
        const sessions = { ...st.sessions }
        const ph = sessions[tempId]
        const existing = sessions[res.sessionId]
        if (ph) delete sessions[tempId]
        const base = ph ?? existing ?? newSessionState(res.sessionId, backend, cwd)
        const session: SessionState = {
          ...base,
          id: res.sessionId,
          backend,
          cwd,
          starting: false,
          loading: false,
          configOptions: res.configOptions,
          modes: res.modes ?? base.modes ?? null,
          availableCommands: res.availableCommands ?? base.availableCommands ?? []
        }
        sessions[res.sessionId] = session
        const mapped = st.order.map((x) => (x === tempId ? res.sessionId : x))
        const order = mapped.filter((x, i, arr) => arr.indexOf(x) === i)
        if (!order.includes(res.sessionId)) order.push(res.sessionId)
        return {
          sessions,
          order,
          activeId: st.activeId === tempId ? res.sessionId : st.activeId
        }
      })
      void get().refreshSessions()
      const after = get().sessions[res.sessionId]
      if (after && !after.busy && (after.pendingSteer || after.queue.length > 0)) {
        void get().flushSession(res.sessionId)
      }
    } catch (e) {
      set((st) => {
        const sessions = { ...st.sessions }
        delete sessions[tempId]
        const order = st.order.filter((x) => x !== tempId)
        const activeId = st.activeId === tempId ? (order[order.length - 1] ?? null) : st.activeId
        return { sessions, order, activeId, toast: `Could not start session: ${String((e as Error)?.message ?? e)}` }
      })
    }
  },

  async openSession(summary) {
    const st = get()
    const addOrder = (order: string[]): string[] => (order.includes(summary.id) ? order : [...order, summary.id])
    if (st.sessions[summary.id]) {
      set({ activeId: summary.id, order: addOrder(st.order) })
      return
    }
    const placeholder = newSessionState(summary.id, summary.backend, summary.cwd ?? st.cwd)
    placeholder.title = summary.title
    placeholder.loading = true
    set({ sessions: { ...st.sessions, [summary.id]: placeholder }, order: addOrder(st.order), activeId: summary.id })
    try {
      const res = await window.agentApi.loadSession(summary.backend, summary.id, summary.cwd)
      const replay = pendingReplay.get(summary.id) ?? []
      pendingReplay.delete(summary.id)
      set((s) => {
        const cur = s.sessions[summary.id]
        if (!cur) return {}
        const base: AppState = {
          ...s,
          sessions: {
            ...s.sessions,
            [summary.id]: {
              ...cur,
              configOptions: res.configOptions,
              modes: res.modes ?? cur.modes,
              availableCommands: res.availableCommands ?? cur.availableCommands ?? [],
              loading: false
            }
          }
        }
        return reduceBatch(base, replay)
      })
      const afterOpen = get().sessions[summary.id]
      if (afterOpen && !afterOpen.busy && (afterOpen.pendingSteer || afterOpen.queue.length > 0)) {
        void get().flushSession(summary.id)
      }
    } catch (e) {
      pendingReplay.delete(summary.id)
      set((s) => {
        const next = { ...s.sessions }
        delete next[summary.id]
        const order = s.order.filter((x) => x !== summary.id)
        const active = s.activeId === summary.id ? (order[order.length - 1] ?? null) : s.activeId
        return { sessions: next, order, activeId: active, toast: `Resume failed: ${String((e as Error)?.message ?? e)}` }
      })
    }
  },

  async reloadSession(sessionId) {
    const { activeId, sessions } = get()
    const sid = sessionId ?? activeId
    if (!sid) return
    const cur = sessions[sid]
    if (!cur) return
    set((s) => {
      const c = s.sessions[sid]
      if (!c) return {}
      return {
        sessions: {
          ...s.sessions,
          [sid]: { ...c, items: [], pendingPermissions: [], busy: false, stopReason: undefined, loading: true }
        }
      }
    })
    try {
      const res = await window.agentApi.reloadSession(sid)
      const replay = pendingReplay.get(sid) ?? []
      pendingReplay.delete(sid)
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return {}
        const base: AppState = {
          ...s,
          sessions: {
            ...s.sessions,
            [sid]: {
              ...c,
              configOptions: res.configOptions,
              modes: res.modes ?? c.modes,
              availableCommands: res.availableCommands ?? c.availableCommands ?? [],
              loading: false
            }
          }
        }
        return reduceBatch(base, replay)
      })
    } catch (e) {
      pendingReplay.delete(sid)
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return { toast: `Reload failed: ${String((e as Error)?.message ?? e)}` }
        return {
          sessions: { ...s.sessions, [sid]: { ...c, loading: false } },
          toast: `Reload failed: ${String((e as Error)?.message ?? e)}`
        }
      })
    }
  },

  activateSession(id) {
    set({ activeId: id })
  },

  closePane(id) {
    set((s) => {
      const idx = s.order.indexOf(id)
      if (idx < 0) return {}
      const order = s.order.filter((x) => x !== id)
      let activeId = s.activeId
      if (s.activeId === id) {
        activeId = order[Math.min(idx, order.length - 1)] ?? null
      }
      return { order, activeId }
    })
  },

  movePane(dragId, targetId, after) {
    set((s) => {
      if (dragId === targetId) return {}
      const order = s.order.filter((x) => x !== dragId)
      const ti = order.indexOf(targetId)
      if (ti < 0) return {}
      order.splice(after ? ti + 1 : ti, 0, dragId)
      return { order }
    })
  },

  async sendPrompt(text, sessionId, images) {
    const { activeId, sessions, busyEnter } = get()
    const sid = sessionId ?? activeId
    const t = text.trim()
    const hasImages = !!(images && images.length > 0)
    if (!sid || (!t && !hasImages)) return
    const cur = sessions[sid]
    if (!cur) return
    if (cur.starting || cur.loading) {
      if (!t) return
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return {}
        return { sessions: { ...s.sessions, [sid]: { ...c, queue: [...(c.queue ?? []), t] } } }
      })
      return
    }
    const slash = hasImages ? null : parseSlashInput(t)
    if (slash && cur.busy) {
      set({ toast: `Cannot run /${slash.name} while the agent is working — wait for the current turn to finish.` })
      return
    }
    if (cur.busy) {
      if (!t) return
      if (busyEnter === 'steer') {
        set((s) => {
          const c = s.sessions[sid]
          if (!c) return {}
          return { sessions: { ...s.sessions, [sid]: { ...c, pendingSteer: t } } }
        })
        await window.agentApi.cancel(sid).catch(() => {})
        const after = get().sessions[sid]
        if (after && !after.busy) void get().flushSession(sid)
      } else {
        set((s) => {
          const c = s.sessions[sid]
          if (!c) return {}
          return { sessions: { ...s.sessions, [sid]: { ...c, queue: [...(c.queue ?? []), t] } } }
        })
      }
      return
    }
    const item: Item = {
      kind: 'user',
      id: nid(),
      text: t,
      ...(hasImages ? { images: images!.map((im) => `data:${im.mimeType};base64,${im.data}`) } : {})
    }
    set((s) => {
      const c = s.sessions[sid]
      if (!c) return {}
      return {
        sessions: {
          ...s.sessions,
          [sid]: { ...c, items: [...c.items, item], busy: true, stopReason: undefined }
        }
      }
    })
    const withHint = !cur.hintSent && t.length > 0 && !slash
    let outbound = t
    if (slash) {
      const dispatch = resolveSlashDispatch(slash.name, cur.availableCommands ?? [])
      const target = dispatch.kind === 'agent' ? dispatch.name : slash.name
      outbound = slashCommandText(target, slash.args)
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return {}
        return { sessions: { ...s.sessions, [sid]: { ...c, lastDelegateCount: 0 } } }
      })
    } else if (t.length > 0) {
      const st = get()
      outbound = `${projectContext({
        cwd: st.cwd,
        homeDir: st.homeDir,
        projectRepo: st.projectRepo,
        projectMemory: st.projectMemory,
        projectUploads: st.projectUploads
      })}\n\n${outbound}`
      const decision = estimateDelegation(t)
      const n = decision.count
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return {}
        return { sessions: { ...s.sessions, [sid]: { ...c, lastDelegateCount: n } } }
      })
      if (n > 0) outbound = withDelegation(outbound, n)
    }
    if (withHint) outbound = `${outbound}\n\n${DATA_VIZ_HINT}`
    if (withHint) {
      set((s) => {
        const c = s.sessions[sid]
        if (!c) return {}
        return { sessions: { ...s.sessions, [sid]: { ...c, hintSent: true } } }
      })
    }
    window.agentApi.prompt(sid, outbound, hasImages ? images : undefined).catch(() => {})
  },

  async flushSession(sid) {
    const s = get().sessions[sid]
    if (!s || s.busy || s.starting || s.loading) return
    if (s.pendingSteer) {
      const t = s.pendingSteer
      set((st) => {
        const c = st.sessions[sid]
        if (!c) return {}
        return { sessions: { ...st.sessions, [sid]: { ...c, pendingSteer: undefined } } }
      })
      await get().sendPrompt(t, sid)
      return
    }
    if (s.queue && s.queue.length > 0) {
      const [t, ...rest] = s.queue
      set((st) => {
        const c = st.sessions[sid]
        if (!c) return {}
        return { sessions: { ...st.sessions, [sid]: { ...c, queue: rest } } }
      })
      await get().sendPrompt(t, sid)
    }
  },

  removeQueued(sessionId, index) {
    set((s) => {
      const c = s.sessions[sessionId]
      if (!c) return {}
      return { sessions: { ...s.sessions, [sessionId]: { ...c, queue: c.queue.filter((_, i) => i !== index) } } }
    })
  },

  async promoteQueued(sessionId, index) {
    const cur = get().sessions[sessionId]
    if (!cur) return
    const item = cur.queue[index]
    if (!item) return
    set((s) => {
      const c = s.sessions[sessionId]
      if (!c) return {}
      return {
        sessions: {
          ...s.sessions,
          [sessionId]: { ...c, queue: c.queue.filter((_, i) => i !== index), pendingSteer: item }
        }
      }
    })
    await window.agentApi.cancel(sessionId).catch(() => {})
    const after = get().sessions[sessionId]
    if (after && !after.busy) void get().flushSession(sessionId)
  },

  reorderQueued(sessionId, from, to) {
    set((s) => {
      const c = s.sessions[sessionId]
      if (!c) return {}
      const q = [...(c.queue ?? [])]
      if (from < 0 || from >= q.length) return {}
      const [item] = q.splice(from, 1)
      const idx = Math.max(0, Math.min(to, q.length))
      q.splice(idx, 0, item)
      return { sessions: { ...s.sessions, [sessionId]: { ...c, queue: q } } }
    })
  },

  toggleSidebar() {
    const next = !get().sidebarCollapsed
    set({ sidebarCollapsed: next })
    try {
      localStorage.setItem('agent-desk-sidebar-collapsed', next ? '1' : '0')
    } catch {
      /* ignore */
    }
  },

  setPaletteOpen(open) {
    set({ paletteOpen: open })
  },

  togglePin(id) {
    set((s) => {
      const pinned = s.pinned.includes(id) ? s.pinned.filter((x) => x !== id) : [id, ...s.pinned]
      try {
        localStorage.setItem('agent-desk-pinned', JSON.stringify(pinned))
      } catch {
        /* ignore */
      }
      return { pinned }
    })
  },

  archiveSession(id) {
    const st = get()
    set((s) => {
      const archived = s.archived.includes(id) ? s.archived : [...s.archived, id]
      try {
        localStorage.setItem('agent-desk-archived', JSON.stringify(archived))
      } catch {
        /* ignore */
      }
      const pinned = s.pinned.filter((x) => x !== id)
      const sessions = { ...s.sessions }
      delete sessions[id]
      const order = s.order.filter((x) => x !== id)
      return {
        archived,
        pinned,
        sessions,
        order,
        activeId: s.activeId === id ? (order[order.length - 1] ?? null) : s.activeId
      }
    })
    if (st.sessions[id]) window.agentApi.disposeSession(id).catch(() => {})
  },

  unarchiveSession(id) {
    set((s) => {
      const archived = s.archived.filter((x) => x !== id)
      try {
        localStorage.setItem('agent-desk-archived', JSON.stringify(archived))
      } catch {
        /* ignore */
      }
      return { archived }
    })
  },

  renameSession(id, title) {
    const t = title.trim()
    set((s) => {
      const titleOverrides = { ...s.titleOverrides }
      if (t) titleOverrides[id] = t
      else delete titleOverrides[id]
      try {
        localStorage.setItem('agent-desk-titles', JSON.stringify(titleOverrides))
      } catch {
        /* ignore */
      }
      const cur = s.sessions[id]
      const sessions = cur ? { ...s.sessions, [id]: { ...cur, title: t || cur.title } } : s.sessions
      const sidebarSessions = s.sidebarSessions.map((x) => (x.id === id ? { ...x, title: t || x.title } : x))
      return { titleOverrides, sessions, sidebarSessions }
    })
  },

  async deleteSession(summary) {
    const label = get().titleOverrides[summary.id] || summary.title?.trim() || summary.id.slice(0, 8)
    const ok = window.confirm(
      `Delete "${label}"?\n\n` +
        (summary.backend === 'commandcode'
          ? 'This removes its transcript files from ~/.commandcode/projects.'
          : 'This removes it from the session list in agent-desk.')
    )
    if (!ok) return
    try {
      if (summary.backend === 'commandcode') {
        await window.agentApi.deleteSession(summary.backend, summary.id)
      }
    } catch (e) {
      set({ toast: `Delete failed: ${String((e as Error)?.message ?? e)}` })
    }
    window.agentApi.disposeSession(summary.id).catch(() => {})
    set((s) => {
      const sessions = { ...s.sessions }
      delete sessions[summary.id]
      const order = s.order.filter((x) => x !== summary.id)
      const pinned = s.pinned.filter((x) => x !== summary.id)
      const archived = s.archived.filter((x) => x !== summary.id)
      const titleOverrides = { ...s.titleOverrides }
      delete titleOverrides[summary.id]
      try {
        localStorage.setItem('agent-desk-pinned', JSON.stringify(pinned))
        localStorage.setItem('agent-desk-archived', JSON.stringify(archived))
        localStorage.setItem('agent-desk-titles', JSON.stringify(titleOverrides))
      } catch {
        /* ignore */
      }
      return {
        sessions,
        order,
        pinned,
        archived,
        titleOverrides,
        activeId: s.activeId === summary.id ? (order[order.length - 1] ?? null) : s.activeId,
        sidebarSessions: s.sidebarSessions.filter((x) => x.id !== summary.id)
      }
    })
  },

  async copyLastReply(sessionId) {
    const sid = sessionId ?? get().activeId
    if (!sid) return
    const sess = get().sessions[sid]
    if (!sess) return
    const replies = sess.items.filter((it) => it.kind === 'assistant' && !it.streaming) as Array<{
      kind: 'assistant'
      text: string
    }>
    const last = replies[replies.length - 1]
    if (!last || !last.text.trim()) {
      set({ toast: 'No reply to copy yet' })
      return
    }
    try {
      await navigator.clipboard.writeText(last.text)
      set({ toast: 'Copied last reply' })
    } catch (e) {
      set({ toast: `Copy failed: ${String((e as Error)?.message ?? e)}` })
    }
  },

  toggleTerminal(open) {
    const next = open ?? !get().terminalOpen
    set({ terminalOpen: next })
    try {
      localStorage.setItem('agent-desk-terminal-open', next ? '1' : '0')
    } catch {
      /* ignore */
    }
  },

  async updateApp() {
    if (get().updating) return
    set({ updating: true, toast: 'Rebuilding…' })
    try {
      const result = await window.agentApi.updateApp()
      if (!result.ok) set({ toast: `Update failed: ${result.error ?? 'unknown error'}` })
      else if (result.changed === 'none') set({ toast: 'Already up to date.' })
      else if (result.changed === 'renderer') set({ toast: 'Updated — reloading…' })
      else set({ toast: 'Updated — the app is restarting…' })
    } catch (e) {
      set({ toast: `Update failed: ${String((e as Error)?.message ?? e)}` })
    } finally {
      set({ updating: false })
    }
  },

  openLogin() {
    const st = get()
    const b = (st.activeId ? st.sessions[st.activeId]?.backend : undefined) ?? st.backend
    const info = st.backends.find((x) => x.id === b)
    if (info && info.available === false) {
      set({ toast: `${info.label} is not available on this machine` })
      return
    }
    set({ terminalOpen: true, terminalLogin: { backend: b, nonce: Date.now() } })
    try {
      localStorage.setItem('agent-desk-terminal-open', '1')
    } catch {
      /* ignore */
    }
  },

  clearTerminalLogin() {
    set({ terminalLogin: null })
  },

  setGridCols(n) {
    set({ gridCols: n })
    try {
      localStorage.setItem('agent-desk-grid-cols', String(n))
    } catch {
      /* ignore */
    }
  },

  clearPlan(sessionId) {
    const sid = sessionId ?? get().activeId
    if (!sid) return
    set((s) => {
      const c = s.sessions[sid]
      if (!c) return {}
      return { sessions: { ...s.sessions, [sid]: { ...c, plan: undefined } } }
    })
  },

  async cancel(sessionId) {
    const { activeId } = get()
    const sid = sessionId ?? activeId
    if (!sid) return
    set((s) => {
      const c = s.sessions[sid]
      if (!c) return {}
      return { sessions: { ...s.sessions, [sid]: { ...c, pendingSteer: undefined, queue: [] } } }
    })
    await window.agentApi.cancel(sid).catch(() => {})
  },

  async answerPermission(requestId, optionId, sessionId) {
    const { activeId, sessions } = get()
    const sid = sessionId ?? activeId
    if (!sid) return
    const cur = sessions[sid]
    if (cur) {
      set((s) => ({
        sessions: {
          ...s.sessions,
          [sid]: {
            ...cur,
            pendingPermissions: cur.pendingPermissions.filter((p) => p.requestId !== requestId)
          }
        }
      }))
    }
    await window.agentApi.respondPermission(sid, requestId, optionId).catch(() => {})
  },

  async setConfig(configId, value, sessionId) {
    const { activeId } = get()
    const sid = sessionId ?? activeId
    if (!sid) return
    try {
      const options = await window.agentApi.setConfigOption(sid, configId, value)
      set((s) => {
        const cur = s.sessions[sid]
        if (!cur) return {}
        return { sessions: { ...s.sessions, [sid]: { ...cur, configOptions: options } } }
      })
    } catch (e) {
      set({ toast: `Config failed: ${String((e as Error)?.message ?? e)}` })
    }
  },

  async setMode(modeId, sessionId) {
    const { activeId } = get()
    const sid = sessionId ?? activeId
    if (!sid) return
    try {
      await window.agentApi.setMode(sid, modeId)
      set((s) => {
        const cur = s.sessions[sid]
        if (!cur || !cur.modes) return {}
        return { sessions: { ...s.sessions, [sid]: { ...cur, modes: { ...cur.modes, current: modeId } } } }
      })
    } catch (e) {
      set({ toast: `Mode failed: ${String((e as Error)?.message ?? e)}` })
    }
  },

  setDefaultMode(backend, modeId) {
    set((s) => {
      const defaultModes = { ...s.defaultModes }
      if (modeId) defaultModes[backend] = modeId
      else delete defaultModes[backend]
      try {
        localStorage.setItem(DEFAULT_MODES_KEY, JSON.stringify(defaultModes))
      } catch {
        /* ignore */
      }
      return { defaultModes }
    })
  },

  setToast(t) {
    set({ toast: t })
  },

  setFullscreen(v) {
    set({ fullscreen: v })
  },

  async toggleFullscreen() {
    try {
      const v = await window.agentApi.toggleFullscreen()
      set({ fullscreen: v })
    } catch {
      /* ignore */
    }
  },

  setTheme(t) {
    set({ theme: t })
    document.documentElement.dataset.theme = t
    try {
      localStorage.setItem('agent-desk-theme', t)
    } catch {
      /* ignore */
    }
    void window.agentApi.setTheme(t).catch(() => {})
  },

  setBusyEnter(m) {
    set({ busyEnter: m })
    try {
      localStorage.setItem('agent-desk-busy-enter', m)
    } catch {
      /* ignore */
    }
  },

  handleEvent(ev) {
    if (ev.sessionId && get().sessions[ev.sessionId]?.loading) {
      const buf = pendingReplay.get(ev.sessionId) ?? []
      buf.push(ev)
      pendingReplay.set(ev.sessionId, buf)
      return
    }
    eventQueue.push(ev)
    if (flushTimer === null) {
      flushTimer = setTimeout(() => {
        flushTimer = null
        const batch = eventQueue
        eventQueue = []
        if (batch.length === 0) return
        set((state) => {
          const next = reduceBatch(state, batch)
          return next === state ? {} : next
        })
        for (const [sid, s] of Object.entries(get().sessions)) {
          if (!s.busy && !s.loading && !s.starting && (s.pendingSteer || (s.queue && s.queue.length > 0))) {
            void get().flushSession(sid)
          }
        }
        const ended = new Set<string>()
        for (const ev of batch) if (ev.type === 'turn_end' && ev.sessionId) ended.add(ev.sessionId)
        for (const sid of ended) void get().captureLearning(sid)
      }, 16)
    }
  }
}))
