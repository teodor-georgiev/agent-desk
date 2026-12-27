import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, type IPty } from '@lydell/node-pty'
import type { SpawnSpec } from './backends'

function resolveShell(): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    const candidates = [
      path.join(process.env.ProgramFiles ?? '', 'PowerShell', '7', 'pwsh.exe'),
      path.join(process.env.ProgramFiles ?? '', 'PowerShell', '7-preview', 'pwsh.exe')
    ]
    for (const c of candidates) {
      try {
        if (c && fs.existsSync(c)) return { file: c, args: ['-NoLogo'] }
      } catch {
        /* ignore */
      }
    }
    const winPs = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    try {
      if (fs.existsSync(winPs)) return { file: winPs, args: ['-NoLogo'] }
    } catch {
      /* ignore */
    }
    return { file: 'powershell.exe', args: ['-NoLogo'] }
  }
  return { file: process.env.SHELL || '/bin/bash', args: [] }
}

export class TerminalManager {
  private terms = new Map<string, IPty>()
  private seq = 0

  constructor(private send: (channel: string, payload: unknown) => void) {}

  create(cwd?: string, cols?: number, rows?: number): string {
    const { file, args } = resolveShell()
    return this.spawnTerm(file, args, cwd, cols, rows)
  }

  createWithSpec(
    spec: SpawnSpec,
    cwd?: string,
    cols?: number,
    rows?: number,
    onExit?: (exitCode: number) => void
  ): string {
    return this.spawnTerm(spec.command, spec.args, cwd, cols, rows, spec.env, onExit)
  }

  private spawnTerm(
    file: string,
    args: string[],
    cwd?: string,
    cols?: number,
    rows?: number,
    extraEnv?: Record<string, string>,
    onExit?: (exitCode: number) => void
  ): string {
    const id = `term-${++this.seq}-${Date.now()}`
    let startCwd = cwd && cwd.trim() ? cwd : os.homedir()
    try {
      if (!fs.statSync(startCwd).isDirectory()) startCwd = os.homedir()
    } catch {
      startCwd = os.homedir()
    }
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') env[k] = v
    }
    delete env.ELECTRON_RUN_AS_NODE
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    if (extraEnv) Object.assign(env, extraEnv)
    const c = Math.max(2, Math.floor(cols || 100))
    const r = Math.max(2, Math.floor(rows || 30))
    const pty = spawn(file, args, { name: 'xterm-256color', cols: c, rows: r, cwd: startCwd, env })
    this.terms.set(id, pty)
    pty.onData((data) => this.send('term:data', { id, data }))
    pty.onExit((ev) => {
      this.terms.delete(id)
      this.send('term:exit', { id, exitCode: ev.exitCode })
      onExit?.(ev.exitCode)
    })
    return id
  }

  write(id: string, data: string): void {
    const p = this.terms.get(id)
    if (!p) return
    try {
      p.write(data)
    } catch {
      /* pty closed */
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const p = this.terms.get(id)
    if (!p) return
    try {
      p.resize(Math.max(2, Math.floor(cols)), Math.max(2, Math.floor(rows)))
    } catch {
      /* pty closed */
    }
  }

  dispose(id: string): void {
    const p = this.terms.get(id)
    if (!p) return
    this.terms.delete(id)
    try {
      p.kill()
    } catch {
      /* ignore */
    }
  }

  disposeAll(): void {
    for (const id of [...this.terms.keys()]) this.dispose(id)
  }
}
