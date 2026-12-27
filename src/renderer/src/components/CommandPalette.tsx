import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../store'
import { IconSearch } from './Icons'

interface PaletteItem {
  id: string
  label: string
  hint?: string
  run: () => void
}

export function CommandPalette(): React.JSX.Element | null {
  const open = useApp((s) => s.paletteOpen)
  const setPaletteOpen = useApp((s) => s.setPaletteOpen)
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSel(0)
    const t = setTimeout(() => inputRef.current?.focus(), 30)
    return () => clearTimeout(t)
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return []
    const st = useApp.getState()
    const out: PaletteItem[] = []
    for (const id of st.order) {
      const sess = st.sessions[id]
      if (!sess) continue
      const agent = st.backends.find((b) => b.id === sess.backend)?.label ?? sess.backend
      out.push({
        id: 'open:' + id,
        label: sess.title?.trim() || 'New session',
        hint: `open session · ${agent}`,
        run: () => st.activateSession(id)
      })
    }
    for (const s of st.sidebarSessions) {
      if (st.sessions[s.id]) continue
      out.push({
        id: 'sb:' + s.id,
        label: s.title?.trim() || s.id.slice(0, 8),
        hint: `resume session${s.cwd ? ' · ' + s.cwd : ''}`,
        run: () => void st.openSession(s)
      })
    }
    out.push({ id: 'act:new', label: 'New session', hint: 'action', run: () => void st.newSession() })
    out.push({ id: 'act:cwd', label: 'Open folder…', hint: 'change working folder', run: () => void st.pickCwd() })
    if (st.activeId) {
      out.push({ id: 'act:reload', label: 'Reload current session', hint: 'action', run: () => void st.reloadSession() })
    }
    out.push({
      id: 'act:theme',
      label: 'Toggle light/dark theme',
      hint: 'action',
      run: () => st.setTheme(st.theme === 'dark' ? 'light' : 'dark')
    })
    out.push({ id: 'act:sidebar', label: 'Toggle sidebar', hint: 'Ctrl+B', run: () => st.toggleSidebar() })
    out.push({
      id: 'act:terminal',
      label: st.terminalOpen ? 'Hide terminal' : 'Show terminal',
      hint: 'Ctrl+`',
      run: () => st.toggleTerminal()
    })
    out.push({
      id: 'act:fullscreen',
      label: 'Toggle fullscreen',
      hint: 'F11',
      run: () => void st.toggleFullscreen()
    })
    return out
  }, [open, query])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((it) => (it.label + ' ' + (it.hint ?? '')).toLowerCase().includes(q))
  }, [items, query])

  if (!open) return null

  const runSel = (it?: PaletteItem): void => {
    if (!it) return
    setPaletteOpen(false)
    setTimeout(() => it.run(), 0)
  }

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setPaletteOpen(false)
      }}
    >
      <div className="palette" role="dialog" aria-label="Command palette">
        <div className="palette-input-row">
          <IconSearch size={15} />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Search sessions and actions…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSel(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setPaletteOpen(false)
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSel((v) => Math.min(v + 1, Math.max(0, filtered.length - 1)))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((v) => Math.max(v - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                runSel(filtered[sel])
              }
            }}
          />
        </div>
        <div className="palette-list">
          {filtered.length === 0 ? <div className="palette-empty">No matches</div> : null}
          {filtered.map((it, i) => (
            <button
              key={it.id}
              className={`palette-item ${i === sel ? 'selected' : ''}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => runSel(it)}
            >
              <span className="pi-label">{it.label}</span>
              {it.hint ? <span className="pi-hint">{it.hint}</span> : null}
            </button>
          ))}
        </div>
        <div className="palette-foot">↑↓ navigate · Enter select · Esc close</div>
      </div>
    </div>
  )
}
