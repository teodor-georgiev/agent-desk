import { useState } from 'react'
import { useApp } from '../store'
import type { BackendId } from '../../../shared/types'
import { IconFolderOpen, IconPlus, IconRotate } from './Icons'
import commandCodeIcon from '../assets/icons/commandcode.png'
import claudeIcon from '../assets/icons/claude.png'
import codexIcon from '../assets/icons/codex.png'
import opencodeIcon from '../assets/icons/opencode.png'

const BACKEND_ICONS: Record<BackendId, string> = {
  commandcode: commandCodeIcon,
  claude: claudeIcon,
  codex: codexIcon,
  opencode: opencodeIcon
}

function shortId(id: string): string {
  return id.slice(0, 8)
}

function timeAgo(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  const diff = Date.now() - d.getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

function dayBucket(iso?: string): 'Today' | 'Yesterday' | 'Earlier' {
  if (!iso) return 'Earlier'
  const d = new Date(iso)
  const now = new Date()
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86400000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return 'Earlier'
}

export function Sidebar(): React.JSX.Element {
  const backends = useApp((s) => s.backends)
  const backend = useApp((s) => s.backend)
  const cwd = useApp((s) => s.cwd)
  const sessions = useApp((s) => s.sidebarSessions)
  const sidebarLoading = useApp((s) => s.sidebarLoading)
  const activeId = useApp((s) => s.activeId)
  const creating = useApp((s) => s.creating)
  const fullscreen = useApp((s) => s.fullscreen)
  const theme = useApp((s) => s.theme)
  const order = useApp((s) => s.order)
  const [showAll, setShowAll] = useState(false)
  const visibleSessions = showAll ? sessions : sessions.slice(0, 10)

  return (
    <aside className="sidebar">
      <div className="brand-row">
        <div className="brand">agent-desk</div>
        <button
          className="icon-btn"
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => useApp.getState().setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? '☀' : '☾'}
        </button>
        <button
          className="icon-btn"
          title={fullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'}
          onClick={() => void useApp.getState().toggleFullscreen()}
        >
          {fullscreen ? '🗗' : '⛶'}
        </button>
      </div>

      <div className="side-section">Agents</div>
      <div className="backend-list">
        {backends.map((b) => (
          <button
            key={b.id}
            className={`backend-item ${b.id === backend ? 'active' : ''}`}
            disabled={!b.available}
            title={b.detail}
            onClick={() => {
              useApp.getState().setBackend(b.id)
              void useApp.getState().refreshSessions()
            }}
          >
            <img className="bl-ico" src={BACKEND_ICONS[b.id]} alt="" draggable={false} />
            <span className="bl-name">{b.label}</span>
            <span className={`dot ${b.available ? 'on' : 'off'}`} />
          </button>
        ))}
        {backends.length === 0 ? <div className="empty-note">Loading…</div> : null}
      </div>

      <button className="new-session-btn" disabled={creating} onClick={() => void useApp.getState().newSession()}>
        <IconPlus size={14} /> {creating ? 'Starting…' : 'New session'}
      </button>

      <button className="cwd-row" title="Change working folder" onClick={() => void useApp.getState().pickCwd()}>
        <span className="cwd-ico">
          <IconFolderOpen size={14} />
        </span>
        <span className="cwd-text">{cwd || 'Choose folder…'}</span>
      </button>

      <div className="side-section">
        <span>Sessions</span>
        <button className="refresh-btn" title="Refresh" onClick={() => void useApp.getState().refreshSessions()}>
          <IconRotate size={14} />
        </button>
      </div>

      <div className="session-list">
        {sidebarLoading && sessions.length === 0 ? <div className="empty-note">Loading…</div> : null}
        {!sidebarLoading && sessions.length === 0 ? <div className="empty-note">No sessions yet</div> : null}
        {(['Today', 'Yesterday', 'Earlier'] as const).map((bucket) => {
          const items = visibleSessions.filter((s) => dayBucket(s.updatedAt) === bucket)
          if (items.length === 0) return null
          return (
            <div key={bucket} className="session-group">
              <div className="group-label">{bucket}</div>
              {items.map((s) => (
                <button
                  key={s.id}
                  className={`session-item ${s.id === activeId ? 'active' : ''}${order.includes(s.id) ? ' open' : ''}`}
                  title={s.cwd}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-agent-session', JSON.stringify(s))
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => void useApp.getState().openSession(s)}
                >
                  <span className="si-title">{s.title?.trim() || shortId(s.id)}</span>
                  <span className="si-time">{timeAgo(s.updatedAt)}</span>
                </button>
              ))}
            </div>
          )
        })}
        {sessions.length > 10 ? (
          <button className="show-all-btn" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all (${sessions.length - 10} more)`}
          </button>
        ) : null}
      </div>
    </aside>
  )
}
