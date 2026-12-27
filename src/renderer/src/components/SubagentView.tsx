import type { Item, SubagentState } from '../store'
import { GroupedTranscript } from './ProgressTimeline'

function fmtTokens(n: number | undefined): string {
  if (n == null) return ''
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n)
}

export function SubagentView({
  sub,
  renderOther,
  baseDir
}: {
  sub: SubagentState
  renderOther: (item: Item) => React.JSX.Element
  baseDir?: string
}): React.JSX.Element {
  const st = sub.state || (sub.stopReason ? 'idle' : 'running')
  const u = sub.usage
  const items = sub.items ?? []
  const last = items[items.length - 1]
  const tailActive =
    !!last &&
    ((last.kind === 'thought' && last.streaming) ||
      (last.kind === 'tool' &&
        (last.toolCall.status === 'in_progress' || last.toolCall.status === 'pending')))
  const hasUsage = !!u && (u.used != null || u.size != null || u.cost != null)
  return (
    <div className="subagent-view">
      <div className="sv-head">
        <span className={`sa-dot${st === 'running' ? ' on' : ''}`} />
        {sub.role ? <span className="sa-role">{sub.role}</span> : null}
        <span className="sv-title" title={sub.id}>
          {sub.title || sub.description || sub.id.slice(0, 8)}
        </span>
        <span className="sa-state">
          {st}
          {sub.stopReason && st !== 'running' ? ` · ${sub.stopReason}` : ''}
        </span>
        {hasUsage ? (
          <span
            className="sv-usage"
            title={[
              u!.used != null ? `used: ${u!.used.toLocaleString()} tokens` : '',
              u!.size != null ? `context window: ${u!.size.toLocaleString()} tokens` : '',
              u!.used != null && u!.size ? `${Math.round((u!.used / u!.size) * 100)}% of context used` : '',
              u!.cost != null ? `cost: $${u!.cost.toFixed(4)}` : ''
            ]
              .filter(Boolean)
              .join('\n')}
          >
            {u!.used != null && u!.size ? `${Math.round((u!.used / u!.size) * 100)}% ctx · ` : ''}
            {u!.used != null ? `${fmtTokens(u!.used)}${u!.size != null ? '/' + fmtTokens(u!.size) : ''} tok` : ''}
            {u!.cost != null ? ` · $${u!.cost.toFixed(4)}` : ''}
          </span>
        ) : (
          <span className="sv-usage muted" title="This backend does not report token usage for subagents">
            no token data
          </span>
        )}
      </div>
      {sub.turns != null || sub.toolUses != null || sub.durationMs != null ? (
        <div className="sv-metrics">
          {[
            sub.turns != null ? `${sub.turns} turn${sub.turns === 1 ? '' : 's'}` : '',
            sub.toolUses != null ? `${sub.toolUses} tool call${sub.toolUses === 1 ? '' : 's'}` : '',
            sub.durationMs != null ? `${(sub.durationMs / 1000).toFixed(sub.durationMs >= 10000 ? 0 : 2)}s` : ''
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      ) : null}
      {sub.description && sub.description !== sub.title ? <div className="sv-desc">{sub.description}</div> : null}
      {sub.cwd ? (
        <div className="sv-cwd" title={sub.cwd}>
          {sub.cwd}
        </div>
      ) : null}
      {sub.prompt ? (
        <div className="sv-prompt">
          <div className="sa-label">Prompt</div>
          <pre className="sa-pre">{sub.prompt}</pre>
        </div>
      ) : null}
      <div className="sv-transcript">
        <div className="sa-label">Transcript</div>
        {items.length === 0 ? (
          <div className="working">
            {st === 'running' ? 'Waiting for this agent’s output…' : 'No transcript captured for this agent.'}
          </div>
        ) : (
          <GroupedTranscript
            items={items}
            baseDir={baseDir}
            working={st === 'running' && !tailActive}
            renderOther={renderOther}
          />
        )}
      </div>
    </div>
  )
}
