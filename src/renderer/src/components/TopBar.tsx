import iconUrl from '../assets/icon.png'
import { useApp } from '../store'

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

export function TopBar(): React.JSX.Element {
  const backends = useApp((s) => s.backends)
  const backend = useApp((s) => s.backend)
  const session = useApp((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const theme = useApp((s) => s.theme)
  const fullscreen = useApp((s) => s.fullscreen)

  const agent = backends.find((b) => b.id === (session?.backend ?? backend))
  const title = session?.title?.trim() || (session ? 'New session' : '')

  return (
    <header className="topbar">
      <img className="topbar-logo" src={iconUrl} alt="" draggable={false} />
      <span className="topbar-name">agent-desk</span>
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
      <div className="topbar-actions">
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
