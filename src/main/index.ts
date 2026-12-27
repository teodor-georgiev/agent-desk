import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { SessionManager } from './sessionManager'
import type {
  AttachmentImage,
  AutostartPayload,
  BackendId,
  CloneRepoResult,
  CreateSessionOptions,
  ProjectUpload,
  Theme
} from '../shared/types'

nativeTheme.themeSource = 'dark'

let mainWindow: BrowserWindow | null = null
let manager: SessionManager | null = null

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

function watchOutDir(dir: string, onChange: () => void, delayMs: number): void {
  try {
    if (!fs.existsSync(dir)) return
    let timer: NodeJS.Timeout | null = null
    const watcher = fs.watch(dir, { recursive: true }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        onChange()
      }, delayMs)
    })
    watcher.on('error', () => {})
  } catch {
    /* ignore */
  }
}

function setupHotReload(): void {
  if (app.isPackaged) return
  if (process.env.ELECTRON_RENDERER_URL) return // electron-vite dev has its own HMR + auto restart
  if (process.env.AGENT_DESK_HOT_RELOAD === '0') return
  const outDir = path.join(app.getAppPath(), 'out')
  // Renderer rebuild → reload the window in place. ACP sessions live in this main
  // process, so open chats survive; the UI restores open tabs from localStorage.
  watchOutDir(
    path.join(outDir, 'renderer'),
    () => {
      logLine('[hot-reload] renderer rebuilt — reloading window')
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.reloadIgnoringCache()
      }
    },
    300
  )
  // Main / preload code cannot be hot-swapped inside a running Electron process,
  // so relaunch seamlessly: the window reopens itself and restores open tabs.
  let relaunching = false
  const relaunch = (): void => {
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
  }
  watchOutDir(path.join(outDir, 'main'), relaunch, 900)
  watchOutDir(path.join(outDir, 'preload'), relaunch, 900)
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

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 640,
    minHeight: 440,
    backgroundColor: '#161616',
    title: 'agent-desk',
    icon: path.join(app.getAppPath(), 'assets', 'icon.ico'),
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

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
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
  ipcMain.handle('agent:prompt', (_e, sessionId: string, text: string, images?: AttachmentImage[]) =>
    manager!.prompt(sessionId, text, images)
  )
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
  manager = new SessionManager({
    appRoot: app.getAppPath(),
    broadcast: (ev) => {
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.send('agent:event', ev)
      }
    },
    log: logLine
  })
  registerIpc()
  createWindow()
  setupHotReload()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  manager?.disposeAll()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  manager?.disposeAll()
})
