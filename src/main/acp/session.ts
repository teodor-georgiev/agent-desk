import { spawn, type ChildProcess } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import crypto from 'node:crypto'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { ClientContext, SessionNotification, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import type {
  AgentEvent,
  AttachmentImage,
  AvailableCommand,
  BackendId,
  ConfigOptionView,
  ModesView,
  PlanEntry,
  SessionSummary,
  ToolCallInfo
} from '../../shared/types'
import type { SpawnSpec } from '../backends'

export interface AcpSessionOptions {
  backend: BackendId
  spawnSpec: SpawnSpec
  cwd: string
  emit: (ev: AgentEvent) => void
  log?: (line: string) => void
}

interface PendingPermission {
  sessionId: string
  resolve: (response: RequestPermissionResponse) => void
}

function contentText(content: unknown): string {
  if (!content || typeof content !== 'object') return ''
  const c = content as { type?: string; text?: string }
  if (c.type === 'text' && typeof c.text === 'string') return c.text
  return ''
}

function contentTexts(content: unknown): string {
  const out: string[] = []
  const push = (c: unknown): void => {
    if (!c) return
    if (typeof c === 'string') {
      out.push(c)
      return
    }
    if (Array.isArray(c)) {
      for (const x of c) push(x)
      return
    }
    const text = contentText(c)
    if (text) out.push(text)
  }
  push(content)
  return out.filter((s) => s.trim().length > 0).join('\n')
}

function planEntriesFromTodoCall(u: any): PlanEntry[] | null {
  let raw = u?.rawInput
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return null
    }
  }
  const todos = raw && typeof raw === 'object' ? (raw as { todos?: unknown }).todos : undefined
  if (!Array.isArray(todos) || todos.length === 0) return null
  const entries: PlanEntry[] = []
  for (const t of todos) {
    if (!t || typeof t !== 'object') return null
    const item = t as { content?: unknown; status?: unknown }
    if (typeof item.content !== 'string' || !item.content.trim()) return null
    const status = item.status === 'in_progress' ? 'in_progress' : item.status === 'completed' ? 'completed' : 'pending'
    entries.push({ content: item.content, priority: 'medium', status })
  }
  return entries.length > 0 ? entries : null
}

function normalizeStatus(status: unknown): ToolCallInfo['status'] {
  if (status === 'in_progress' || status === 'completed' || status === 'failed' || status === 'pending') return status
  return 'pending'
}

function mapLocations(locations: unknown): { path: string; line?: number }[] | undefined {
  if (!Array.isArray(locations)) return undefined
  return locations.map((l: any) => ({ path: String(l?.path ?? ''), line: typeof l?.line === 'number' ? l.line : undefined }))
}

const MAX_PAYLOAD_STR = 16000
const MAX_PAYLOAD_ITEMS = 200
const MAX_PAYLOAD_DEPTH = 8

function capPayload(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_PAYLOAD_STR
      ? value.slice(0, MAX_PAYLOAD_STR) + `\n…[truncated ${value.length - MAX_PAYLOAD_STR} chars]`
      : value
  }
  if (Array.isArray(value)) {
    if (depth >= MAX_PAYLOAD_DEPTH) return `[array of ${value.length}]`
    const out = value.slice(0, MAX_PAYLOAD_ITEMS).map((v) => capPayload(v, depth + 1))
    if (value.length > MAX_PAYLOAD_ITEMS) out.push(`[+${value.length - MAX_PAYLOAD_ITEMS} more items]`)
    return out
  }
  if (value && typeof value === 'object') {
    if (depth >= MAX_PAYLOAD_DEPTH) return '[object]'
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = capPayload(v, depth + 1)
    return out
  }
  return value
}

export function mapToolCall(u: any): ToolCallInfo {
  return {
    id: String(u.toolCallId ?? ''),
    title: String(u.title ?? ''),
    kind: u.kind ?? undefined,
    status: normalizeStatus(u.status),
    locations: mapLocations(u.locations),
    content: Array.isArray(u.content) ? (capPayload(u.content) as unknown[]) : undefined,
    rawInput: u.rawInput !== undefined ? capPayload(u.rawInput) : undefined,
    rawOutput: u.rawOutput !== undefined ? capPayload(u.rawOutput) : undefined
  }
}

export function mapToolPatch(u: any): Partial<ToolCallInfo> {
  const patch: Partial<ToolCallInfo> = {}
  if (u.title != null) patch.title = String(u.title)
  if (u.kind != null) patch.kind = String(u.kind)
  if (u.status != null) patch.status = normalizeStatus(u.status)
  if (u.locations != null) patch.locations = mapLocations(u.locations)
  if (u.content != null && Array.isArray(u.content)) patch.content = capPayload(u.content) as unknown[]
  if (u.rawInput !== undefined) patch.rawInput = capPayload(u.rawInput)
  if (u.rawOutput !== undefined) patch.rawOutput = capPayload(u.rawOutput)
  return patch
}

export function mapConfigOptions(options: unknown): ConfigOptionView[] {
  if (!Array.isArray(options)) return []
  return options.map((o: any) => ({
    id: String(o?.id ?? ''),
    name: String(o?.name ?? o?.id ?? ''),
    category: o?.category ?? undefined,
    type: o?.type === 'boolean' ? 'boolean' : 'select',
    currentValue: o?.currentValue,
    options: Array.isArray(o?.options)
      ? o.options.map((v: any) => ({
          value: String(v?.value ?? ''),
          name: String(v?.name ?? v?.value ?? ''),
          description: v?.description ?? undefined
        }))
      : undefined
  }))
}

export function mapModes(modes: any): ModesView | null {
  if (!modes) return null
  return {
    current: modes.currentModeId ?? undefined,
    available: Array.isArray(modes.availableModes)
      ? modes.availableModes.map((m: any) => ({
          id: String(m?.id ?? ''),
          name: String(m?.name ?? m?.id ?? ''),
          description: m?.description ?? undefined
        }))
      : []
  }
}

export function mapAvailableCommands(list: unknown): AvailableCommand[] {
  if (!Array.isArray(list)) return []
  const out: AvailableCommand[] = []
  for (const c of list) {
    if (!c || typeof c !== 'object') continue
    const cmd = c as any
    if (cmd.type !== undefined && cmd.type !== 'command') continue
    const name = typeof cmd.name === 'string' ? cmd.name.trim() : ''
    if (!name) continue
    out.push({
      name,
      description: typeof cmd.description === 'string' ? cmd.description : '',
      inputHint: typeof cmd.input?.hint === 'string' && cmd.input.hint.trim() ? cmd.input.hint : undefined
    })
  }
  return out
}

export class AcpSession {
  backend: BackendId
  agentInfo: { name?: string; version?: string } = {}
  capabilities: Record<string, unknown> = {}

  private opts: AcpSessionOptions
  private child: ChildProcess | null = null
  private ctx: ClientContext | null = null
  private pendingPermissions = new Map<string, PendingPermission>()
  private releaseClose: (() => void) | null = null
  private disposed = false
  private emit: (ev: AgentEvent) => void
  private log: (line: string) => void

  constructor(opts: AcpSessionOptions) {
    this.opts = opts
    this.backend = opts.backend
    this.emit = opts.emit
    this.log = opts.log ?? (() => {})
  }

  isAlive(): boolean {
    return !this.disposed && this.child !== null && this.child.exitCode === null
  }

  async start(): Promise<void> {
    const { command, args, env } = this.opts.spawnSpec
    this.log(`[acp] spawn: ${command} ${args.join(' ')}`)
    const child = spawn(command, args, {
      cwd: this.opts.cwd,
      env: { ...process.env, ...(env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.child = child

    child.stderr?.on('data', (d: Buffer) => {
      const line = String(d).trim()
      if (line) this.log('[stderr] ' + line)
    })
    child.on('error', (err) => {
      if (!this.disposed) this.emit({ type: 'error', message: `agent spawn error: ${err.message}` })
    })
    child.on('exit', (code, signal) => {
      if (!this.disposed) {
        this.emit({
          type: 'error',
          message: `agent exited (code ${code ?? 'null'}, signal ${signal ?? 'null'})`
        })
      }
      this.releaseClose?.()
    })

    const input = Readable.toWeb(child.stdout as Readable) as ReadableStream<Uint8Array>
    const output = Writable.toWeb(child.stdin as Writable) as WritableStream<Uint8Array>
    const stream = ndJsonStream(output, input)

    const app = client({ name: 'agent-desk' })
      .onNotification(methods.client.session.update, async ({ params }) => {
        this.handleUpdate(params as SessionNotification)
      })
      .onRequest(methods.client.session.requestPermission, async ({ params }) => {
        return this.handlePermissionRequest(params as RequestPermissionRequest)
      })

    let readyResolve!: () => void
    let readyReject!: (err: unknown) => void
    const ready = new Promise<void>((res, rej) => {
      readyResolve = res
      readyReject = rej
    })

    const opPromise = app
      .connectWith(stream, async (ctx) => {
        this.ctx = ctx
        try {
          const init: any = await ctx.request(methods.agent.initialize, {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: { subagents: {} },
            clientInfo: { name: 'agent-desk', version: '0.1.0' }
          } as any)
          this.agentInfo = init?.agentInfo ?? {}
          this.capabilities = (init?.agentCapabilities ?? {}) as Record<string, unknown>
          readyResolve()
        } catch (e) {
          readyReject(e)
          return
        }
        await new Promise<void>((resolve) => {
          this.releaseClose = resolve
        })
      })
      .catch((e) => {
        readyReject(e)
        if (!this.disposed) {
          this.emit({
            type: 'error',
            message: String((e as Error)?.message ?? e)
          })
        }
      })
      .finally(() => {
        readyReject(new Error('agent connection closed'))
      })

    this.opPromise = opPromise
    await ready
  }

  private opPromise: Promise<void> | null = null

  private requireCtx(): ClientContext {
    if (!this.ctx) throw new Error('agent not connected')
    return this.ctx
  }

  async newSession(cwd: string): Promise<any> {
    const res: any = await this.requireCtx().request(methods.agent.session.new, {
      cwd,
      mcpServers: []
    } as any)
    return res
  }

  async loadSession(sessionId: string, cwd: string): Promise<any> {
    const res: any = await this.requireCtx().request(methods.agent.session.load, {
      sessionId,
      cwd,
      mcpServers: []
    } as any)
    return res ?? {}
  }

  async listSessions(cwd?: string): Promise<SessionSummary[]> {
    const res: any = await this.requireCtx().request(
      methods.agent.session.list,
      cwd ? { cwd } : ({} as any)
    )
    const list = Array.isArray(res?.sessions) ? res.sessions : []
    return list.map((s: any) => ({
      id: String(s.sessionId),
      backend: this.backend,
      title: s.title ?? undefined,
      cwd: s.cwd ?? undefined,
      updatedAt: s.updatedAt ?? undefined
    }))
  }

  async prompt(sessionId: string, text: string, images?: AttachmentImage[]): Promise<{ stopReason?: string }> {
    const prompt: any[] = []
    if (text.trim()) prompt.push({ type: 'text', text })
    for (const img of images ?? []) {
      prompt.push({ type: 'image', data: img.data, mimeType: img.mimeType })
    }
    if (prompt.length === 0) prompt.push({ type: 'text', text: '' })
    const res: any = await this.requireCtx().request(methods.agent.session.prompt, {
      sessionId,
      prompt
    } as any)
    return res ?? {}
  }

  async cancel(sessionId: string): Promise<void> {
    await this.requireCtx().notify(methods.agent.session.cancel, { sessionId } as any)
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    await this.requireCtx().request(methods.agent.session.setMode, {
      sessionId,
      modeId
    } as any)
  }

  async setConfigOption(sessionId: string, configId: string, value: string): Promise<any> {
    return await this.requireCtx().request(methods.agent.session.setConfigOption, {
      sessionId,
      configId,
      value
    } as any)
  }

  resolvePermission(requestId: string, optionId: string | null): void {
    const pending = this.pendingPermissions.get(requestId)
    if (!pending) return
    this.pendingPermissions.delete(requestId)
    const response: RequestPermissionResponse = optionId
      ? ({ outcome: { outcome: 'selected', optionId } } as any)
      : ({ outcome: { outcome: 'cancelled' } } as any)
    pending.resolve(response)
    this.emit({ type: 'permission_resolved', sessionId: pending.sessionId, requestId })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const [, p] of this.pendingPermissions) {
      p.resolve({ outcome: { outcome: 'cancelled' } } as any)
    }
    this.pendingPermissions.clear()
    this.releaseClose?.()
    this.ctx = null
    try {
      this.child?.kill()
    } catch {
      /* ignore */
    }
  }

  private childParent = new Map<string, string>()

  private rootOf(sessionId: string): string {
    let cur = sessionId
    const seen = new Set<string>()
    while (!seen.has(cur)) {
      seen.add(cur)
      const parent = this.childParent.get(cur)
      if (!parent) break
      cur = parent
    }
    return cur
  }

  private handleUpdate(params: SessionNotification): void {
    const u: any = params.update
    const sid = params.sessionId
    if (!u) return

    // Subagent session (Claude Code RFD form + Codex): announcement and state updates.
    if (u.sessionUpdate === 'subagent_update') {
      const child = typeof u.sessionId === 'string' ? u.sessionId : ''
      if (!child) return
      if (child !== sid) this.childParent.set(child, sid)
      const st: any = u.state
      this.emit({
        type: 'subagent_update',
        sessionId: this.rootOf(sid),
        subagentId: child,
        title: typeof u.title === 'string' ? u.title : undefined,
        role: typeof u.role === 'string' ? u.role : undefined,
        description: typeof u.description === 'string' ? u.description : undefined,
        cwd: typeof u.cwd === 'string' ? u.cwd : undefined,
        state: typeof st === 'string' ? st : typeof st?.state === 'string' ? st.state : undefined,
        stopReason: typeof st?.stopReason === 'string' ? st.stopReason : undefined
      })
      return
    }
    if (u.sessionUpdate === 'subagent_spawned') {
      const child = String(u.subagentSessionId ?? u.sessionId ?? '')
      if (!child) return
      if (child !== sid) this.childParent.set(child, sid)
      const root = this.rootOf(sid)
      this.emit({
        type: 'subagent_update',
        sessionId: root,
        subagentId: child,
        title: typeof u.name === 'string' ? u.name : undefined,
        role: typeof u.role === 'string' ? u.role : undefined,
        description: typeof u.task === 'string' ? u.task : typeof u.description === 'string' ? u.description : undefined,
        cwd: typeof u.cwd === 'string' ? u.cwd : undefined,
        state: typeof u.state === 'string' ? u.state : typeof u.state?.state === 'string' ? u.state.state : 'running'
      })
      const prompt = contentTexts(u.prompt ?? u.content ?? '')
      if (prompt) this.emit({ type: 'subagent_prompt', sessionId: root, subagentId: child, text: prompt })
      return
    }

    // Updates from a child (subagent) session belong to its root session's subagent card.
    if (this.childParent.has(sid)) {
      const root = this.rootOf(sid)
      switch (u.sessionUpdate) {
        case 'agent_message_chunk': {
          const text = contentText(u.content)
          if (text) this.emit({ type: 'subagent_chunk', sessionId: root, subagentId: sid, text })
          break
        }
        case 'agent_thought_chunk': {
          const text = contentText(u.content)
          if (text) this.emit({ type: 'subagent_chunk', sessionId: root, subagentId: sid, text, thought: true })
          break
        }
        case 'session_message': {
          const text = contentTexts(u.content)
          if (text) this.emit({ type: 'subagent_prompt', sessionId: root, subagentId: sid, text })
          break
        }
        case 'tool_call': {
          this.emit({ type: 'subagent_tool', sessionId: root, subagentId: sid, toolCall: mapToolCall(u) })
          break
        }
        case 'tool_call_update': {
          this.emit({
            type: 'subagent_tool_update',
            sessionId: root,
            subagentId: sid,
            toolCallId: String(u.toolCallId ?? ''),
            patch: mapToolPatch(u)
          })
          break
        }
        case 'usage_update': {
          this.emit({
            type: 'subagent_usage',
            sessionId: root,
            subagentId: sid,
            used: typeof u.used === 'number' ? u.used : undefined,
            size: typeof u.size === 'number' ? u.size : undefined,
            cost: typeof u.cost?.amount === 'number' ? u.cost.amount : undefined,
            currency: u.cost?.currency ?? undefined
          })
          break
        }
        default:
          break
      }
      return
    }

    switch (u?.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = contentText(u.content)
        if (text) this.emit({ type: 'message_chunk', sessionId: sid, text })
        break
      }
      case 'agent_thought_chunk': {
        const text = contentText(u.content)
        if (text) this.emit({ type: 'thought_chunk', sessionId: sid, text })
        break
      }
      case 'tool_call': {
        this.emit({ type: 'tool_call', sessionId: sid, toolCall: mapToolCall(u) })
        const todoPlan = planEntriesFromTodoCall(u)
        if (todoPlan) this.emit({ type: 'plan', sessionId: sid, entries: todoPlan })
        break
      }
      case 'tool_call_update': {
        this.emit({
          type: 'tool_call_update',
          sessionId: sid,
          toolCallId: String(u.toolCallId ?? ''),
          patch: mapToolPatch(u)
        })
        break
      }
      case 'plan': {
        const entries = Array.isArray(u.entries)
          ? u.entries.map((e: any) => ({
              content: String(e?.content ?? ''),
              priority: e?.priority ?? undefined,
              status: e?.status ?? undefined
            }))
          : []
        this.emit({ type: 'plan', sessionId: sid, entries })
        break
      }
      case 'current_mode_update': {
        this.emit({ type: 'mode_changed', sessionId: sid, modeId: String(u.currentModeId ?? '') })
        break
      }
      case 'config_option_update': {
        this.emit({ type: 'config_options', sessionId: sid, options: mapConfigOptions(u.configOptions) })
        break
      }
      case 'session_info_update': {
        if (typeof u.title === 'string' && u.title) {
          this.emit({ type: 'session_title', sessionId: sid, title: u.title })
        }
        break
      }
      case 'available_commands_update': {
        this.emit({ type: 'available_commands', sessionId: sid, commands: mapAvailableCommands(u.availableCommands) })
        break
      }
      case 'usage_update': {
        this.emit({
          type: 'usage',
          sessionId: sid,
          used: typeof u.used === 'number' ? u.used : undefined,
          size: typeof u.size === 'number' ? u.size : undefined,
          cost: typeof u.cost?.amount === 'number' ? u.cost.amount : undefined,
          currency: u.cost?.currency ?? undefined
        })
        break
      }
      default:
        break
    }
  }

  private handlePermissionRequest(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const requestId = crypto.randomUUID()
    const sessionId = String((params as any).sessionId ?? '')
    return new Promise<RequestPermissionResponse>((resolve) => {
      this.pendingPermissions.set(requestId, { sessionId, resolve })
      const tc: any = (params as any).toolCall ?? {}
      this.emit({
        type: 'permission_request',
        sessionId,
        requestId,
        toolCall: {
          id: tc.toolCallId ?? undefined,
          title: tc.title ?? undefined,
          kind: tc.kind ?? undefined,
          content: tc.content,
          rawInput: tc.rawInput,
          status: 'pending'
        },
        options: ((params as any).options ?? []).map((o: any) => ({
          optionId: String(o.optionId),
          name: String(o.name ?? o.optionId),
          kind: o.kind
        }))
      })
    })
  }
}
