import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useApp } from '../store'
import type { Theme } from '../../../shared/types'
import { IconClose, IconRotate } from './Icons'

function xtermTheme(theme: Theme): {
  background: string
  foreground: string
  cursor: string
  cursorAccent: string
  selectionBackground: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
} {
  if (theme === 'light') {
    return {
      background: '#ffffff',
      foreground: '#2b2b2b',
      cursor: '#2f6fe0',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(59, 130, 246, 0.25)',
      black: '#2b2b2b',
      red: '#c4314b',
      green: '#1e7f43',
      yellow: '#a05a00',
      blue: '#2563eb',
      magenta: '#9333ea',
      cyan: '#0e7490',
      white: '#6b7280',
      brightBlack: '#6b7280',
      brightRed: '#dc2626',
      brightGreen: '#16a34a',
      brightYellow: '#ca8a04',
      brightBlue: '#3b82f6',
      brightMagenta: '#a855f7',
      brightCyan: '#0891b2',
      brightWhite: '#141414'
    }
  }
  return {
    background: '#141414',
    foreground: '#d8d8d8',
    cursor: '#6ea8fe',
    cursorAccent: '#141414',
    selectionBackground: 'rgba(74, 127, 232, 0.3)',
    black: '#1c1c1c',
    red: '#f07178',
    green: '#9ad36d',
    yellow: '#ffcb6b',
    blue: '#82aaff',
    magenta: '#c792ea',
    cyan: '#89ddff',
    white: '#d8d8d8',
    brightBlack: '#6f6f6f',
    brightRed: '#ff8a8a',
    brightGreen: '#a8e06d',
    brightYellow: '#ffd479',
    brightBlue: '#9bb8ff',
    brightMagenta: '#d59ff0',
    brightCyan: '#9de6ff',
    brightWhite: '#f2f2f2'
  }
}

export function TerminalPanel(): React.JSX.Element {
  const cwd = useApp((s) => s.cwd)
  const theme = useApp((s) => s.theme)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const [gen, setGen] = useState(0)
  const [exited, setExited] = useState(false)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    setExited(false)
    const term = new Terminal({
      fontSize: 12,
      lineHeight: 1.25,
      fontFamily: 'Cascadia Mono, Consolas, "Courier New", monospace',
      cursorBlink: true,
      scrollback: 5000,
      theme: xtermTheme(useApp.getState().theme)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    termRef.current = term
    let disposed = false
    let termId: string | null = null
    let raf = 0

    const fitAndResize = (): void => {
      try {
        fit.fit()
      } catch {
        /* not laid out yet */
      }
      if (termId) void window.agentApi.termResize(termId, term.cols, term.rows).catch(() => {})
    }

    const offData = window.agentApi.onTermData((ev) => {
      if (ev.id === termId) term.write(ev.data)
    })
    const offExit = window.agentApi.onTermExit((ev) => {
      if (ev.id === termId) {
        termId = null
        setExited(true)
        term.write('\r\n\x1b[90m[process exited]\x1b[0m\r\n')
      }
    })
    const dataSub = term.onData((d) => {
      if (termId) void window.agentApi.termInput(termId, d).catch(() => {})
    })
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(fitAndResize)
    })
    ro.observe(host)
    requestAnimationFrame(() => {
      fitAndResize()
      void (async () => {
        try {
          const id = await window.agentApi.termCreate(
            useApp.getState().cwd || undefined,
            Math.max(20, term.cols),
            Math.max(4, term.rows)
          )
          if (disposed) {
            void window.agentApi.termDispose(id).catch(() => {})
            return
          }
          termId = id
          fitAndResize()
          term.focus()
        } catch (e) {
          term.write(`\x1b[31mFailed to start terminal: ${String((e as Error)?.message ?? e)}\x1b[0m\r\n`)
        }
      })()
    })

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      offData()
      offExit()
      dataSub.dispose()
      if (termId) void window.agentApi.termDispose(termId).catch(() => {})
      term.dispose()
      termRef.current = null
    }
  }, [gen])

  useEffect(() => {
    const term = termRef.current
    if (term) term.options.theme = xtermTheme(theme)
  }, [theme])

  return (
    <div className="terminal-panel">
      <div className="term-head">
        <span className="term-title">Terminal</span>
        <span className="term-cwd" title={cwd}>
          {exited ? 'process exited' : cwd || 'home'}
        </span>
        <button className="pane-close" title="New terminal" onClick={() => setGen((g) => g + 1)}>
          <IconRotate size={14} />
        </button>
        <button
          className="pane-close"
          title="Close terminal (Ctrl+`)"
          onClick={() => useApp.getState().toggleTerminal(false)}
        >
          <IconClose size={14} />
        </button>
      </div>
      <div className="term-host" ref={hostRef} />
    </div>
  )
}
