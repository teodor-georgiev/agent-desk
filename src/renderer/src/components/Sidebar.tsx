import { useState } from 'react'
import { useApp } from '../store'
import type { BackendId, SessionSummary } from '../../../shared/types'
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

function projectOf(s: SessionSummary): { key: string; label: string } {
  const cwd = (s.cwd ?? '').trim()
  if (!cwd) return { key: '__none__', label: 'No project' }
  const norm = cwd.replace(/[\\/]+$/, '')
  const parts = norm.split(/[\\/]/)
  const label = parts[parts.length - 1] || norm
  return { key: norm.toLowerCase(), label }
}

function PinGlyph({ filled = false }: { filled?: boolean }): React.JSX.Element {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3h6l-1 6 4 4v1H6v-1l4-4-1-6z" />
      <path d="M12 14v7" />
    </svg>
  )
}

function PencilGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  )
}

function ArchiveGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
      <path d="M10 13h4" />
    </svg>
  )
}

function TrashGlyph(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
    </svg>
  )
}

export function Sidebar(): React.JSX.Element {
  const backends = useApp((s) => s.backends)
  const backend = useApp((s) => s.backend)
  const cwd = useApp((s) => s.cwd)
  const sessions = useApp((s) => s.sidebarSessions)
  const sidebarLoading = useApp((s) => s.sidebarLoading)
  const activeId = useApp((s) => s.activeId)
  const creating = useApp((s) => s.creating)
  const order = useApp((s) => s.order)
  const pinned = useApp((s) => s.pinned)
  const archived = useApp((s) => s.archived)
  const titleOverrides = useApp((s) => s.titleOverrides)
  const projectUploads = useApp((s) => s.projectUploads)

  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const titleOf = (s: SessionSummary): string => titleOverrides[s.id]?.trim() || s.title?.trim() || shortId(s.id)

  const startRename = (s: SessionSummary): void => {
    setEditingId(s.id)
    setDraft(titleOf(s))
  }

  const commitRename = (id: string): void => {
    useApp.getState().renameSession(id, draft)
    setEditingId(null)
  }

  const live = sessions.filter((s) => !archived.includes(s.id))
  const archivedList = sessions.filter((s) => archived.includes(s.id))

  const q = query.trim().toLowerCase()
  const matchesQuery = (s: SessionSummary): boolean =>
    !q || (titleOf(s) + ' ' + (s.cwd ?? '') + ' ' + s.id).toLowerCase().includes(q)

  const pinnedList = live.filter((s) => pinned.includes(s.id)).filter(matchesQuery)
  const unpinned = live.filter((s) => !pinned.includes(s.id)).filter(matchesQuery)
  const shownUnpinned = showAll || q ? unpinned : unpinned.slice(0, 10)

  // group unpinned by project (skipped while searching)
  const groups: Array<{ key: string; label: string; items: SessionSummary[] }> = []
  if (!q) {
    const map = new Map<string, { key: string; label: string; items: SessionSummary[] }>()
    for (const s of shownUnpinned) {
      const p = projectOf(s)
      if (!map.has(p.key)) map.set(p.key, { key: p.key, label: p.label, items: [] })
      map.get(p.key)!.items.push(s)
    }
    groups.push(...map.values())
  }

  const renderRow = (s: SessionSummary, archivedRow = false): React.JSX.Element => {
    const isEditing = editingId === s.id
    const isPinned = pinned.includes(s.id)
    return (
      <div
        key={s.id}
        className={`session-item ${s.id === activeId ? 'active' : ''}${order.includes(s.id) ? ' open' : ''}`}
        title={s.cwd}
        draggable={!isEditing}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-agent-session', JSON.stringify(s))
          e.dataTransfer.effectAllowed = 'copy'
        }}
      >
        {isEditing ? (
          <input
            className="si-rename"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (editingId === s.id) commitRename(s.id)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitRename(s.id)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setEditingId(null)
              }
            }}
          />
        ) : (
          <>
            {isPinned && !archivedRow ? (
              <span className="si-pin" title="Pinned">
                <PinGlyph filled />
              </span>
            ) : null}
            <button
              className="si-main"
              title={s.cwd}
              onClick={() => void useApp.getState().openSession(s)}
              onDoubleClick={() => startRename(s)}
            >
              <span className="si-title">{titleOf(s)}</span>
              <span className="si-time">{timeAgo(s.updatedAt)}</span>
            </button>
            <span className="si-actions">
              {archivedRow ? (
                <>
                  <button
                    className="si-act"
                    title="Unarchive"
                    onClick={(e) => {
                      e.stopPropagation()
                      useApp.getState().unarchiveSession(s.id)
                    }}
                  >
                    <ArchiveGlyph />
                  </button>
                  <button
                    className="si-act danger"
                    title="Delete"
                    onClick={(e) => {
                      e.stopPropagation()
                      void useApp.getState().deleteSession(s)
                    }}
                  >
                    <TrashGlyph />
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="si-act"
                    title={isPinned ? 'Unpin' : 'Pin to top'}
                    onClick={(e) => {
                      e.stopPropagation()
                      useApp.getState().togglePin(s.id)
                    }}
                  >
                    <PinGlyph filled={isPinned} />
                  </button>
                  <button
                    className="si-act"
                    title="Rename"
                    onClick={(e) => {
                      e.stopPropagation()
                      startRename(s)
                    }}
                  >
                    <PencilGlyph />
                  </button>
                  <button
                    className="si-act"
                    title="Archive"
                    onClick={(e) => {
                      e.stopPropagation()
                      useApp.getState().archiveSession(s.id)
                    }}
                  >
                    <ArchiveGlyph />
                  </button>
                  <button
                    className="si-act danger"
                    title="Delete"
                    onClick={(e) => {
                      e.stopPropagation()
                      void useApp.getState().deleteSession(s)
                    }}
                  >
                    <TrashGlyph />
                  </button>
                </>
              )}
            </span>
          </>
        )}
      </div>
    )
  }

  return (
    <aside className="sidebar">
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

      <button
        className="cwd-row project-row"
        title="Project: shared folder, GitHub repo, uploads (papers/images/data) and cross-session memory"
        onClick={() => useApp.getState().setProjectOpen(true)}
      >
        <span className="cwd-ico">📦</span>
        <span className="cwd-text">{cwd ? cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Project' : 'Project (home)'}</span>
        {projectUploads.length > 0 ? <span className="project-badge">{projectUploads.length} files</span> : null}
      </button>

      <div className="side-section">
        <span>Sessions</span>
        <button className="refresh-btn" title="Refresh" onClick={() => void useApp.getState().refreshSessions()}>
          <IconRotate size={14} />
        </button>
      </div>

      <div className="side-search-wrap">
        <input
          className="side-search"
          placeholder="Search sessions…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
          }}
        />
      </div>

      <div className="session-list">
        {sidebarLoading && sessions.length === 0 ? <div className="empty-note">Loading…</div> : null}
        {!sidebarLoading && live.length === 0 && archivedList.length === 0 ? (
          <div className="empty-note">No sessions yet</div>
        ) : null}
        {q && live.length > 0 && pinnedList.length === 0 && unpinned.length === 0 ? (
          <div className="empty-note">No sessions match your search.</div>
        ) : null}

        {pinnedList.length > 0 ? (
          <div className="session-group">
            <div className="group-label">Pinned</div>
            {pinnedList.map((s) => renderRow(s))}
          </div>
        ) : null}

        {q ? (
          unpinned.length > 0 ? <div className="session-group">{unpinned.map((s) => renderRow(s))}</div> : null
        ) : (
          groups.map((g) => (
            <div key={g.key} className="session-group">
              <div className="group-label">{g.label}</div>
              {g.items.map((s) => renderRow(s))}
            </div>
          ))
        )}

        {unpinned.length > 10 ? (
          <button className="show-all-btn" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all (${unpinned.length - 10} more)`}
          </button>
        ) : null}

        {archivedList.length > 0 ? (
          <div className="archived-block">
            <button className="archived-toggle" onClick={() => setShowArchived((v) => !v)}>
              <ArchiveGlyph /> Archived ({archivedList.length}) {showArchived ? '▾' : '▸'}
            </button>
            {showArchived ? <div className="archived-list">{archivedList.map((s) => renderRow(s, true))}</div> : null}
          </div>
        ) : null}
      </div>
    </aside>
  )
}
