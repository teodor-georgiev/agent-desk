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
  /** Session creation defaults (model/effort/mode) still being applied. */
  setup?: Promise<void>
}

export interface SessionManagerOptions {
  appRoot: string
  broadcast: (ev: AgentEvent) => void
  log?: (line: string) => void
}

interface DiskCacheEntry {
  mtimeMs: number
  size: number
  metaMtimeMs: number
  title?: string
  cwd?: string
}

function normalizeCwd(cwd: string): string {
  const resolved = path.resolve(cwd || os.homedir())
  const root = path.parse(resolved).root
  const trimmed = resolved === root ? resolved : resolved.replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

export class SessionManager {
  private sessions = new Map<string, LiveSession>()
  private acpPool = new Map<string, Promise<AcpSession>>()
  private ccWatchers = new Map<string, CommandCodeDiskWatcher>()
  private diskCache = new Map<string, DiskCacheEntry>()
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
    // The ACP CLI holds a per-process cwd lease (one cwd per process), so the
    // process pool is keyed by backend + working folder.
    const key = `${backend}\0${normalizeCwd(cwd)}`
    const cached = this.acpPool.get(key)
    if (cached) {
      return cached.then(
        (acp) => {
          if (acp.isAlive()) return acp
          if (this.acpPool.get(key) === cached) this.acpPool.delete(key)
          return this.getSharedAcp(backend, cwd)
        },
        () => {
          if (this.acpPool.get(key) === cached) this.acpPool.delete(key)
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
      () => {
        this.log(`[acp] ${backend} ready (cwd ${cwd})`)
        return acp
      },
      (err) => {
        if (this.acpPool.get(key) === promise) this.acpPool.delete(key)
        try {
          acp.dispose()
        } catch {
          /* ignore */
        }
        throw err
      }
    )
    this.acpPool.set(key, promise)
    return promise
  }

  prewarm(backend: BackendId = 'commandcode', cwd?: string): void {
    try {
      const def = getBackendDefs().find((d) => d.id === backend)
      if (!def || !def.detect(this.appRoot).available) return
      const dir = cwd && cwd.trim() ? cwd : os.homedir()
      this.getSharedAcp(backend, dir).catch((e) =>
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

  private async applySessionDefaults(live: LiveSession, opts: CreateSessionOptions): Promise<void> {
    const available = live.modes?.available ?? []
    const requestedMode =
      opts.mode && (available.length === 0 || available.some((m) => m.id === opts.mode)) ? opts.mode : undefined
    const targetMode = requestedMode || (available.some((m) => m.id === 'bypass') ? 'bypass' : undefined)
    const configWork = (async () => {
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
    })()
    const modeWork = targetMode
      ? this.applyMode(live, targetMode).catch((e) =>
          this.log(`[createSession] mode apply failed: ${String((e as Error)?.message ?? e)}`)
        )
      : Promise.resolve()
    await Promise.all([configWork, modeWork])
  }

  async createSession(backend: BackendId, opts: CreateSessionOptions): Promise<CreateSessionResult> {
    const cwd = opts.cwd || os.homedir()
    const started = Date.now()
    const acp = await this.getSharedAcp(backend, cwd)
    const tAcp = Date.now()
    const res: any = await acp.newSession(cwd)
    const tNew = Date.now()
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
    this.broadcast({ type: 'session_started', sessionId, backend, cwd, replaces: opts.clientTempId })

    const setup = this.applySessionDefaults(live, opts)
    live.setup = setup
    await setup
    this.log(
      `[createSession] ${backend} ready in ${Date.now() - started}ms (acp ${tAcp - started}ms, session/new ${tNew - tAcp}ms, defaults ${Date.now() - tNew}ms)`
    )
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
    if (live.setup) await live.setup.catch(() => {})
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
    if (live.setup) await live.setup.catch(() => {})
    await this.applyMode(live, modeId)
    this.broadcast({ type: 'mode_changed', sessionId, modeId })
  }

  async setConfigOption(sessionId: string, configId: string, value: string): Promise<ConfigOptionView[]> {
    const live = this.requireSession(sessionId)
    if (live.setup) await live.setup.catch(() => {})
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

  resetBackend(backend: BackendId): void {
    for (const live of this.sessions.values()) {
      if (live.backend === backend) return
    }
    const prefix = `${backend}\0`
    let dropped = 0
    for (const key of [...this.acpPool.keys()]) {
      if (!key.startsWith(prefix)) continue
      const pending = this.acpPool.get(key)
      this.acpPool.delete(key)
      dropped++
      pending?.then(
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
    if (dropped > 0) this.log(`[acp] ${backend} pool reset (${dropped} entries)`)
  }

  async listSessions(backend: BackendId): Promise<SessionSummary[]> {
    if (backend === 'commandcode') {
      const disk = await this.listCommandCodeSessionsFromDisk()
      if (disk.length > 0) {
        this.prewarm('commandcode', os.homedir())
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

  private async listCommandCodeSessionsFromDisk(): Promise<SessionSummary[]> {
    const fsp = fs.promises
    const base = path.join(os.homedir(), '.commandcode', 'projects')
    let dirs: fs.Dirent[]
    try {
      dirs = await fsp.readdir(base, { withFileTypes: true })
    } catch {
      return []
    }
    const seen = new Set<string>()
    const out: SessionSummary[] = []
    const jobs: Promise<void>[] = []
    for (const dir of dirs) {
      if (!dir.isDirectory()) continue
      const dirPath = path.join(base, dir.name)
      jobs.push(
        (async () => {
          let files: string[]
          try {
            files = await fsp.readdir(dirPath)
          } catch {
            return
          }
          for (const f of files) {
            if (!f.endsWith('.jsonl') || f.endsWith('.checkpoints.jsonl')) continue
            const id = f.slice(0, -'.jsonl'.length)
            const full = path.join(dirPath, f)
            seen.add(full)
            try {
              const st = await fsp.stat(full)
              const metaPath = path.join(dirPath, `${id}.meta.json`)
              let metaMtimeMs = 0
              try {
                metaMtimeMs = (await fsp.stat(metaPath)).mtimeMs
              } catch {
                /* no meta */
              }
              const cached = this.diskCache.get(full)
              const sameJsonl = !!cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size
              const sameMeta = !!cached && cached.metaMtimeMs === metaMtimeMs
              if (cached && sameJsonl && sameMeta) {
                out.push({ id, backend: 'commandcode', title: cached.title, cwd: cached.cwd, updatedAt: st.mtime.toISOString() })
                continue
              }
              let title = cached?.title
              let cwd = cached?.cwd
              if (!sameMeta) {
                title = undefined
                if (metaMtimeMs > 0) {
                  try {
                    const meta = JSON.parse(await fsp.readFile(metaPath, 'utf8'))
                    if (typeof meta?.title === 'string' && meta.title.trim()) title = meta.title
                  } catch {
                    /* ignore */
                  }
                }
              }
              if (!sameJsonl) {
                cwd = undefined
                try {
                  const fh = await fsp.open(full, 'r')
                  try {
                    const buf = Buffer.alloc(2048)
                    const { bytesRead } = await fh.read(buf, 0, 2048, 0)
                    const firstLine = buf.toString('utf8', 0, bytesRead).split('\n')[0]
                    try {
                      const j = JSON.parse(firstLine)
                      if (typeof j?.cwd === 'string') cwd = j.cwd
                    } catch {
                      /* ignore */
                    }
                  } finally {
                    await fh.close()
                  }
                } catch {
                  /* ignore */
                }
              }
              this.diskCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, metaMtimeMs, title, cwd })
              out.push({ id, backend: 'commandcode', title, cwd, updatedAt: st.mtime.toISOString() })
            } catch {
              /* ignore */
            }
          }
        })()
      )
    }
    await Promise.all(jobs)
    if (this.diskCache.size > seen.size + 64) {
      for (const k of [...this.diskCache.keys()]) if (!seen.has(k)) this.diskCache.delete(k)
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
