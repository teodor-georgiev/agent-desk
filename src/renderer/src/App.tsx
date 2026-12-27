import { Fragment, useEffect, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { ChatView } from './components/ChatView'
import { TopBar } from './components/TopBar'
import { useApp } from './store'
import type { BackendId, SessionSummary } from '../../shared/types'

const SESSION_MIME = 'application/x-agent-session'
const PANE_MIN_W = 340
const STORED_TABS_KEY = 'agent-desk-open-tabs'
const STORED_ACTIVE_KEY = 'agent-desk-active-tab'
const STORED_WEIGHTS_KEY = 'agent-desk-pane-weights'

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

function loadStoredWeights(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORED_WEIGHTS_KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    return obj && typeof obj === 'object' ? (obj as Record<string, number>) : {}
  } catch {
    return {}
  }
}

export default function App(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const setToast = useApp((s) => s.setToast)
  const panes = useApp((s) => s.order)
  const [weights, setWeights] = useState<Record<string, number>>(loadStoredWeights)
  const restoringRef = useRef(false)
  const readyToPersistRef = useRef(false)

  useEffect(() => {
    try {
      localStorage.setItem(STORED_WEIGHTS_KEY, JSON.stringify(weights))
    } catch {
      /* ignore */
    }
  }, [weights])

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
          cwd: s?.cwd ?? sum?.cwd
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

  const startResize = (e: React.MouseEvent, leftId: string, rightId: string): void => {
    e.preventDefault()
    const row = (e.currentTarget as HTMLElement).parentElement
    if (!row) return
    const leftEl = row.querySelector<HTMLElement>(`[data-session-id="${leftId}"]`)
    const rightEl = row.querySelector<HTMLElement>(`[data-session-id="${rightId}"]`)
    if (!leftEl || !rightEl) return
    const l0 = leftEl.getBoundingClientRect().width
    const r0 = rightEl.getBoundingClientRect().width
    const room = l0 + r0
    const pairWeight = (weights[leftId] ?? 1) + (weights[rightId] ?? 1)
    const startX = e.clientX
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX
      const newL = Math.min(Math.max(l0 + dx, PANE_MIN_W), room - PANE_MIN_W)
      const wl = pairWeight * (newL / room)
      setWeights((w) => ({ ...w, [leftId]: wl, [rightId]: pairWeight - wl }))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.classList.remove('resizing')
    }
    document.body.classList.add('resizing')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await useApp.getState().loadBackends()
      if (cancelled) return
      void useApp.getState().refreshSessions()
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
      <div className="app-body">
        <Sidebar />
        <div
          className="panes"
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
          panes.map((id, i) => (
            <Fragment key={id}>
              {i > 0 ? (
                <div
                  className="pane-resizer"
                  title="Drag to resize"
                  onMouseDown={(e) => startResize(e, panes[i - 1], id)}
                />
              ) : null}
              <ChatView sessionId={id} style={{ flexGrow: weights[id] ?? 1 }} />
            </Fragment>
          ))
        )}
        </div>
      </div>
      {toast ? (
        <div className="toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      ) : null}
    </div>
  )
}
