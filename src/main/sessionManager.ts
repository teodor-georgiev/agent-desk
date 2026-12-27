import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AgentEvent,
  AttachmentImage,
  AvailableCommand,
  BackendId,
  BackendInfo,
  ConfigOptionView,
  CreateSessionOptions,
  CreateSessionResult,
  ModesView,
  SessionSummary
} from '../shared/types'
import { AcpSession, mapAvailableCommands, mapConfigOptions, mapModes } from './acp/session'
import { detectBackends, getBackendDefs, type SpawnSpec } from './backends'
import { CommandCodeDiskWatcher } from './commandcodeDisk'

interface LiveSession {
  id: string
  backend: BackendId
  cwd: string
  acp: AcpSession
  configOptions: ConfigOptionView[]
  modes: ModesView | null
  availableCommands: AvailableCommand[]
  title?: string
}

export interface SessionManagerOptions {
  appRoot: string
  broadcast: (ev: AgentEvent) => void
  log?: (line: string) => void
}

export class SessionManager {
  private sessions = new Map<string, LiveSession>()
  private acpPool = new Map<BackendId, Promise<AcpSession>>()
  private ccWatchers = new Map<string, CommandCodeDiskWatcher>()
  private broadcast: (ev: AgentEvent) => void
  private log: (line: string) => void
  private appRoot: string

  constructor(opts: SessionManagerOptions) {
    this.broadcast = opts.broadcast
    this.log = opts.log ?? (() => {})
    this.appRoot = opts.appRoot
  }

  getBackends(): BackendInfo[] {
    return detectBackends(this.appRoot)
  }

  private resolveSpawn(backend: BackendId): SpawnSpec {
    const def = getBackendDefs().find((d) => d.id === backend)
    if (!def) throw new Error(`Unknown backend: ${backend}`)
    const spec = def.resolveSpawn(this.appRoot)
    if (!spec) throw new Error(`${def.label} is not available on this machine`)
    return spec
  }

  private getSharedAcp(backend: BackendId, cwd: string): Promise<AcpSession> {
    const cached = this.acpPool.get(backend)
    if (cached) {
      return cached.then(
        (acp) => {
          if (acp.isAlive()) return acp
          if (this.acpPool.get(backend) === cached) this.acpPool.delete(backend)
          return this.getSharedAcp(backend, cwd)
        },
        () => {
          if (this.acpPool.get(backend) === cached) this.acpPool.delete(backend)
          return this.getSharedAcp(backend, cwd)
        }
      )
    }
    const acp = new AcpSession({
      backend,
      spawnSpec: this.resolveSpawn(backend),
      cwd,
      emit: (ev) => this.handleEvent(ev),
      log: (line) => this.log(`[${backend}] ${line}`)
    })
    let promise: Promise<AcpSession>
    promise = acp.start().then(
      () => acp,
      (err) => {
        if (this.acpPool.get(backend) === promise) this.acpPool.delete(backend)
        try {
          acp.dispose()
        } catch {
          /* ignore */
        }
        throw err
      }
    )
    this.acpPool.set(backend, promise)
    return promise
  }

  prewarm(backend: BackendId = 'commandcode'): void {
    try {
      const def = getBackendDefs().find((d) => d.id === backend)
      if (!def || !def.detect(this.appRoot).available) return
      this.getSharedAcp(backend, os.homedir()).catch((e) =>
        this.log(`[prewarm] ${backend} failed: ${String((e as Error)?.message ?? e)}`)
      )
    } catch (e) {
      this.log(`[prewarm] ${backend} failed: ${String((e as Error)?.message ?? e)}`)
    }
  }

  private requireSession(sessionId: string): LiveSession {
    const live = this.sessions.get(sessionId)
    if (!live) throw new Error(`Unknown session: ${sessionId}`)
    return live
  }

  private handleEvent(ev: AgentEvent): void {
    if (ev.type === 'session_title' && ev.sessionId) {
      const s = this.sessions.get(ev.sessionId)
      if (s) s.title = ev.title
    }
    if (ev.type === 'config_options' && ev.sessionId) {
      const s = this.sessions.get(ev.sessionId)
      if (s) s.configOptions = ev.options
    }
    if (ev.type === 'mode_changed' && ev.sessionId) {
      const s = this.sessions.get(ev.sessionId)
      if (s && s.modes) s.modes = { ...s.modes, current: ev.modeId }
    }
    if (ev.type === 'available_commands' && ev.sessionId) {
      const s = this.sessions.get(ev.sessionId)
      if (s) s.availableCommands = ev.commands
    }
    this.broadcast(ev)
  }

  private async applyConfigOption(live: LiveSession, configId: string, value: string): Promise<ConfigOptionView[]> {
    const res: any = await live.acp.setConfigOption(live.id, configId, value)
    if (Array.isArray(res?.configOptions)) live.configOptions = mapConfigOptions(res.configOptions)
    return live.configOptions
  }

  private async applyMode(live: LiveSession, modeId: string): Promise<void> {
    await live.acp.setMode(live.id, modeId)
    if (live.modes) live.modes = { ...live.modes, current: modeId }
  }

  async createSession(backend: BackendId, opts: CreateSessionOptions): Promise<CreateSessionResult> {
    const cwd = opts.cwd || os.homedir()
    const acp = await this.getSharedAcp(backend, cwd)
    let res: any
    try {
      res = await acp.newSession(cwd)
    } catch (e) {
      throw e
    }
    const sessionId = String(res.sessionId)
    const live: LiveSession = {
      id: sessionId,
      backend,
      cwd,
      acp,
      configOptions: mapConfigOptions(res.configOptions),
      modes: mapModes(res.modes),
      availableCommands: mapAvailableCommands(res.availableCommands)
    }
    this.sessions.set(sessionId, live)
    this.broadcast({ type: 'session_started', sessionId, backend, cwd })

    if (opts.model) {
      try {
        await this.applyConfigOption(live, 'model', opts.model)
      } catch (e) {
        this.log(`[createSession] model apply failed: ${String((e as Error)?.message ?? e)}`)
      }
    }
    if (opts.effort) {
      try {
        await this.applyConfigOption(live, 'effort', opts.effort)
      } catch (e) {
        this.log(`[createSession] effort apply failed: ${String((e as Error)?.message ?? e)}`)
      }
    }
    const available = live.modes?.available ?? []
    const requestedMode =
      opts.mode && (available.length === 0 || available.some((m) => m.id === opts.mode)) ? opts.mode : undefined
    const targetMode =
      requestedMode || (available.some((m) => m.id === 'bypass') ? 'bypass' : undefined)
    if (targetMode) {
      try {
        await this.applyMode(live, targetMode)
      } catch (e) {
        this.log(`[createSession] mode apply failed: ${String((e as Error)?.message ?? e)}`)
      }
    }
    return { sessionId, configOptions: live.configOptions, modes: live.modes, availableCommands: live.availableCommands }
  }

  async loadSession(backend: BackendId, sessionId: string, cwd?: string): Promise<CreateSessionResult> {
    const dir = cwd || os.homedir()
    const acp = await this.getSharedAcp(backend, dir)
    const live: LiveSession = {
      id: sessionId,
      backend,
      cwd: dir,
      acp,
      configOptions: [],
      modes: null,
      availableCommands: []
    }
    this.sessions.set(sessionId, live)
    try {
      const t0 = Date.now()
      const res: any = await acp.loadSession(sessionId, dir)
      this.log(`[loadSession] ${sessionId} took ${Date.now() - t0}ms`)
      live.configOptions = mapConfigOptions(res?.configOptions)
      live.modes = mapModes(res?.modes)
      live.availableCommands = mapAvailableCommands(res?.availableCommands)
    } catch (e) {
      this.sessions.delete(sessionId)
      throw e
    }
    this.broadcast({ type: 'session_started', sessionId, backend, cwd: dir })
    return { sessionId, configOptions: live.configOptions, modes: live.modes, availableCommands: live.availableCommands }
  }

  async reloadSession(sessionId: string): Promise<CreateSessionResult> {
    const live = this.sessions.get(sessionId)
    if (!live) throw new Error('Session is not loaded')
    const { backend, cwd } = live
    this.sessions.delete(sessionId)
    return this.loadSession(backend, sessionId, cwd)
  }

  async deleteSession(backend: BackendId, sessionId: string): Promise<boolean> {
    if (this.sessions.has(sessionId)) this.disposeSession(sessionId)
    if (backend !== 'commandcode') return false
    const base = path.join(os.homedir(), '.commandcode', 'projects')
    if (!fs.existsSync(base)) return false
    let deleted = false
    try {
      for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const dirPath = path.join(base, dir.name)
        for (const suffix of ['.jsonl', '.meta.json', '.checkpoints.jsonl', '.prompts.jsonl', '.share.json']) {
          const f = path.join(dirPath, sessionId + suffix)
          try {
            if (fs.existsSync(f)) {
              fs.rmSync(f, { force: true })
              deleted = true
            }
          } catch {
            /* ignore locked file */
          }
        }
      }
    } catch (e) {
      this.log(`[deleteSession] ${String((e as Error)?.message ?? e)}`)
    }
    return deleted
  }

  async prompt(sessionId: string, text: string, images?: AttachmentImage[]): Promise<void> {
    const live = this.requireSession(sessionId)
    if (live.backend === 'commandcode') this.ensureCcWatcher(live)
    try {
      const res = await live.acp.prompt(sessionId, text, images)
      this.broadcast({ type: 'turn_end', sessionId, stopReason: res?.stopReason })
    } catch (e) {
      this.broadcast({ type: 'error', sessionId, message: String((e as Error)?.message ?? e) })
      this.broadcast({ type: 'turn_end', sessionId, stopReason: 'error' })
    }
  }

  private ensureCcWatcher(live: LiveSession): void {
    if (this.ccWatchers.has(live.id)) return
    const watcher = new CommandCodeDiskWatcher(
      live.id,
      (r) => {
        if (!this.sessions.has(live.id)) return
        this.handleEvent({ type: 'subagent_result', sessionId: live.id, ...r })
      },
      (line) => this.log(`[cc-disk] ${line}`)
    )
    this.ccWatchers.set(live.id, watcher)
    watcher.start()
  }

  async cancel(sessionId: string): Promise<void> {
    const live = this.requireSession(sessionId)
    await live.acp.cancel(sessionId)
  }

  respondPermission(sessionId: string, requestId: string, optionId: string | null): void {
    const live = this.requireSession(sessionId)
    live.acp.resolvePermission(requestId, optionId)
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const live = this.requireSession(sessionId)
    await this.applyMode(live, modeId)
    this.broadcast({ type: 'mode_changed', sessionId, modeId })
  }

  async setConfigOption(sessionId: string, configId: string, value: string): Promise<ConfigOptionView[]> {
    const live = this.requireSession(sessionId)
    const updated = await this.applyConfigOption(live, configId, value)
    this.broadcast({ type: 'config_options', sessionId, options: updated })
    return updated
  }

  disposeSession(sessionId: string): void {
    this.sessions.delete(sessionId)
    const watcher = this.ccWatchers.get(sessionId)
    if (watcher) {
      watcher.stop()
      this.ccWatchers.delete(sessionId)
    }
  }

  async listSessions(backend: BackendId): Promise<SessionSummary[]> {
    if (backend === 'commandcode') {
      const disk = this.listCommandCodeSessionsFromDisk()
      if (disk.length > 0) {
        this.prewarm('commandcode')
        return disk
      }
    }
    try {
      const acp = await this.getSharedAcp(backend, os.homedir())
      const list = await Promise.race([
        acp.listSessions(),
        new Promise<SessionSummary[]>((_, reject) =>
          setTimeout(() => reject(new Error('session/list timed out')), 4000)
        )
      ])
      if (list.length > 0) return list
    } catch (e) {
      this.log(`[listSessions] ${backend} failed: ${String((e as Error)?.message ?? e)}`)
    }
    return []
  }

  private listCommandCodeSessionsFromDisk(): SessionSummary[] {
    const base = path.join(os.homedir(), '.commandcode', 'projects')
    if (!fs.existsSync(base)) return []
    const out: SessionSummary[] = []
    try {
      for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const dirPath = path.join(base, dir.name)
        let files: string[] = []
        try {
          files = fs.readdirSync(dirPath)
        } catch {
          continue
        }
        for (const f of files) {
          if (!f.endsWith('.jsonl') || f.endsWith('.checkpoints.jsonl')) continue
          const id = f.slice(0, -'.jsonl'.length)
          const full = path.join(dirPath, f)
          let title: string | undefined
          let cwd: string | undefined
          let updatedAt: string | undefined
          try {
            updatedAt = fs.statSync(full).mtime.toISOString()
            const metaPath = path.join(dirPath, `${id}.meta.json`)
            if (fs.existsSync(metaPath)) {
              const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
              if (typeof meta?.title === 'string' && meta.title.trim()) title = meta.title
            }
            const fd = fs.openSync(full, 'r')
            const buf = Buffer.alloc(2048)
            const n = fs.readSync(fd, buf, 0, 2048, 0)
            fs.closeSync(fd)
            const firstLine = buf.toString('utf8', 0, n).split('\n')[0]
            try {
              const j = JSON.parse(firstLine)
              if (typeof j?.cwd === 'string') cwd = j.cwd
            } catch {
              /* ignore */
            }
          } catch {
            /* ignore */
          }
          out.push({ id, backend: 'commandcode', title, cwd, updatedAt })
        }
      }
    } catch {
      /* ignore */
    }
    return out
  }

  disposeAll(): void {
    this.sessions.clear()
    for (const w of this.ccWatchers.values()) w.stop()
    this.ccWatchers.clear()
    const pool = [...this.acpPool.values()]
    this.acpPool.clear()
    for (const p of pool) {
      p.then(
        (acp) => {
          try {
            acp.dispose()
          } catch {
            /* ignore */
          }
        },
        () => {}
      )
    }
  }
}
