import { useEffect, useState } from 'react'
import { useApp } from '../store'

function fmtSize(n: number): string {
  if (!n) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function ProjectPanel(): React.JSX.Element | null {
  const open = useApp((s) => s.projectOpen)
  const cwd = useApp((s) => s.cwd)
  const homeDir = useApp((s) => s.homeDir)
  const repo = useApp((s) => s.projectRepo)
  const memory = useApp((s) => s.projectMemory)
  const uploads = useApp((s) => s.projectUploads)
  const [draftRepo, setDraftRepo] = useState(repo)
  const [draftMemory, setDraftMemory] = useState(memory)
  const [cloning, setCloning] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setDraftRepo(repo)
  }, [repo])

  useEffect(() => {
    setDraftMemory(memory)
  }, [memory])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') useApp.getState().setProjectOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const dir = cwd || homeDir || 'home folder'

  return (
    <div className="project-overlay" onMouseDown={() => useApp.getState().setProjectOpen(false)}>
      <div className="project-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="project-modal-head">
          <span className="pm-title">📦 Project</span>
          <button className="pm-close" onClick={() => useApp.getState().setProjectOpen(false)} title="Close">
            ✕
          </button>
        </div>

        <div className="pm-section">
          <div className="pm-label">Folder — chats in this folder share one project</div>
          <div className="pm-row">
            <code className="pm-path" title={dir}>
              {dir}
            </code>
            <button className="pm-btn" onClick={() => void useApp.getState().pickCwd()}>
              Change folder
            </button>
          </div>
        </div>

        <div className="pm-section">
          <div className="pm-label">GitHub repository (optional)</div>
          <div className="pm-row">
            <input
              className="pm-input"
              placeholder="https://github.com/owner/repo"
              value={draftRepo}
              onChange={(e) => setDraftRepo(e.target.value)}
              onBlur={() => {
                if (draftRepo.trim() !== repo) useApp.getState().setProjectRepo(draftRepo)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') useApp.getState().setProjectRepo(draftRepo)
              }}
            />
            <button
              className="pm-btn"
              disabled={cloning || !draftRepo.trim()}
              title="Save the repo URL and git clone it into the project folder (reuses an existing clone)"
              onClick={() => {
                setCloning(true)
                useApp.getState().setProjectRepo(draftRepo)
                void useApp
                  .getState()
                  .cloneProjectRepo()
                  .finally(() => setCloning(false))
              }}
            >
              {cloning ? 'Cloning…' : 'Save & clone'}
            </button>
          </div>
          <div className="pm-hint">Added to every prompt as project context — agents can clone/pull the repo themselves too.</div>
        </div>

        <div className="pm-section">
          <div className="pm-label">Project uploads — papers, images, data ({uploads.length})</div>
          <div className="pm-uploads">
            {uploads.length === 0 ? (
              <div className="pm-hint">
                No files yet. Files are stored in {dir}/.agent-desk/uploads/ so every agent can read them by path.
              </div>
            ) : null}
            {uploads.map((u) => (
              <button
                key={u.path}
                className="pm-upload"
                title={u.path}
                onClick={() => void window.agentApi.projectReveal(u.path)}
              >
                <span className="pm-upload-name">{u.name}</span>
                <span className="pm-upload-size">{fmtSize(u.size)}</span>
              </button>
            ))}
          </div>
          <div className="pm-row">
            <button className="pm-btn" onClick={() => void useApp.getState().addProjectUploads()}>
              ＋ Add files…
            </button>
          </div>
        </div>

        <div className="pm-section">
          <div className="pm-label">Shared memory across sessions — .agent-desk/MEMORY.md</div>
          <textarea
            className="pm-memory"
            rows={8}
            value={draftMemory}
            placeholder="Notes are appended after each completed turn. Edit freely — every new prompt tells the agent to read this file first so it continues previous progress."
            onChange={(e) => setDraftMemory(e.target.value)}
          />
          <div className="pm-row">
            <button
              className="pm-btn primary"
              onClick={() => {
                void useApp
                  .getState()
                  .saveProjectMemory(draftMemory)
                  .then(() => {
                    setSaved(true)
                    setTimeout(() => setSaved(false), 1500)
                  })
              }}
            >
              {saved ? 'Saved ✓' : 'Save memory'}
            </button>
            <span className="pm-hint">Updated automatically after each completed turn.</span>
          </div>
        </div>
      </div>
    </div>
  )
}
