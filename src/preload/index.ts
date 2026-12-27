import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentApi,
  AgentEvent,
  AttachmentImage,
  AutostartPayload,
  BackendId,
  CreateSessionOptions,
  TermDataEvent,
  TermExitEvent,
  Theme
} from '../shared/types'

const api: AgentApi = {
  getBackends: () => ipcRenderer.invoke('agent:backends'),
  pickFolder: () => ipcRenderer.invoke('agent:pickFolder'),
  pickImages: () => ipcRenderer.invoke('agent:pickImages'),
  createSession: (backend: BackendId, opts: CreateSessionOptions) =>
    ipcRenderer.invoke('agent:createSession', backend, opts),
  prewarm: (backend: BackendId, cwd?: string) => ipcRenderer.invoke('agent:prewarm', backend, cwd),
  prompt: (sessionId: string, text: string, images?: AttachmentImage[]) =>
    ipcRenderer.invoke('agent:prompt', sessionId, text, images),
  webSearch: (text: string) => ipcRenderer.invoke('web:search', text),
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
  cancel: (sessionId: string) => ipcRenderer.invoke('agent:cancel', sessionId),
  respondPermission: (sessionId: string, requestId: string, optionId: string | null) =>
    ipcRenderer.invoke('agent:respondPermission', sessionId, requestId, optionId),
  setMode: (sessionId: string, modeId: string) => ipcRenderer.invoke('agent:setMode', sessionId, modeId),
  setConfigOption: (sessionId: string, configId: string, value: string) =>
    ipcRenderer.invoke('agent:setConfigOption', sessionId, configId, value),
  disposeSession: (sessionId: string) => ipcRenderer.invoke('agent:disposeSession', sessionId),
  listSessions: (backend: BackendId) => ipcRenderer.invoke('agent:listSessions', backend),
  loadSession: (backend: BackendId, sessionId: string, cwd?: string) =>
    ipcRenderer.invoke('agent:loadSession', backend, sessionId, cwd),
  reloadSession: (sessionId: string) => ipcRenderer.invoke('agent:reloadSession', sessionId),
  deleteSession: (backend: BackendId, sessionId: string) =>
    ipcRenderer.invoke('agent:deleteSession', backend, sessionId),
  onEvent: (cb: (ev: AgentEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, ev: AgentEvent): void => cb(ev)
    ipcRenderer.on('agent:event', listener)
    return () => ipcRenderer.removeListener('agent:event', listener)
  },
  onAutostart: (cb: (payload: AutostartPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AutostartPayload): void => cb(payload)
    ipcRenderer.on('agent:autostart', listener)
    return () => ipcRenderer.removeListener('agent:autostart', listener)
  },
  setTheme: (theme: Theme) => ipcRenderer.invoke('app:setTheme', theme),
  termCreate: (cwd?: string, cols?: number, rows?: number) => ipcRenderer.invoke('term:create', cwd, cols, rows),
  termInput: (id: string, data: string) => ipcRenderer.invoke('term:input', id, data),
  termResize: (id: string, cols: number, rows: number) => ipcRenderer.invoke('term:resize', id, cols, rows),
  termDispose: (id: string) => ipcRenderer.invoke('term:dispose', id),
  onTermData: (cb: (ev: TermDataEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, ev: TermDataEvent): void => cb(ev)
    ipcRenderer.on('term:data', listener)
    return () => ipcRenderer.removeListener('term:data', listener)
  },
  onTermExit: (cb: (ev: TermExitEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, ev: TermExitEvent): void => cb(ev)
    ipcRenderer.on('term:exit', listener)
    return () => ipcRenderer.removeListener('term:exit', listener)
  },
  getHomeDir: () => ipcRenderer.invoke('project:home'),
  projectLoad: (dir?: string) => ipcRenderer.invoke('project:load', dir),
  projectWriteMemory: (dir: string | undefined, text: string) => ipcRenderer.invoke('project:writeMemory', dir, text),
  projectAppendMemory: (dir: string | undefined, entry: string) => ipcRenderer.invoke('project:appendMemory', dir, entry),
  projectAddUploads: (dir: string | undefined) => ipcRenderer.invoke('project:addUploads', dir),
  projectReveal: (filePath: string) => ipcRenderer.invoke('project:reveal', filePath),
  projectCloneRepo: (dir: string | undefined, url: string) => ipcRenderer.invoke('project:cloneRepo', dir, url),
  toggleFullscreen: () => ipcRenderer.invoke('app:toggleFullscreen'),
  isFullscreen: () => ipcRenderer.invoke('app:isFullscreen'),
  isQa: () => ipcRenderer.invoke('app:isQa'),
  updateApp: () => ipcRenderer.invoke('app:update'),
  termCreateLogin: (backend: BackendId, cwd?: string, cols?: number, rows?: number) =>
    ipcRenderer.invoke('term:createLogin', backend, cwd, cols, rows),
  onFullscreen: (cb: (fullscreen: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, fullscreen: boolean): void => cb(fullscreen)
    ipcRenderer.on('app:fullscreen', listener)
    return () => ipcRenderer.removeListener('app:fullscreen', listener)
  }
}

contextBridge.exposeInMainWorld('agentApi', api)
