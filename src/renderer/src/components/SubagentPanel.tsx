import { useState } from 'react'
import { useApp, type SessionState, type SubagentState } from '../store'

function stateLabel(s: SubagentState): string {
  if (s.state) return s.state
  return s.stopReason ? 'idle' : 'running'
}

export function SubagentPanel({ session }: { session: SessionState }): React.JSX.Element | null {
  const [openId, setOpenId] = useState<string | null>(null)
  const subs = session.subagents ?? []
  if (subs.length === 0) return null
  const running = subs.filter((s) => stateLabel(s) === 'running').length
  return (
    <div className="subagent-panel">
      <div className="subagent-head">
        <span className="sa-title">Subagents</span>
        <span className="sa-count">{running > 0 ? `${running} running · ` : ''}{subs.length} total</span>
      </div>
      <div className="subagent-list">
        {subs.map((s) => {
          const st = stateLabel(s)
          const expanded = openId === s.id
          return (
            <div
              key={s.id}
              className={`subagent-row st-${st}${expanded ? ' open' : ''}`}
              title="Click to show prompt and activity"
              onClick={() => setOpenId(expanded ? null : s.id)}
            >
              <div className="subagent-line">
                <span className={`sa-dot${st === 'running' ? ' on' : ''}`} />
                {s.role ? <span className="sa-role">{s.role}</span> : null}
                <span className="sa-name">{s.title || s.description || s.id.slice(0, 8)}</span>
                <span className="sa-state">
                  {st}
                  {s.stopReason && st !== 'running' ? ` · ${s.stopReason}` : ''}
                </span>
                <span className="chev">{expanded ? '▾' : '▸'}</span>
              </div>
              {expanded ? (
                <div className="subagent-detail" onClick={(e) => e.stopPropagation()}>
                  {s.description && s.description !== s.title ? <div className="sa-desc">{s.description}</div> : null}
                  {s.prompt ? (
                    <div className="sa-block">
                      <div className="sa-label">Prompt</div>
                      <pre className="sa-pre">{s.prompt}</pre>
                    </div>
                  ) : null}
                  {s.text ? (
                    <div className="sa-block">
                      <div className="sa-label">Activity</div>
                      <pre className="sa-pre">{s.text}</pre>
                    </div>
                  ) : null}
                  {!s.prompt && !s.text && !s.description ? <div className="sa-desc">No prompt captured.</div> : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
