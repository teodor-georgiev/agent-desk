import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { BackendId, BackendInfo } from '../shared/types'

export interface SpawnSpec {
  command: string
  args: string[]
  env?: Record<string, string>
}

export interface BackendDef {
  id: BackendId
  label: string
  resolveSpawn(appRoot: string): SpawnSpec | null
  detect(appRoot: string): BackendInfo
}

function nodeExe(): string {
  const cand = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe')
  return fs.existsSync(cand) ? cand : 'node'
}

function npmRoot(): string {
  const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appdata, 'npm', 'node_modules')
}

function findOpencodeCli(): string | null {
  const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  const cliRoot = path.join(appdata, 'rune-opencode.stable', 'cli')
  if (fs.existsSync(cliRoot)) {
    const dirs = fs
      .readdirSync(cliRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const dir of dirs) {
      for (const exe of ['opencode-cli.exe', 'opencode.exe']) {
        const p = path.join(cliRoot, dir, exe)
        if (fs.existsSync(p)) return p
      }
    }
  }
  const npmExe = path.join(npmRoot(), 'opencode-ai', 'bin', 'opencode.exe')
  if (fs.existsSync(npmExe)) return npmExe
  return null
}

function commandCodeEntry(): string {
  return path.join(npmRoot(), 'command-code', 'dist', 'index.mjs')
}

const defs: BackendDef[] = [
  {
    id: 'commandcode',
    label: 'Command Code',
    resolveSpawn() {
      const entry = commandCodeEntry()
      if (!fs.existsSync(entry)) return null
      return { command: nodeExe(), args: [entry, 'acp'] }
    },
    detect() {
      const entry = commandCodeEntry()
      const ok = fs.existsSync(entry)
      return { id: 'commandcode', label: 'Command Code', available: ok, detail: ok ? 'cmdc acp' : 'command-code CLI not found' }
    }
  },
  {
    id: 'claude',
    label: 'Claude Code',
    resolveSpawn(appRoot) {
      const adapter = path.join(appRoot, 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js')
      if (!fs.existsSync(adapter)) return null
      return { command: nodeExe(), args: [adapter] }
    },
    detect(appRoot) {
      const adapter = path.join(appRoot, 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js')
      const ok = fs.existsSync(adapter)
      return { id: 'claude', label: 'Claude Code', available: ok, detail: ok ? 'claude-agent-acp' : 'adapter missing' }
    }
  },
  {
    id: 'codex',
    label: 'Codex',
    resolveSpawn(appRoot) {
      const adapter = path.join(appRoot, 'node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js')
      if (!fs.existsSync(adapter)) return null
      return { command: nodeExe(), args: [adapter] }
    },
    detect(appRoot) {
      const adapter = path.join(appRoot, 'node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js')
      const ok = fs.existsSync(adapter)
      return { id: 'codex', label: 'Codex', available: ok, detail: ok ? 'codex-acp' : 'adapter missing' }
    }
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    resolveSpawn() {
      const exe = findOpencodeCli()
      if (!exe) return null
      return { command: exe, args: ['acp'] }
    },
    detect() {
      const exe = findOpencodeCli()
      return { id: 'opencode', label: 'OpenCode', available: !!exe, detail: exe ?? 'opencode CLI not found' }
    }
  }
]

export function getBackendDefs(): BackendDef[] {
  return defs
}

export function detectBackends(appRoot: string): BackendInfo[] {
  return defs.map((d) => d.detect(appRoot))
}

function cmdExe(): string {
  const cand = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  return fs.existsSync(cand) ? cand : 'cmd.exe'
}

export function resolveLoginSpec(backend: BackendId): { spec: SpawnSpec; label: string } | null {
  if (backend === 'commandcode') {
    const entry = commandCodeEntry()
    if (!fs.existsSync(entry)) return null
    return { spec: { command: nodeExe(), args: [entry, 'login'] }, label: 'cmdc login' }
  }
  if (backend === 'claude') {
    const exe = path.join(npmRoot(), '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
    if (fs.existsSync(exe)) return { spec: { command: exe, args: ['auth', 'login'] }, label: 'claude auth login' }
    const cmd = path.join(npmRoot(), 'claude.cmd')
    if (fs.existsSync(cmd)) {
      return { spec: { command: cmdExe(), args: ['/c', cmd, 'auth', 'login'] }, label: 'claude auth login' }
    }
    return null
  }
  if (backend === 'codex') {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
    const exe = path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
    if (fs.existsSync(exe)) return { spec: { command: exe, args: ['login'] }, label: 'codex login' }
    const cmd = path.join(npmRoot(), 'codex.cmd')
    if (fs.existsSync(cmd)) {
      return { spec: { command: cmdExe(), args: ['/c', cmd, 'login'] }, label: 'codex login' }
    }
    return null
  }
  if (backend === 'opencode') {
    const exe = findOpencodeCli()
    if (!exe) return null
    return { spec: { command: exe, args: ['auth', 'login'] }, label: 'opencode auth login' }
  }
  return null
}
