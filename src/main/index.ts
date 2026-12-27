import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { SessionManager } from './sessionManager'
import type { AttachmentImage, AutostartPayload, BackendId, CreateSessionOptions, Theme } from '../shared/types'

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
