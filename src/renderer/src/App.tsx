import { Fragment, useEffect, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { ChatView } from './components/ChatView'
import { useApp } from './store'
import type { SessionSummary } from '../../shared/types'

const SESSION_MIME = 'application/x-agent-session'
const PANE_MIN_W = 340

export default function App(): React.JSX.Element {
  const toast = useApp((s) => s.toast)
  const setToast = useApp((s) => s.setToast)
  const panes = useApp((s) => s.order)
  const [weights, setWeights] = useState<Record<string, number>>({})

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
    void useApp
      .getState()
      .loadBackends()
      .then(() => useApp.getState().refreshSessions())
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
      off()
      offAuto()
      offFs()
    }
  }, [])

  return (
    <div className="app">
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
      {toast ? (
        <div className="toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      ) : null}
    </div>
  )
}
