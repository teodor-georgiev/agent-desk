import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface CcSubagentResult {
  subagentId: string
  text?: string
  state?: string
  role?: string
  used?: number
  turns?: number
  toolUses?: number
  durationMs?: number
}

function parseResultText(raw: string): Omit<CcSubagentResult, 'subagentId' | 'state'> {
  let text = raw
  let used: number | undefined
  let turns: number | undefined
  let toolUses: number | undefined
  let durationMs: number | undefined
  const um = raw.match(/<usage>([\s\S]*?)<\/usage>/)
  if (um) {
    const inner = um[1]
    const num = (k: string): number | undefined => {
      const m = inner.match(new RegExp(`${k}:\\s*(\\d+)`))
      return m ? Number(m[1]) : undefined
    }
    used = num('total_tokens')
    toolUses = num('tool_uses')
    turns = num('turns')
    durationMs = num('duration_ms')
    text = raw.replace(/<usage>[\s\S]*?<\/usage>/g, '').trim()
  }
  let role: string | undefined
  const lines = text.split(/\r?\n/)
  let idx = 0
  while (idx < lines.length) {
    const line = lines[idx]
    if (/^(agent_id|agent|description|status):\s*/.test(line)) {
      const m = line.match(/^agent:\s*(.+)$/)
      if (m) role = m[1].trim()
      idx++
      continue
    }
    if (!line.trim()) {
      idx++
      continue
    }
    break
  }
  const body = lines.slice(idx).join('\n').trim()
  return { text: body || undefined, state: undefined, role, used, turns, toolUses, durationMs }
}

export class CommandCodeDiskWatcher {
  private timer: NodeJS.Timeout | null = null
  private file: string | null = null
  private offset = 0
  private partial = ''
  private lastScan = 0
  private calls = new Map<string, { name: string; input: any }>()
  private agentLaunch = new Map<string, string>()
  private stopped = false

  constructor(
    private readonly sessionId: string,
    private readonly onResult: (r: CcSubagentResult) => void,
    private readonly log: (line: string) => void
  ) {}

  start(): void {
    if (this.timer) return
    this.tick()
    this.timer = setInterval(() => this.tick(), 400)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private locate(): string | null {
    if (this.file) {
      try {
        if (fs.existsSync(this.file)) return this.file
      } catch {
        /* ignore */
      }
      this.file = null
    }
    const now = Date.now()
    if (now - this.lastScan < 1500) return null
    this.lastScan = now
    const base = path.join(os.homedir(), '.commandcode', 'projects')
    if (!fs.existsSync(base)) return null
    try {
      for (const d of fs.readdirSync(base, { withFileTypes: true })) {
        if (!d.isDirectory()) continue
        const f = path.join(base, d.name, `${this.sessionId}.jsonl`)
        if (fs.existsSync(f)) {
          this.file = f
          this.log(`watching ${f}`)
          return f
        }
      }
    } catch {
      /* ignore */
    }
    return null
  }

  private tick(): void {
    if (this.stopped) return
    const f = this.locate()
    if (!f) return
    let size = 0
    try {
      size = fs.statSync(f).size
    } catch {
      return
    }
    if (size <= this.offset) return
    let chunk = ''
    try {
      const len = size - this.offset
      const buf = Buffer.alloc(len)
      const fd = fs.openSync(f, 'r')
      fs.readSync(fd, buf, 0, len, this.offset)
      fs.closeSync(fd)
      chunk = buf.toString('utf8')
    } catch {
      return
    }
    this.offset = size
    const text = this.partial + chunk
    const lines = text.split('\n')
    this.partial = lines.pop() ?? ''
    for (const line of lines) {
      const t = line.trim()
      if (!t) continue
      let obj: any
      try {
        obj = JSON.parse(t)
      } catch {
        continue
      }
      try {
        this.handleEntry(obj)
      } catch (e) {
        this.log(`parse error: ${String((e as Error)?.message ?? e)}`)
      }
    }
  }

  private handleEntry(obj: any): void {
    if (obj?.type !== 'message') return
    const msg = obj.message
    const content: any[] = Array.isArray(msg?.content) ? msg.content : []
    if (msg?.role === 'assistant') {
      for (const c of content) {
        if (c && c.type === 'tool_use' && typeof c.id === 'string') {
          this.calls.set(c.id, { name: String(c.name ?? ''), input: c.input })
        }
      }
      return
    }
    if (msg?.role !== 'user') return
    for (const c of content) {
      if (!c || c.type !== 'tool_result') continue
      const callId = String(c.tool_use_id ?? '')
      const call = this.calls.get(callId)
      if (!call) continue
      const raw = Array.isArray(c.content)
        ? c.content
            .map((b: any) => (typeof b?.text === 'string' ? b.text : ''))
            .filter(Boolean)
            .join('\n')
        : typeof c.content === 'string'
          ? c.content
          : ''
      if (!raw) continue

      if (call.name === 'agent') {
        if (/Background agent launched/i.test(raw)) {
          const m = raw.match(/agent_id:\s*(\S+)/)
          if (m) this.agentLaunch.set(m[1], callId)
          continue
        }
        const parsed = parseResultText(raw)
        this.onResult({ subagentId: `tool:${callId}`, state: 'idle', ...parsed })
        continue
      }

      if (call.name === 'agent_output') {
        const agentId = String(call.input?.agent_id ?? '')
        const launchId = this.agentLaunch.get(agentId) || callId
        const statusMatch = raw.match(/^status:\s*(\S+)/m)
        const rawStatus = statusMatch ? statusMatch[1] : ''
        const state = !rawStatus || rawStatus === 'completed' || rawStatus === 'done' ? 'idle' : rawStatus
        const parsed = parseResultText(raw)
        this.onResult({ subagentId: `tool:${launchId}`, state, ...parsed })
      }
    }
  }
}
