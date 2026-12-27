import { useState } from 'react'
import type { SessionState, SubagentState } from '../store'

function stateLabel(s: SubagentState): string {
  if (s.state) return s.state
  return s.stopReason ? 'idle' : 'running'
}

function usageLabel(s: SubagentState): string {
  const u = s.usage
  if (!u) return ''
  const parts: string[] = []
  if (u.used != null && u.size) parts.push(`${Math.round((u.used / u.size) * 100)}% ctx`)
  else if (u.used != null) parts.push(`${u.used} tok`)
  if (u.cost != null) parts.push(`$${u.cost.toFixed(4)}`)
  return parts.join(' · ')
}

export function SubagentPanel({
  session,
  onOpen
}: {
  session: SessionState
  onOpen?: (id: string) => void
}): React.JSX.Element | null {
  const [openId, setOpenId] = useState<string | null>(null)
  const subs = session.subagents ?? []
  if (subs.length === 0) return null
  const running = subs.filter((s) => stateLabel(s) === 'running').length
  return (
    <div className="subagent-panel">
      <div className="subagent-head">
        <span className="sa-title">Subagents</span>
        <span className="sa-count">
          {running > 0 ? `${running} running · ` : ''}
          {subs.length} total
        </span>
      </div>
      <div className="subagent-list">
        {subs.map((s) => {
          const st = stateLabel(s)
          const expanded = openId === s.id
          const inline = !onOpen
          return (
            <div
              key={s.id}
              className={`subagent-row st-${st}${expanded ? ' open' : ''}`}
              title={onOpen ? 'Click to open this agent’s tab — prompt, transcript, tokens' : 'Click to show prompt and activity'}
              onClick={() => {
                if (onOpen) onOpen(s.id)
                else setOpenId(expanded ? null : s.id)
              }}
            >
              <div className="subagent-line">
                <span className={`sa-dot${st === 'running' ? ' on' : ''}`} />
                {s.role ? <span className="sa-role">{s.role}</span> : null}
                <span className="sa-name">{s.title || s.description || s.id.slice(0, 8)}</span>
                {usageLabel(s) ? <span className="sa-usage">{usageLabel(s)}</span> : null}
                <span className="sa-state">
                  {st}
                  {s.stopReason && st !== 'running' ? ` · ${s.stopReason}` : ''}
                </span>
                <span className="chev">{inline ? (expanded ? '▾' : '▸') : '↗'}</span>
              </div>
              {inline && expanded ? (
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
