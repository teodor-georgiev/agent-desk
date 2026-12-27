export type BackendId = 'commandcode' | 'claude' | 'codex' | 'opencode'
export type Theme = 'light' | 'dark'

export interface ConfigOptionValue {
  value: string
  name: string
  description?: string
}

export interface ConfigOptionView {
  id: string
  name: string
  category?: string
  type: 'select' | 'boolean'
  currentValue?: string | boolean
  options?: ConfigOptionValue[]
}

export interface ModeView {
  id: string
  name: string
  description?: string
}

export interface ModesView {
  current?: string
  available: ModeView[]
}

export interface AvailableCommand {
  name: string
  description: string
  inputHint?: string
}

export interface BackendInfo {
  id: BackendId
  label: string
  available: boolean
  version?: string
  detail?: string
}

export interface ToolLocation {
  path: string
  line?: number
}

export interface ToolCallInfo {
  id: string
  title: string
  kind?: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  locations?: ToolLocation[]
  content?: unknown[]
  rawInput?: unknown
  rawOutput?: unknown
}

export interface PlanEntry {
  content: string
  priority?: string
  status?: string
}

export interface WebSearchSource {
  title: string
  url: string
  domain: string
  snippet: string
  excerpt?: string
}

export interface WebSearchResult {
  queries: string[]
  sources: WebSearchSource[]
  tookMs: number
  cached?: boolean
  context?: string
  error?: string
}

export interface PermissionOption {
  optionId: string
  name: string
  kind?: string
}

export interface SessionSummary {
  id: string
  backend: BackendId
  title?: string
  cwd?: string
  updatedAt?: string
}

export type AgentEvent =
  | { type: 'session_started'; sessionId: string; backend: BackendId; cwd: string; replaces?: string }
  | { type: 'user_message'; sessionId: string; text: string }
  | { type: 'message_chunk'; sessionId: string; text: string }
  | { type: 'thought_chunk'; sessionId: string; text: string }
  | { type: 'tool_call'; sessionId: string; toolCall: ToolCallInfo }
  | { type: 'tool_call_update'; sessionId: string; toolCallId: string; patch: Partial<ToolCallInfo> }
  | { type: 'plan'; sessionId: string; entries: PlanEntry[] }
  | {
      type: 'permission_request'
      sessionId: string
      requestId: string
      toolCall?: Partial<ToolCallInfo> & { id?: string }
      options: PermissionOption[]
    }
  | { type: 'permission_resolved'; sessionId: string; requestId: string }
  | { type: 'mode_changed'; sessionId: string; modeId: string }
  | { type: 'config_options'; sessionId: string; options: ConfigOptionView[] }
  | { type: 'session_title'; sessionId: string; title: string }
  | { type: 'available_commands'; sessionId: string; commands: AvailableCommand[] }
  | { type: 'usage'; sessionId: string; used?: number; size?: number; cost?: number; currency?: string }
  | { type: 'turn_end'; sessionId: string; stopReason?: string }
  | {
      type: 'subagent_update'
      sessionId: string
      subagentId: string
      title?: string
      role?: string
      description?: string
      cwd?: string
      state?: string
      stopReason?: string
    }
  | { type: 'subagent_prompt'; sessionId: string; subagentId: string; text: string }
  | { type: 'subagent_chunk'; sessionId: string; subagentId: string; text: string; thought?: boolean }
  | { type: 'subagent_tool'; sessionId: string; subagentId: string; toolCall: ToolCallInfo }
  | {
      type: 'subagent_tool_update'
      sessionId: string
      subagentId: string
      toolCallId: string
      patch: Partial<ToolCallInfo>
    }
  | { type: 'subagent_usage'; sessionId: string; subagentId: string; used?: number; size?: number; cost?: number; currency?: string }
  | {
      type: 'subagent_result'
      sessionId: string
      subagentId: string
      text?: string
      state?: string
      role?: string
      used?: number
      turns?: number
      toolUses?: number
      durationMs?: number
    }
  | { type: 'error'; sessionId?: string; message: string }

export interface CreateSessionOptions {
  cwd: string
  model?: string
  effort?: string
  mode?: string
  /** Optimistic renderer placeholder id that this session replaces. */
  clientTempId?: string
}

export interface CreateSessionResult {
  sessionId: string
  configOptions: ConfigOptionView[]
  modes?: ModesView | null
  availableCommands?: AvailableCommand[]
}

export interface AutostartPayload {
  cwd?: string
  prompt?: string
}

export interface AttachmentImage {
  name: string
  mimeType: string
  /** base64-encoded file bytes */
  data: string
}

export interface ProjectUpload {
  name: string
  path: string
  size: number
}

export interface ProjectState {
  dir: string
  memory: string
  uploads: ProjectUpload[]
}

export interface CloneRepoResult {
  ok: boolean
  path?: string
  error?: string
}

export interface TermDataEvent {
  id: string
  data: string
}

export interface TermExitEvent {
  id: string
  exitCode?: number
}

export type UpdateChanged = 'none' | 'renderer' | 'main' | 'preload' | 'main+preload'

export interface UpdateResult {
  ok: boolean
  changed: UpdateChanged
  error?: string
}

export interface LoginTermInfo {
  id: string
  label: string
}

export interface AgentApi {
  getBackends(): Promise<BackendInfo[]>
  pickFolder(): Promise<string | null>
  pickImages(): Promise<AttachmentImage[]>
  createSession(backend: BackendId, opts: CreateSessionOptions): Promise<CreateSessionResult>
  prewarm(backend: BackendId, cwd?: string): Promise<boolean>
  prompt(sessionId: string, text: string, images?: AttachmentImage[]): Promise<void>
  webSearch(text: string): Promise<WebSearchResult>
  openExternal(url: string): Promise<boolean>
  cancel(sessionId: string): Promise<void>
  respondPermission(sessionId: string, requestId: string, optionId: string | null): Promise<void>
  setMode(sessionId: string, modeId: string): Promise<void>
  setConfigOption(sessionId: string, configId: string, value: string): Promise<ConfigOptionView[]>
  disposeSession(sessionId: string): Promise<void>
  listSessions(backend: BackendId): Promise<SessionSummary[]>
  loadSession(backend: BackendId, sessionId: string, cwd?: string): Promise<CreateSessionResult>
  reloadSession(sessionId: string): Promise<CreateSessionResult>
  deleteSession(backend: BackendId, sessionId: string): Promise<boolean>
  onEvent(cb: (ev: AgentEvent) => void): () => void
  onAutostart(cb: (payload: AutostartPayload) => void): () => void
  getHomeDir(): Promise<string>
  projectLoad(dir?: string): Promise<ProjectState>
  projectWriteMemory(dir: string | undefined, text: string): Promise<boolean>
  projectAppendMemory(dir: string | undefined, entry: string): Promise<string>
  projectAddUploads(dir: string | undefined): Promise<ProjectUpload[]>
  projectReveal(path: string): Promise<void>
  projectCloneRepo(dir: string | undefined, url: string): Promise<CloneRepoResult>
  toggleFullscreen(): Promise<boolean>
  isFullscreen(): Promise<boolean>
  isQa(): Promise<boolean>
  updateApp(): Promise<UpdateResult>
  onFullscreen(cb: (fullscreen: boolean) => void): () => void
  setTheme(theme: Theme): Promise<void>
  termCreate(cwd?: string, cols?: number, rows?: number): Promise<string>
  termCreateLogin(backend: BackendId, cwd?: string, cols?: number, rows?: number): Promise<LoginTermInfo>
  termInput(id: string, data: string): Promise<void>
  termResize(id: string, cols: number, rows: number): Promise<void>
  termDispose(id: string): Promise<void>
  onTermData(cb: (ev: TermDataEvent) => void): () => void
  onTermExit(cb: (ev: TermExitEvent) => void): () => void
}
