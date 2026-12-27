import { useEffect, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { ChatView } from './components/ChatView'
import { TopBar } from './components/TopBar'
import { CommandPalette } from './components/CommandPalette'
import { ProjectPanel } from './components/ProjectPanel'
import { TerminalPanel } from './components/TerminalPanel'
import { effectiveGridCols, useApp } from './store'
import type { BackendId, SessionSummary } from '../../shared/types'

const SESSION_MIME = 'application/x-agent-session'
const STORED_TABS_KEY = 'agent-desk-open-tabs'
const STORED_ACTIVE_KEY = 'agent-desk-active-tab'
const STORED_COL_W_KEY = 'agent-desk-grid-col-weights'
const STORED_ROW_W_KEY = 'agent-desk-grid-row-weights'
const COL_MIN_W = 220
const ROW_MIN_H = 150

interface StoredTab {
  id: string
  backend: BackendId
  title?: string
  cwd?: string
  updatedAt?: string
}

function loadStoredTabs(): StoredTab[] {
  try {
    const raw = localStorage.getItem(STORED_TABS_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr.filter((t): t is StoredTab => !!t && typeof t.id === 'string' && typeof t.backend === 'string')
  } catch {
    return []
  }
}

function loadStoredArr(key: string): number[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((v): v is number => typeof v === 'number' && isFinite(v) && v > 0) : []
  } catch {
    return []
  }
}

function fitWeights(arr: number[], len: number): number[] {
  const out: number[] = []
  for (let i = 0; i < len; i++) out.push(arr[i] ?? 1)
  return out
}

export default function App(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const setToast = useApp((s) => s.setToast)
  const panes = useApp((s) => s.order)
  const sidebarCollapsed = useApp((s) => s.sidebarCollapsed)
  const terminalOpen = useApp((s) => s.terminalOpen)
  const gridColsPref = useApp((s) => s.gridCols)
  const [colW, setColW] = useState<number[]>(() => loadStoredArr(STORED_COL_W_KEY))
  const [rowW, setRowW] = useState<number[]>(() => loadStoredArr(STORED_ROW_W_KEY))
  const restoringRef = useRef(false)
  const readyToPersistRef = useRef(false)

  const n = panes.length
  const cols = effectiveGridCols(n, gridColsPref)
  const rows = Math.max(1, Math.ceil(n / cols))
  const colWeights = fitWeights(colW, cols)
  const rowWeights = fitWeights(rowW, rows)
  const layoutKey = `${cols}x${rows}:${panes.join(',')}`
  const prevLayoutRef = useRef<string | null>(null)

  // Equal pane sizes by default: whenever the pane layout changes (chat opened,
  // closed, reordered, grid mode switched, restored at launch), reset weights.
  useEffect(() => {
    if (prevLayoutRef.current === layoutKey) return
    prevLayoutRef.current = layoutKey
    setColW(Array.from({ length: cols }, () => 1))
    setRowW(Array.from({ length: rows }, () => 1))
  }, [layoutKey, cols, rows])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        const st = useApp.getState()
        st.setPaletteOpen(!st.paletteOpen)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        e.stopPropagation()
        useApp.getState().toggleSidebar()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        e.stopPropagation()
        void useApp.getState().newSession()
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault()
        e.stopPropagation()
        useApp.getState().toggleTerminal()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(STORED_COL_W_KEY, JSON.stringify(colW))
    } catch {
      /* ignore */
    }
  }, [colW])

  useEffect(() => {
    try {
      localStorage.setItem(STORED_ROW_W_KEY, JSON.stringify(rowW))
    } catch {
      /* ignore */
    }
  }, [rowW])

  useEffect(() => {
    let last = ''
    const persist = (): void => {
      if (!readyToPersistRef.current || restoringRef.current) return
      const st = useApp.getState()
      const tabs: StoredTab[] = st.order.map((id) => {
        const s = st.sessions[id]
        const sum = st.sidebarSessions.find((x) => x.id === id)
        return {
          id,
          backend: s?.backend ?? sum?.backend ?? st.backend,
          title: s?.title ?? sum?.title,
          cwd: s?.cwd ?? sum?.cwd,
          updatedAt: sum?.updatedAt
        }
      })
      const payload = JSON.stringify({ t: tabs, a: st.activeId })
      if (payload === last) return
      last = payload
      try {
        localStorage.setItem(STORED_TABS_KEY, JSON.stringify(tabs))
        if (st.activeId && tabs.some((t) => t.id === st.activeId)) localStorage.setItem(STORED_ACTIVE_KEY, st.activeId)
        else localStorage.removeItem(STORED_ACTIVE_KEY)
      } catch {
        /* ignore */
      }
    }
    const unsub = useApp.subscribe(persist)
    return unsub
  }, [])

  const startColResize = (e: React.MouseEvent, boundary: number): void => {
    e.preventDefault()
    const root = (e.currentTarget as HTMLElement).parentElement
    if (!root) return
    const leftEl = root.querySelector<HTMLElement>(`[data-session-id="${panes[boundary]}"]`)
    const rightEl = root.querySelector<HTMLElement>(`[data-session-id="${panes[boundary + 1]}"]`)
    if (!leftEl || !rightEl) return
    const l0 = leftEl.getBoundingClientRect().width
    const r0 = rightEl.getBoundingClientRect().width
    const room = l0 + r0
    const pair = colWeights[boundary] + colWeights[boundary + 1]
    const startX = e.clientX
    const onMove = (ev: MouseEvent): void => {
      const newL = Math.min(Math.max(l0 + ev.clientX - startX, COL_MIN_W), room - COL_MIN_W)
      const wl = pair * (newL / room)
      setColW(() => {
        const next = [...colWeights]
        next[boundary] = wl
        next[boundary + 1] = pair - wl
        return next
      })
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.classList.remove('resizing', 'resizing-col')
    }
    document.body.classList.add('resizing', 'resizing-col')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startRowResize = (e: React.MouseEvent, boundary: number): void => {
    e.preventDefault()
    const root = (e.currentTarget as HTMLElement).parentElement
    if (!root) return
    const topEl = root.querySelector<HTMLElement>(`[data-session-id="${panes[boundary * cols]}"]`)
    const bottomEl = root.querySelector<HTMLElement>(`[data-session-id="${panes[(boundary + 1) * cols]}"]`)
    if (!topEl || !bottomEl) return
    const t0 = topEl.getBoundingClientRect().height
    const b0 = bottomEl.getBoundingClientRect().height
    const room = t0 + b0
    const pair = rowWeights[boundary] + rowWeights[boundary + 1]
    const startY = e.clientY
    const onMove = (ev: MouseEvent): void => {
      const newT = Math.min(Math.max(t0 + ev.clientY - startY, ROW_MIN_H), room - ROW_MIN_H)
      const wt = pair * (newT / room)
      setRowW(() => {
        const next = [...rowWeights]
        next[boundary] = wt
        next[boundary + 1] = pair - wt
        return next
      })
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.classList.remove('resizing', 'resizing-row')
    }
    document.body.classList.add('resizing', 'resizing-row')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await useApp.getState().loadBackends()
      if (cancelled) return
      void useApp.getState().refreshSessions()
      void useApp.getState().loadProject()
      void window.agentApi.setTheme(useApp.getState().theme).catch(() => {})
      const saved = loadStoredTabs()
      if (saved.length === 0) {
        readyToPersistRef.current = true
        return
      }
      restoringRef.current = true
      try {
        await Promise.all(saved.map((t) => useApp.getState().openSession(t as SessionSummary)))
        if (cancelled) return
        const st = useApp.getState()
        const order = saved.map((t) => t.id).filter((id) => !!st.sessions[id])
        let savedActive: string | null = null
        try {
          savedActive = localStorage.getItem(STORED_ACTIVE_KEY)
        } catch {
          /* ignore */
        }
        const activeId = savedActive && order.includes(savedActive) ? savedActive : (order[order.length - 1] ?? null)
        useApp.setState({ order, activeId })
      } finally {
        restoringRef.current = false
        readyToPersistRef.current = true
      }
    })()
    void window.agentApi
      .isFullscreen()
      .then((v) => useApp.getState().setFullscreen(v))
      .catch(() => {})
    const off = window.agentApi.onEvent((ev) => useApp.getState().handleEvent(ev))
    const offAuto = window.agentApi.onAutostart((payload) => {
      void (async () => {
        const st = useApp.getState()
        if (payload.cwd) st.setCwd(payload.cwd)
        await st.newSession()
        const after = useApp.getState()
        if (payload.prompt && after.activeId) await after.sendPrompt(payload.prompt)
      })()
    })
    const offFs = window.agentApi.onFullscreen((v) => useApp.getState().setFullscreen(v))
    return () => {
      cancelled = true
      off()
      offAuto()
      offFs()
    }
  }, [])

  return (
    <div className="app">
      <TopBar />
      <div className={`app-body${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <Sidebar />
        <div
          className="panes"
          style={{
            gridTemplateColumns:
              cols === 1 ? 'minmax(0, 1fr)' : colWeights.map((w) => `minmax(0, ${w.toFixed(4)}fr)`).join(' 1px '),
            gridTemplateRows:
              rows === 1 ? 'minmax(0, 1fr)' : rowWeights.map((w) => `minmax(0, ${w.toFixed(4)}fr)`).join(' 1px ')
          }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(SESSION_MIME)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(SESSION_MIME)
          if (!raw) return
          e.preventDefault()
          try {
            const summary = JSON.parse(raw) as SessionSummary
            if (summary && summary.id) void useApp.getState().openSession(summary)
          } catch {
            /* ignore malformed drag payload */
          }
        }}
      >
        {panes.length === 0 ? (
          <ChatView sessionId={null} />
        ) : (
          <>
            {panes.map((id, i) => (
              <ChatView
                key={id}
                sessionId={id}
                style={{ gridColumn: 2 * (i % cols) + 1, gridRow: 2 * Math.floor(i / cols) + 1 }}
              />
            ))}
            {Array.from({ length: Math.max(0, cols - 1) }, (_, i) => (
              <div
                key={`colres-${i}`}
                className="grid-resizer col"
                title="Drag to resize columns"
                style={{ gridColumn: 2 * (i + 1), gridRow: '1 / -1' }}
                onMouseDown={(e) => startColResize(e, i)}
              />
            ))}
            {Array.from({ length: Math.max(0, rows - 1) }, (_, j) => (
              <div
                key={`rowres-${j}`}
                className="grid-resizer row"
                title="Drag to resize rows"
                style={{ gridColumn: '1 / -1', gridRow: 2 * (j + 1) }}
                onMouseDown={(e) => startRowResize(e, j)}
              />
            ))}
          </>
        )}
        </div>
        {terminalOpen ? <TerminalPanel /> : null}
      </div>
      <CommandPalette />
      <ProjectPanel />
      {toast ? (
        <div className="toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      ) : null}
    </div>
  )
}
