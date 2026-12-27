import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { SessionManager } from './sessionManager'
import { TerminalManager } from './terminal'
import { resolveLoginSpec } from './backends'
import { webSearch } from './websearch'
import type {
  AttachmentImage,
  AutostartPayload,
  BackendId,
  CloneRepoResult,
  CreateSessionOptions,
  LoginTermInfo,
  ProjectUpload,
  Theme,
  UpdateChanged,
  UpdateResult
} from '../shared/types'

nativeTheme.themeSource = 'dark'

const IS_QA = process.env.AGENT_DESK_QA === '1'
const APP_ROOT = path.resolve(__dirname, '..', '..')
const OUT_SUBDIR = IS_QA ? 'out-qa' : 'out'
const OUT_DIR = path.join(APP_ROOT, OUT_SUBDIR)
const QA_MARKER = path.join(APP_ROOT, '.agent-desk-qa.pid')

app.setName('agent-desk')

// --- multiple instances: every launch gets its own slot. Slot 1 keeps the default
// userData; slots 2+ get an isolated AppData\Roaming\agent-desk-N profile so several
// app windows can run side by side without Chromium cache / localStorage lock clashes.
interface InstanceClaim {
  instanceNo: number
  lockFile: string | null
  userData?: string
}

function readLockPid(file: string): number | null {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function isPidAlive(pid: number): boolean {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function claimInstanceSlot(): InstanceClaim {
  // Explicit --user-data-dir profiles (QA / tests) keep their own path untouched.
  if (process.argv.some((a) => a === '--user-data-dir' || a.startsWith('--user-data-dir='))) {
    return { instanceNo: 1, lockFile: null }
  }
  try {
    const appData = app.getPath('appData')
    const baseName = app.getName() || 'agent-desk'
    const instancesDir = path.join(appData, baseName, 'instances')
    fs.mkdirSync(instancesDir, { recursive: true })
    const tryClaim = (lockFile: string): boolean => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' })
          return true
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return false
          const pid = readLockPid(lockFile)
          if (pid && isPidAlive(pid)) return false
          try {
            fs.unlinkSync(lockFile)
          } catch {
            return false
          }
        }
      }
      return false
    }
    const primaryLock = path.join(instancesDir, '1.lock')
    if (tryClaim(primaryLock)) return { instanceNo: 1, lockFile: primaryLock }
    for (let n = 2; n <= 20; n++) {
      const lock = path.join(instancesDir, `${n}.lock`)
      if (tryClaim(lock)) return { instanceNo: n, lockFile: lock, userData: path.join(appData, `${baseName}-${n}`) }
    }
    return { instanceNo: 1, lockFile: null }
  } catch {
    return { instanceNo: 1, lockFile: null }
  }
}

const instanceClaim = claimInstanceSlot()
if (instanceClaim.userData) {
  app.setPath('userData', instanceClaim.userData)
}

function releaseInstanceClaim(): void {
  if (!instanceClaim.lockFile) return
  try {
    if (readLockPid(instanceClaim.lockFile) === process.pid) fs.unlinkSync(instanceClaim.lockFile)
  } catch {
    /* ignore */
  }
}

function writeQaMarker(): void {
  if (!IS_QA) return
  try {
    fs.writeFileSync(QA_MARKER, String(process.pid))
  } catch {
    /* ignore */
  }
}

function releaseQaMarker(): void {
  if (!IS_QA) return
  try {
    if (readLockPid(QA_MARKER) === process.pid) fs.unlinkSync(QA_MARKER)
  } catch {
    /* ignore */
  }
}

function isQaActive(): boolean {
  const pid = readLockPid(QA_MARKER)
  if (!pid || pid === process.pid) return false
  return isPidAlive(pid)
}

let mainWindow: BrowserWindow | null = null
let manager: SessionManager | null = null
let terminals: TerminalManager | null = null

function openExternalSafe(raw: string): boolean {
  try {
    const u = new URL(String(raw ?? ''))
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') {
      void shell.openExternal(u.toString())
      return true
    }
  } catch {
    /* invalid URL */
  }
  return false
}

function parseAutostartArgs(): AutostartPayload | null {
  const args = process.argv.slice(1)
  let cwd: string | undefined
  let prompt: string | undefined
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--prompt=')) prompt = a.slice('--prompt='.length)
    else if (a === '--prompt' && args[i + 1]) prompt = args[++i]
    else if (a.startsWith('--cwd=')) cwd = a.slice('--cwd='.length)
    else if (a === '--cwd' && args[i + 1]) cwd = args[++i]
  }
  if (!prompt && !cwd) return null
  return { cwd, prompt }
}

function logLine(line: string): void {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'agent-desk.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* ignore */
  }
}

function dirSignature(dir: string): string {
  try {
    const hash = crypto.createHash('sha1')
    const walk = (d: string, rel: string): void => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(d, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const e of entries) {
        const p = path.join(d, e.name)
        const r = rel ? rel + '/' + e.name : e.name
        if (e.isDirectory()) {
          walk(p, r)
        } else if (e.isFile()) {
          try {
            hash.update(r + '\0')
            hash.update(fs.readFileSync(p))
            hash.update('\0')
          } catch {
            /* ignore */
          }
        }
      }
    }
    walk(dir, '')
    return hash.digest('hex')
  } catch {
    return ''
  }
}

function watchDirContent(dir: string, onChange: () => void, delayMs: number): void {
  try {
    if (!fs.existsSync(dir)) return
    let lastSig = dirSignature(dir)
    let timer: NodeJS.Timeout | null = null
    const watcher = fs.watch(dir, { recursive: true }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        const sig = dirSignature(dir)
        if (sig === lastSig) return
        lastSig = sig
        onChange()
      }, delayMs)
    })
    watcher.on('error', () => {})
  } catch {
    /* ignore */
  }
}

interface BuildOutcome {
  ok: boolean
  error?: string
}

let buildActive: Promise<BuildOutcome> | null = null
let buildFollowUp: Promise<BuildOutcome> | null = null

function runBuildOnce(): Promise<BuildOutcome> {
  return new Promise((resolve) => {
    const started = Date.now()
    const nodeCand = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe')
    const exe = fs.existsSync(nodeCand) ? nodeCand : 'node'
    const bin = path.join(APP_ROOT, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
    const args = IS_QA ? [bin, 'build', '--outDir', 'out-qa'] : [bin, 'build']
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    let settled = false
    const tailLines = (errOut: string): string =>
      errOut
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-4)
        .join(' | ')
    try {
      const child = spawn(exe, args, { cwd: APP_ROOT, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      let errOut = ''
      child.stderr?.on('data', (d: Buffer) => {
        errOut += String(d)
        if (errOut.length > 4000) errOut = errOut.slice(-4000)
      })
      child.on('exit', (code) => {
        if (settled) return
        settled = true
        const tail = tailLines(errOut)
        logLine(`[auto-build] built in ${Date.now() - started}ms (code ${code ?? 'null'})${code ? ' ' + tail : ''}`)
        if (code === 0) resolve({ ok: true })
        else resolve({ ok: false, error: tail || `electron-vite build exited with code ${code ?? 'null'}` })
      })
      child.on('error', (e) => {
        if (settled) return
        settled = true
        logLine(`[auto-build] failed: ${e.message}`)
        resolve({ ok: false, error: e.message })
      })
    } catch (e) {
      if (settled) return
      settled = true
      const msg = String((e as Error)?.message ?? e)
      logLine(`[auto-build] spawn failed: ${msg}`)
      resolve({ ok: false, error: msg })
    }
  })
}

function startBuildTracked(): Promise<BuildOutcome> {
  const p = runBuildOnce()
  buildActive = p
  const clear = (): void => {
    if (buildActive === p) buildActive = null
  }
  p.then(clear, clear)
  return p
}

function runBuildQueued(): Promise<BuildOutcome> {
  if (buildFollowUp) return buildFollowUp
  if (buildActive) {
    const start = (): Promise<BuildOutcome> => {
      buildFollowUp = null
      return startBuildTracked()
    }
    buildFollowUp = buildActive.then(start, start)
    return buildFollowUp
  }
  return startBuildTracked()
}

function setupAutoBuild(): void {
  if (app.isPackaged) return
  if (process.env.ELECTRON_RENDERER_URL) return // electron-vite dev has its own HMR + auto restart
  if (process.env.AGENT_DESK_AUTO_BUILD === '0') return
  const srcDir = path.join(APP_ROOT, 'src')
  if (!fs.existsSync(srcDir) || !fs.existsSync(path.join(APP_ROOT, 'node_modules', 'electron-vite'))) return
  const lockFile = path.join(OUT_DIR, '.auto-build-lock')
  let timer: NodeJS.Timeout | null = null
  try {
    const watcher = fs.watch(srcDir, { recursive: true }, (_evt, filename) => {
      if (filename && (filename.endsWith('~') || filename.endsWith('.swp'))) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        // Several instances (normal + QA profiles) share this out/ folder; only
        // one of them needs to run the build — skip if another just built.
        if (!IS_QA && isQaActive()) {
          logLine('[auto-build] QA instance active — skipping rebuild')
          return
        }
        try {
          const st = fs.statSync(lockFile)
          if (Date.now() - st.mtimeMs < 2500) return
        } catch {
          /* no lock yet */
        }
        try {
          fs.mkdirSync(path.dirname(lockFile), { recursive: true })
          fs.writeFileSync(lockFile, String(process.pid))
        } catch {
          /* ignore */
        }
        logLine(`[auto-build] source changed — rebuilding ${OUT_SUBDIR}/`)
        runBuildQueued()
      }, 300)
    })
    watcher.on('error', () => {})
  } catch {
    /* ignore */
  }
}

interface OutSigs {
  main: string
  preload: string
  renderer: string
}

let appliedSigs: OutSigs | null = null
let relaunchTimer: NodeJS.Timeout | null = null
let reloadTimer: NodeJS.Timeout | null = null
let relaunching = false

function outSigs(): OutSigs {
  return {
    main: dirSignature(path.join(OUT_DIR, 'main')),
    preload: dirSignature(path.join(OUT_DIR, 'preload')),
    renderer: dirSignature(path.join(OUT_DIR, 'renderer'))
  }
}

function scheduleRelaunch(): void {
  if (relaunching || relaunchTimer) return
  relaunchTimer = setTimeout(() => {
    relaunchTimer = null
    if (relaunching) return
    relaunching = true
    logLine('[hot-reload] main/preload rebuilt — relaunching app')
    try {
      manager?.disposeAll()
    } catch {
      /* ignore */
    }
    app.relaunch()
    app.exit(0)
  }, 250)
}

function scheduleRendererReload(): void {
  if (reloadTimer) return
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    logLine('[hot-reload] renderer rebuilt — reloading window')
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.reloadIgnoringCache()
    }
  }, 100)
}

function applyBuildIfChanged(force: boolean): UpdateChanged {
  if (!force && !IS_QA && isQaActive()) return 'none'
  const prev = appliedSigs
  const next = outSigs()
  appliedSigs = next
  if (!prev) return 'none'
  const mainChanged = next.main !== prev.main
  const preloadChanged = next.preload !== prev.preload
  const rendererChanged = next.renderer !== prev.renderer
  if (mainChanged || preloadChanged) {
    scheduleRelaunch()
    return mainChanged && preloadChanged ? 'main+preload' : mainChanged ? 'main' : 'preload'
  }
  if (rendererChanged) {
    scheduleRendererReload()
    return 'renderer'
  }
  return 'none'
}

function setupHotReload(): void {
  if (app.isPackaged) return
  if (process.env.ELECTRON_RENDERER_URL) return // electron-vite dev has its own HMR + auto restart
  if (process.env.AGENT_DESK_HOT_RELOAD === '0') return
  const onOutChanged = (): void => {
    if (!IS_QA && isQaActive()) {
      logLine('[hot-reload] QA instance active — skipping apply')
      return
    }
    applyBuildIfChanged(false)
  }
  // Renderer content changed → reload the window in place. ACP sessions live in
  // this main process, so open chats survive; open tabs restore from localStorage.
  watchDirContent(path.join(OUT_DIR, 'renderer'), onOutChanged, 150)
  // Main / preload code cannot be hot-swapped inside a running Electron process,
  // so relaunch seamlessly: the window reopens itself and restores open tabs.
  watchDirContent(path.join(OUT_DIR, 'main'), onOutChanged, 400)
  watchDirContent(path.join(OUT_DIR, 'preload'), onOutChanged, 400)
}

function projectDirs(dir?: string): { base: string; meta: string; memory: string; uploads: string } {
  const base = dir && dir.trim() ? dir : os.homedir()
  const meta = path.join(base, '.agent-desk')
  return { base, meta, memory: path.join(meta, 'MEMORY.md'), uploads: path.join(meta, 'uploads') }
}

function listUploads(uploadsDir: string): ProjectUpload[] {
  try {
    return fs
      .readdirSync(uploadsDir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const p = path.join(uploadsDir, d.name)
        let size = 0
        try {
          size = fs.statSync(p).size
        } catch {
          /* ignore */
        }
        return { name: d.name, path: p, size }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

function readMemory(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function uniqueDest(dir: string, name: string): string {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let dest = path.join(dir, name)
  let i = 1
  while (fs.existsSync(dest)) {
    dest = path.join(dir, `${stem}-${i}${ext}`)
    i++
  }
  return dest
}

interface WindowState {
  x?: number
  y?: number
  width?: number
  height?: number
  maximized?: boolean
  fullScreen?: boolean
}

function windowStateFile(): string {
  return path.join(app.getPath('userData'), 'window-state.json')
}

function loadWindowState(): WindowState {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'))
    return raw && typeof raw === 'object' ? (raw as WindowState) : {}
  } catch {
    return {}
  }
}

function saveWindowState(win: BrowserWindow): void {
  try {
    const bounds = win.getNormalBounds()
    const state: WindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: win.isMaximized(),
      fullScreen: win.isFullScreen()
    }
    fs.writeFileSync(windowStateFile(), JSON.stringify(state), 'utf8')
  } catch {
    /* ignore */
  }
}

function windowVisibleOnSomeDisplay(state: WindowState): boolean {
  if (typeof state.x !== 'number' || typeof state.y !== 'number') return false
  const w = state.width ?? 800
  const h = state.height ?? 600
  try {
    return screen.getAllDisplays().some((d) => {
      const b = d.workArea
      return state.x! + 100 < b.x + b.width && state.x! + w - 100 > b.x && state.y! + 50 < b.y + b.height && state.y! + h - 50 > b.y
    })
  } catch {
    return false
  }
}

function createWindow(): void {
  const saved = loadWindowState()
  const hasSize = typeof saved.width === 'number' && typeof saved.height === 'number' && saved.width >= 640 && saved.height >= 440
  const visible = windowVisibleOnSomeDisplay(saved)
  const winTitle = IS_QA
    ? 'agent-desk (QA)'
    : instanceClaim.instanceNo > 1
      ? `agent-desk #${instanceClaim.instanceNo}`
      : 'agent-desk'
  mainWindow = new BrowserWindow({
    width: hasSize ? Math.round(saved.width!) : 1320,
    height: hasSize ? Math.round(saved.height!) : 880,
    ...(visible ? { x: Math.round(saved.x!), y: Math.round(saved.y!) } : {}),
    minWidth: 640,
    minHeight: 440,
    backgroundColor: '#161616',
    title: winTitle,
    icon: path.join(APP_ROOT, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#181818', symbolColor: '#d8d8d8', height: 40 },
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (saved.fullScreen) mainWindow?.setFullScreen(true)
    else if (saved.maximized) mainWindow?.maximize()
    mainWindow?.show()
  })
  const contents = mainWindow.webContents
  contents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    try {
      const current = contents.getURL()
      if (current && new URL(current).origin === new URL(url).origin) return
    } catch {
      /* fall through */
    }
    if (openExternalSafe(url)) event.preventDefault()
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const persistState = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      if (mainWindow) saveWindowState(mainWindow)
    }, 350)
  }
  mainWindow.on('resize', persistState)
  mainWindow.on('move', persistState)
  mainWindow.on('maximize', persistState)
  mainWindow.on('unmaximize', persistState)
  mainWindow.on('enter-full-screen', persistState)
  mainWindow.on('leave-full-screen', persistState)
  mainWindow.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (mainWindow) saveWindowState(mainWindow)
  })
  const emitFullscreen = (): void => {
    mainWindow?.webContents.send('app:fullscreen', mainWindow.isFullScreen())
  }
  mainWindow.on('enter-full-screen', emitFullscreen)
  mainWindow.on('leave-full-screen', emitFullscreen)
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && mainWindow) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen())
    }
  })
  mainWindow.webContents.on('did-finish-load', () => {
    const payload = parseAutostartArgs()
    if (payload) mainWindow?.webContents.send('agent:autostart', payload)
    manager?.prewarm()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:toggleFullscreen', () => {
    if (!mainWindow) return false
    const next = !mainWindow.isFullScreen()
    mainWindow.setFullScreen(next)
    return next
  })
  ipcMain.handle('app:isFullscreen', () => mainWindow?.isFullScreen() ?? false)
  ipcMain.handle('app:isQa', () => IS_QA)
  ipcMain.handle('app:update', async (): Promise<UpdateResult> => {
    const res = await runBuildQueued()
    if (!res.ok) return { ok: false, changed: 'none', error: res.error ?? 'build failed' }
    return { ok: true, changed: applyBuildIfChanged(true) }
  })
  ipcMain.handle('term:create', (_e, cwd?: string, cols?: number, rows?: number) =>
    terminals!.create(cwd, cols, rows)
  )
  ipcMain.handle(
    'term:createLogin',
    (_e, backend: BackendId, cwd?: string, cols?: number, rows?: number): LoginTermInfo => {
      const resolved = resolveLoginSpec(backend)
      if (!resolved) throw new Error(`No login command found for ${backend}`)
      const id = terminals!.createWithSpec(resolved.spec, cwd, cols, rows, (exitCode) => {
        if (exitCode === 0) manager?.resetBackend(backend)
      })
      return { id, label: resolved.label }
    }
  )
  ipcMain.handle('term:input', (_e, id: string, data: string) => terminals!.write(id, data))
  ipcMain.handle('term:resize', (_e, id: string, cols: number, rows: number) => terminals!.resize(id, cols, rows))
  ipcMain.handle('term:dispose', (_e, id: string) => terminals!.dispose(id))
  ipcMain.handle('app:setTheme', (_e, theme: Theme) => {
    nativeTheme.themeSource = theme === 'light' ? 'light' : 'dark'
    mainWindow?.setBackgroundColor(theme === 'light' ? '#ffffff' : '#161616')
    try {
      mainWindow?.setTitleBarOverlay({
        color: theme === 'light' ? '#f8f8f7' : '#181818',
        symbolColor: theme === 'light' ? '#2b2b2b' : '#d8d8d8',
        height: 40
      })
    } catch {
      /* unsupported platform */
    }
  })
  ipcMain.handle('agent:backends', () => manager!.getBackends())
  ipcMain.handle('agent:pickFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle('agent:pickImages', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
    })
    if (res.canceled) return []
    const out: AttachmentImage[] = []
    for (const file of res.filePaths.slice(0, 8)) {
      try {
        const st = fs.statSync(file)
        if (st.size > 12 * 1024 * 1024) continue
        const ext = path.extname(file).toLowerCase()
        const mimeType =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : 'image/png'
        out.push({ name: path.basename(file), mimeType, data: fs.readFileSync(file).toString('base64') })
      } catch {
        /* skip unreadable file */
      }
    }
    return out
  })
  ipcMain.handle('agent:createSession', (_e, backend: BackendId, opts: CreateSessionOptions) =>
    manager!.createSession(backend, opts)
  )
  ipcMain.handle('agent:prewarm', (_e, backend: BackendId, cwd?: string) => {
    manager!.prewarm(backend, cwd)
    return true
  })
  ipcMain.handle('agent:prompt', (_e, sessionId: string, text: string, images?: AttachmentImage[]) =>
    manager!.prompt(sessionId, text, images)
  )
  ipcMain.handle('web:search', (_e, text: string) => webSearch(String(text ?? '')))
  ipcMain.handle('app:openExternal', (_e, url: string) => openExternalSafe(url))
  ipcMain.handle('agent:cancel', (_e, sessionId: string) => manager!.cancel(sessionId))
  ipcMain.handle('agent:respondPermission', (_e, sessionId: string, requestId: string, optionId: string | null) =>
    manager!.respondPermission(sessionId, requestId, optionId)
  )
  ipcMain.handle('agent:setMode', (_e, sessionId: string, modeId: string) => manager!.setMode(sessionId, modeId))
  ipcMain.handle('agent:setConfigOption', (_e, sessionId: string, configId: string, value: string) =>
    manager!.setConfigOption(sessionId, configId, value)
  )
  ipcMain.handle('agent:disposeSession', (_e, sessionId: string) => manager!.disposeSession(sessionId))
  ipcMain.handle('agent:listSessions', (_e, backend: BackendId) => manager!.listSessions(backend))
  ipcMain.handle('agent:loadSession', (_e, backend: BackendId, sessionId: string, cwd?: string) =>
    manager!.loadSession(backend, sessionId, cwd)
  )
  ipcMain.handle('agent:reloadSession', (_e, sessionId: string) => manager!.reloadSession(sessionId))
  ipcMain.handle('agent:deleteSession', (_e, backend: BackendId, sessionId: string) =>
    manager!.deleteSession(backend, sessionId)
  )
  ipcMain.handle('project:home', () => os.homedir())
  ipcMain.handle('project:load', (_e, dir?: string) => {
    const p = projectDirs(dir)
    return { dir: p.base, memory: readMemory(p.memory), uploads: listUploads(p.uploads) }
  })
  ipcMain.handle('project:writeMemory', (_e, dir: string | undefined, text: string) => {
    const p = projectDirs(dir)
    fs.mkdirSync(p.meta, { recursive: true })
    fs.writeFileSync(p.memory, text, 'utf8')
    return true
  })
  ipcMain.handle('project:appendMemory', (_e, dir: string | undefined, entry: string) => {
    const p = projectDirs(dir)
    fs.mkdirSync(p.meta, { recursive: true })
    let cur = readMemory(p.memory)
    if (!cur.trim()) {
      cur =
        '# Project memory (agent-desk)\n\n' +
        'Shared notes across sessions of this project. Agents: read this file first to continue earlier progress.\n'
    }
    const next = `${cur.replace(/\s+$/, '')}\n\n${entry.trim()}\n`
    fs.writeFileSync(p.memory, next, 'utf8')
    return next
  })
  ipcMain.handle('project:addUploads', async (_e, dir?: string) => {
    const p = projectDirs(dir)
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: 'Add project files (papers, images, data)',
      properties: ['openFile', 'multiSelections']
    })
    if (res.canceled) return []
    fs.mkdirSync(p.uploads, { recursive: true })
    for (const file of res.filePaths.slice(0, 40)) {
      try {
        const dest = uniqueDest(p.uploads, path.basename(file))
        fs.copyFileSync(file, dest)
      } catch {
        /* skip unreadable file */
      }
    }
    return listUploads(p.uploads)
  })
  ipcMain.handle('project:reveal', (_e, filePath: string) => {
    try {
      shell.showItemInFolder(filePath)
    } catch {
      /* ignore */
    }
  })
  ipcMain.handle('project:cloneRepo', async (_e, dir: string | undefined, url: string): Promise<CloneRepoResult> => {
    const base = dir && dir.trim() ? dir : os.homedir()
    const clean = String(url || '').trim()
    if (!clean) return { ok: false, error: 'No repository URL' }
    const name = clean.replace(/^.*[\\/]/, '').replace(/\.git$/, '') || 'repo'
    const target = path.join(base, name)
    try {
      if (fs.existsSync(target) && fs.readdirSync(target).length > 0) return { ok: true, path: target }
    } catch {
      /* ignore */
    }
    return await new Promise<CloneRepoResult>((resolve) => {
      let out = ''
      try {
        const child = spawn('git', ['clone', '--', clean, target], { cwd: base, windowsHide: true })
        child.stdout?.on('data', (d) => (out += String(d)))
        child.stderr?.on('data', (d) => (out += String(d)))
        child.on('error', (err) => resolve({ ok: false, error: err.message }))
        child.on('exit', (code) => {
          if (code === 0) resolve({ ok: true, path: target })
          else resolve({ ok: false, error: out.trim().slice(-500) || `git clone exited with ${code}` })
        })
      } catch (e) {
        resolve({ ok: false, error: String((e as Error)?.message ?? e) })
      }
    })
  })
}

app.whenReady().then(() => {
  writeQaMarker()
  manager = new SessionManager({
    appRoot: APP_ROOT,
    broadcast: (ev) => {
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.send('agent:event', ev)
      }
    },
    log: logLine
  })
  manager.prewarm('commandcode')
  terminals = new TerminalManager((channel, payload) => {
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send(channel, payload)
    }
  })
  registerIpc()
  createWindow()
  appliedSigs = outSigs()
  setupHotReload()
  setupAutoBuild()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  manager?.disposeAll()
  terminals?.disposeAll()
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  releaseInstanceClaim()
  releaseQaMarker()
})

process.on('exit', () => {
  releaseInstanceClaim()
  releaseQaMarker()
})

app.on('before-quit', () => {
  manager?.disposeAll()
  terminals?.disposeAll()
})
