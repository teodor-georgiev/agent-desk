import { memo, useMemo, useState } from 'react'
import { diffLines } from 'diff'
import type { ToolCallInfo } from '../../../shared/types'
import { IconChevronDown, IconChevronRight, IconClose } from './Icons'

type ToolCategory =
  | 'read'
  | 'edit'
  | 'write'
  | 'delete'
  | 'search'
  | 'list'
  | 'execute'
  | 'fetch'
  | 'websearch'
  | 'think'
  | 'plan'
  | 'other'

type ToolPhase = 'pending' | 'active' | 'done' | 'failed'

const VERBS: Record<ToolCategory, { active: string; done: string }> = {
  read: { active: 'Reading', done: 'Read' },
  edit: { active: 'Writing', done: 'Edited' },
  write: { active: 'Writing', done: 'Wrote' },
  delete: { active: 'Deleting', done: 'Deleted' },
  search: { active: 'Grepping', done: 'Grepped' },
  list: { active: 'Listing', done: 'Listed' },
  execute: { active: 'Running', done: 'Ran' },
  fetch: { active: 'Fetching', done: 'Fetched' },
  websearch: { active: 'Searching web', done: 'Searched web' },
  think: { active: 'Thinking', done: 'Thought' },
  plan: { active: 'Updating todos', done: 'Updated todos' },
  other: { active: 'Working', done: 'Done' }
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function titlePrefix(title: string): string {
  const m = /^([a-z_]+)\s*:/i.exec(title)
  return (m ? m[1] : title.split(/\s+/)[0] || '').toLowerCase()
}

function titleRest(title: string): string {
  const m = /^[a-z_]+\s*:\s*/i.exec(title)
  return m ? title.slice(m[0].length).trim() : ''
}

function categoryOf(tc: ToolCallInfo): ToolCategory {
  const kind = (tc.kind ?? '').toLowerCase()
  const title = (tc.title ?? '').trim()
  const prefix = titlePrefix(title)
  const input = obj(tc.rawInput)
  if (kind === 'read' || /^(read|read_file|cat|open_file|view|view_file|notebook_read)$/.test(prefix)) return 'read'
  if (kind === 'delete' || /^(delete|delete_file|remove_file|remove)$/.test(prefix)) return 'delete'
  if (
    kind === 'edit' ||
    /^(edit|edit_file|write|write_file|multi_edit|apply_patch|create_file|notebook_edit)$/.test(prefix)
  ) {
    return /^(write|write_file|create_file)$/.test(prefix) ? 'write' : 'edit'
  }
  if (/^(web_search|websearch|search_web)$/.test(prefix)) return 'websearch'
  if (kind === 'search' || /^(grep|ripgrep|search|find|search_files|grep_search|glob_search)$/.test(prefix)) return 'search'
  if (/^(glob|list_dir|ls|list|list_files)$/.test(prefix)) return 'list'
  if (kind === 'fetch' || /^(fetch|web_fetch|webfetch|curl|http|download|read_url)$/.test(prefix)) return 'fetch'
  if (
    kind === 'execute' ||
    typeof input.command === 'string' ||
    /^(powershell|pwsh|bash|sh|shell|shell_command|shell_output|terminal|run|command|cmd|exec|execute)$/.test(prefix)
  ) {
    return 'execute'
  }
  if (kind === 'think') return 'think'
  if (/^(todo_write|todo|update_plan|plan)$/.test(prefix)) return 'plan'
  const t = title.toLowerCase()
  if (/\b(grep|ripgrep|glob)\b/.test(t)) return 'search'
  if (/\bweb.?search\b/.test(t)) return 'websearch'
  return 'other'
}

function shortPath(path: string, baseDir?: string): string {
  if (!path) return ''
  let s = path.replace(/\\/g, '/').trim()
  if (baseDir) {
    const b = baseDir.replace(/\\/g, '/').replace(/\/+$/, '')
    if (b && s.toLowerCase().startsWith(b.toLowerCase() + '/')) s = s.slice(b.length + 1)
  } else {
    s = s
      .replace(/^[a-z]:\/users\/[^/]+\//i, '')
      .replace(/^\/users\/[^/]+\//i, '')
      .replace(/^\/home\/[^/]+\//i, '')
  }
  const parts = s.split('/').filter(Boolean)
  if (parts.length > 4) {
    let tail = parts.slice(-3)
    if (tail[0].length > 20 || /^[0-9a-f-]{8,}$/i.test(tail[0])) tail = parts.slice(-2)
    return '…/' + tail.join('/')
  }
  return parts.join('/') || s
}

function cleanCommand(cmd: string): string {
  return cmd
    .replace(/^\s*\$ProgressPreference\s*=\s*['"]SilentlyContinue['"]\s*;?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

function countLines(s: string): number {
  if (!s) return 0
  const t = s.endsWith('\n') ? s.slice(0, -1) : s
  if (!t) return 0
  return t.split('\n').length
}

function firstTextLine(text: string): string {
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const t = raw.trim()
    if (t) return t
  }
  return ''
}

interface ToolActivity {
  category: ToolCategory
  phase: ToolPhase
  verb: string
  target: string
  targetMono: boolean
}

function describeTool(tc: ToolCallInfo, baseDir?: string): ToolActivity {
  const category = categoryOf(tc)
  const input = obj(tc.rawInput)
  const title = (tc.title ?? '').trim()
  const rest = titleRest(title)
  const status = tc.status
  const phase: ToolPhase =
    status === 'completed' ? 'done' : status === 'failed' ? 'failed' : status === 'in_progress' ? 'active' : 'pending'
  const v = VERBS[category]
  let verb: string
  if (category === 'other') {
    verb = rest || title || 'Tool'
  } else {
    verb = phase === 'done' || phase === 'failed' ? v.done : v.active
  }

  let target = ''
  let targetMono = false

  if (category === 'read' || category === 'edit' || category === 'write' || category === 'delete') {
    const filePath = tc.locations?.[0]?.path || str(input.file_path) || str(input.path) || rest
    target = shortPath(filePath, baseDir)
  } else if (category === 'search') {
    const pattern = str(input.pattern) || str(input.query) || str(input.glob) || rest
    if (pattern) target = `"${pattern}"`
    const inPath = str(input.path)
    if (inPath && !/[*?]/.test(inPath) && inPath !== '.') target += ` in ${shortPath(inPath, baseDir)}`
    if (!target && rest) target = rest
  } else if (category === 'list') {
    const p = str(input.path) || rest
    target = p ? shortPath(p, baseDir) : ''
  } else if (category === 'execute') {
    const desc = str(input.description).trim()
    const cmd = str(input.command)
    target = desc || cleanCommand(cmd || rest)
    targetMono = !desc
    if (!target) target = title
  } else if (category === 'fetch') {
    target = str(input.url) || str(input.query) || rest
  } else if (category === 'websearch') {
    target = str(input.query) || str(input.q) || rest
  } else if (category === 'plan') {
    target = rest
  } else if (category === 'other') {
    const desc = str(input.description).trim()
    target = desc || rest || (title && title !== verb ? title : '')
  }

  target = truncate(target.replace(/\s+/g, ' ').trim(), 160)
  if (target === verb) target = ''

  return { category, phase, verb, target, targetMono }
}

type ToolSummary =
  | { kind: 'diff'; add: number; del: number }
  | { kind: 'text'; text: string; danger?: boolean }

function extractDiff(block: unknown): { oldText?: unknown; newText?: unknown } | null {
  if (!block || typeof block !== 'object') return null
  const o = block as Record<string, unknown>
  if (o.type === 'content' && o.content && typeof o.content === 'object') return extractDiff(o.content)
  if ('newText' in o || 'oldText' in o) return o
  return null
}

function blockText(block: unknown): string {
  if (!block || typeof block !== 'object') return ''
  const o = block as Record<string, unknown>
  if (o.type === 'content') {
    const inner = o.content
    if (typeof inner === 'string') return inner
    if (inner && typeof inner === 'object') {
      const io = inner as Record<string, unknown>
      if (io.type === 'text' && typeof io.text === 'string') return io.text
      return blockText(inner)
    }
  }
  if (o.type === 'text' && typeof o.text === 'string') return o.text
  return ''
}

function summarizeTool(tc: ToolCallInfo, category: ToolCategory): ToolSummary | null {
  const blocks = Array.isArray(tc.content) ? tc.content : []
  let text = ''
  const diffs: { oldText?: unknown; newText?: unknown }[] = []
  for (const b of blocks) {
    const d = extractDiff(b)
    if (d) {
      diffs.push(d)
      continue
    }
    const t = blockText(b)
    if (t) text += (text ? '\n' : '') + t
  }
  if (!text && typeof tc.rawOutput === 'string') text = tc.rawOutput
  const failed = tc.status === 'failed'

  if (category === 'edit' || category === 'write' || category === 'delete') {
    if (diffs.length > 0) {
      let add = 0
      let del = 0
      let wroteLines = 0
      let sawEdit = false
      for (const d of diffs) {
        const oldT = d.oldText == null ? '' : String(d.oldText)
        const newT = d.newText == null ? '' : String(d.newText)
        if (d.oldText == null) {
          wroteLines += countLines(newT)
        } else {
          sawEdit = true
          for (const p of diffLines(oldT, newT)) {
            const n = countLines(p.value)
            if (p.added) add += n
            else if (p.removed) del += n
          }
        }
      }
      if (!sawEdit && wroteLines > 0) {
        return { kind: 'text', text: `Wrote ${wroteLines} line${wroteLines === 1 ? '' : 's'}` }
      }
      if (sawEdit && add + del > 0) return { kind: 'diff', add, del }
      if (wroteLines > 0) return { kind: 'diff', add: wroteLines, del: 0 }
    }
    if (text) {
      const line = firstTextLine(text)
      const m = /\((\d+)\s+replacement/i.exec(line)
      if (m) return { kind: 'text', text: `${m[1]} replacement${m[1] === '1' ? '' : 's'}` }
      return { kind: 'text', text: truncate(line, 150), danger: failed || undefined }
    }
    return failed ? { kind: 'text', text: 'Failed', danger: true } : null
  }

  if (text.trim()) {
    if (category === 'read') {
      const line = firstTextLine(text)
      const m = /^Read\s+(.+)$/i.exec(line)
      return { kind: 'text', text: m ? m[1] : truncate(line, 150), danger: failed || undefined }
    }
    if (category === 'search') {
      const rawLines = text
        .replace(/\r/g, '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const first = rawLines[0] ?? ''
      if (/^Found\s+\d+/i.test(first)) return { kind: 'text', text: truncate(first, 150), danger: failed || undefined }
      if (rawLines.length > 0) {
        const files = new Set<string>()
        let matches = 0
        for (const l of rawLines) {
          const m = /^(.+?)([-:])(\d+)\2/.exec(l)
          if (m && /[\\/]/.test(m[1])) {
            files.add(m[1])
            matches++
          } else if (/[\\/]/.test(l) && l.length < 300) {
            files.add(l)
          }
        }
        if (matches > 0) {
          const f = files.size || 1
          return {
            kind: 'text',
            text: `${matches} match${matches === 1 ? '' : 'es'} in ${f} file${f === 1 ? '' : 's'}`,
            danger: failed || undefined
          }
        }
        if (files.size > 0) {
          return {
            kind: 'text',
            text: `${files.size} file${files.size === 1 ? '' : 's'}`,
            danger: failed || undefined
          }
        }
        return { kind: 'text', text: truncate(first, 150), danger: failed || undefined }
      }
    }
    if (category === 'execute') {
      const lines = text
        .replace(/\r/g, '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const exitLine = lines.find((l) => /^Exit code:\s*\d+/i.test(l))
      if (exitLine) {
        const code = Number((/Exit code:\s*(\d+)/i.exec(exitLine) ?? [])[1] ?? 0)
        if (code !== 0) return { kind: 'text', text: `Exit code ${code}`, danger: true }
        const rest = lines.find((l) => !/^Exit code:\s*0$/i.test(l))
        return { kind: 'text', text: rest ? truncate(rest, 150) : 'Completed' }
      }
      const first = lines[0] ?? ''
      const bad = failed || /^(error|fatal)\b/i.test(first)
      return { kind: 'text', text: truncate(first, 150), danger: bad || undefined }
    }
    const line = firstTextLine(text)
    return { kind: 'text', text: truncate(line, 150), danger: failed || undefined }
  }

  return failed ? { kind: 'text', text: 'Failed', danger: true } : null
}

function DiffBlock({ path, oldText, newText }: { path?: string; oldText?: string; newText?: string }): React.JSX.Element {
  const parts = useMemo(() => diffLines(oldText ?? '', newText ?? ''), [oldText, newText])
  return (
    <div className="diff">
      {path ? <div className="diff-path">{path}</div> : null}
      {parts.map((p, i) => (
        <pre key={i} className={`diff-line ${p.added ? 'add' : p.removed ? 'del' : 'same'}`}>
          {(p.added ? '+ ' : p.removed ? '- ' : '  ') + p.value.replace(/\n$/, '')}
        </pre>
      ))}
    </div>
  )
}

function renderContent(content: unknown[]): React.JSX.Element[] {
  const out: React.JSX.Element[] = []
  content.forEach((block: any, i) => {
    if (!block || typeof block !== 'object') return
    if (block.type === 'diff' || ('newText' in block && !block.type)) {
      out.push(<DiffBlock key={i} path={block.path} oldText={block.oldText} newText={block.newText} />)
    } else if (block.type === 'content') {
      const inner = block.content
      if (inner?.type === 'text') {
        out.push(
          <pre key={i} className="tool-text">
            {inner.text}
          </pre>
        )
      } else if (inner?.type === 'diff') {
        out.push(<DiffBlock key={i} path={inner.path} oldText={inner.oldText} newText={inner.newText} />)
      } else if (inner?.type === 'image') {
        out.push(
          <div key={i} className="tool-note">
            [image]
          </div>
        )
      }
    } else if (block.type === 'terminal') {
      out.push(
        <div key={i} className="tool-note">
          terminal: {String(block.terminalId ?? '')}
        </div>
      )
    }
  })
  return out
}

export const ToolCallCard = memo(function ToolCallCard({
  toolCall,
  baseDir
}: {
  toolCall: ToolCallInfo
  baseDir?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const content = Array.isArray(toolCall.content) ? toolCall.content : []
  const hasDetail = content.length > 0 || toolCall.rawInput !== undefined || toolCall.rawOutput !== undefined
  const activity = useMemo(() => describeTool(toolCall, baseDir), [toolCall, baseDir])
  const summary = useMemo(() => summarizeTool(toolCall, activity.category), [toolCall, activity.category])
  const live = toolCall.status === 'in_progress'
  const phase = activity.phase
  const toggle = (): void => {
    if (hasDetail) setOpen((v) => !v)
  }
  const tip = [toolCall.title?.trim(), activity.target].filter(Boolean).join(' — ') || 'tool call'

  return (
    <div className={`pnode pnode-tool tool-card is-${phase} status-${toolCall.status}`}>
      <span className="pnode-bullet">
        {phase === 'active' ? (
          <span className="pn-spinring" />
        ) : phase === 'failed' ? (
          <IconClose size={11} />
        ) : (
          <span className="pn-dot" />
        )}
      </span>
      <div className="pnode-main">
        <button className="pnode-head" onClick={toggle} disabled={!hasDetail} title={tip}>
          <span className={`pn-label${live ? ' pn-live' : ''}`}>{activity.verb}</span>
          {activity.target ? (
            <span className={`pn-target${activity.targetMono ? ' mono' : ''}`} title={activity.target}>
              {activity.target}
            </span>
          ) : null}
          {hasDetail ? (
            <span className="chev">
              {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
            </span>
          ) : null}
        </button>
        {summary && !open ? (
          <button className="pnode-branch" onClick={toggle} disabled={!hasDetail}>
            <span className="pn-branch-glyph">⎿</span>
            {summary.kind === 'diff' ? (
              <span className="pn-summary">
                <span className="pn-add">+{summary.add}</span>{' '}
                <span className="pn-del">−{summary.del}</span> <span className="pn-dim">lines</span>
              </span>
            ) : (
              <span className={`pn-summary${summary.danger ? ' danger' : ''}`}>{summary.text}</span>
            )}
          </button>
        ) : null}
        {open && hasDetail ? (
          <div className="pnode-detail tool-body">
            {content.length > 0 ? renderContent(content) : null}
            {toolCall.rawInput !== undefined && content.length === 0 ? (
              <pre className="tool-text">{JSON.stringify(toolCall.rawInput, null, 2).slice(0, 4000)}</pre>
            ) : null}
            {toolCall.rawOutput !== undefined && typeof toolCall.rawOutput === 'string' ? (
              <pre className="tool-text">{String(toolCall.rawOutput).slice(0, 4000)}</pre>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
})
