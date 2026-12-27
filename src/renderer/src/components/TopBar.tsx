import iconUrl from '../assets/icon.png'
import { effectiveGridCols, useApp } from '../store'
import { IconLogin, IconRotate, IconSearch, IconUpdate } from './Icons'

function SunGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
    </svg>
  )
}

function MoonGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
    </svg>
  )
}

function FullscreenGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  )
}

function ExitFullscreenGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
  )
}

function SidebarGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  )
}

function GridGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
    </svg>
  )
}

function TerminalGlyph(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9.5l3 2.5-3 2.5M12.5 15H17" />
    </svg>
  )
}

export function TopBar(): React.JSX.Element {
  const backends = useApp((s) => s.backends)
  const backend = useApp((s) => s.backend)
  const session = useApp((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const theme = useApp((s) => s.theme)
  const fullscreen = useApp((s) => s.fullscreen)
  const sidebarCollapsed = useApp((s) => s.sidebarCollapsed)
  const terminalOpen = useApp((s) => s.terminalOpen)
  const gridCols = useApp((s) => s.gridCols)
  const updating = useApp((s) => s.updating)
  const isQa = useApp((s) => s.isQa)
  const openCount = useApp((s) => s.order.length)
  const busyCount = useApp((s) => Object.values(s.sessions).filter((x) => x.busy).length)
  const effCols = effectiveGridCols(openCount, gridCols)
  const effRows = Math.max(1, Math.ceil(openCount / effCols))
  const gridOpts = [0, 1, 2, 3, 4]
  const nextGridCols = gridOpts[(gridOpts.indexOf(gridCols) + 1) % gridOpts.length]

  const agent = backends.find((b) => b.id === (session?.backend ?? backend))
  const title = session?.title?.trim() || (session ? 'New session' : '')

  return (
    <header className="topbar">
      <button
        className="top-btn"
        title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
        onClick={() => useApp.getState().toggleSidebar()}
      >
        <SidebarGlyph />
      </button>
      <img className="topbar-logo" src={iconUrl} alt="" draggable={false} />
      <span className="topbar-name">agent-desk</span>
      {isQa ? (
        <span className="topbar-qa" title="QA test instance — isolated from the live app">
          QA
        </span>
      ) : null}
      {agent || session ? <span className="topbar-sep" /> : null}
      <div className="topbar-crumb">
        {agent ? <span className="crumb-agent">{agent.label}</span> : null}
        {session ? (
          <>
            <span className="crumb-dot">·</span>
            <span className="crumb-title">{title}</span>
            {session.cwd ? (
              <span className="crumb-cwd" title={session.cwd}>
                {session.cwd}
              </span>
            ) : null}
          </>
        ) : null}
      </div>
      {busyCount > 0 ? (
        <span className="topbar-busy" title={`${busyCount} session${busyCount > 1 ? 's' : ''} working`}>
          <IconRotate size={12} className="spin" />
          {busyCount > 1 ? busyCount : 'Working'}
        </span>
      ) : null}
      <div className="topbar-actions">
        <button
          className="top-btn top-btn-wide"
          title="Rebuild the app from source and apply updates now"
          disabled={updating}
          onClick={() => void useApp.getState().updateApp()}
        >
          <IconUpdate size={14} className={updating ? 'spin' : undefined} />
          <span className="top-btn-label">{updating ? 'Updating…' : 'Update'}</span>
        </button>
        <button
          className="top-btn top-btn-wide"
          title={`Sign in to ${agent?.label ?? backend}`}
          onClick={() => useApp.getState().openLogin()}
        >
          <IconLogin size={14} />
          <span className="top-btn-label">Login</span>
        </button>
        <button
          className="top-btn top-btn-wide"
          title={`Grid layout: ${effCols}×${effRows}${gridCols === 0 ? ' (auto)' : ''} — click to change columns`}
          onClick={() => useApp.getState().setGridCols(nextGridCols)}
        >
          <GridGlyph />
          <span className="top-btn-label">{effCols}×{effRows}</span>
        </button>
        <button
          className="top-btn"
          title="Command palette (Ctrl+K)"
          onClick={() => useApp.getState().setPaletteOpen(true)}
        >
          <IconSearch size={14} />
        </button>
        <button
          className={`top-btn ${terminalOpen ? 'active' : ''}`}
          title={terminalOpen ? 'Hide terminal (Ctrl+`)' : 'Show terminal (Ctrl+`)'}
          onClick={() => useApp.getState().toggleTerminal()}
        >
          <TerminalGlyph />
        </button>
        <button
          className="top-btn"
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => useApp.getState().setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <SunGlyph /> : <MoonGlyph />}
        </button>
        <button
          className="top-btn"
          title={fullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'}
          onClick={() => void useApp.getState().toggleFullscreen()}
        >
          {fullscreen ? <ExitFullscreenGlyph /> : <FullscreenGlyph />}
        </button>
      </div>
    </header>
  )
}
