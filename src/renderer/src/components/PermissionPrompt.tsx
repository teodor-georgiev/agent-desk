import type { PendingPermission } from '../store'

export function PermissionPrompt({
  perm,
  onAnswer
}: {
  perm: PendingPermission
  onAnswer: (optionId: string | null) => void
}): React.JSX.Element {
  const title = perm.toolCall?.title ?? 'Permission required'
  const hasReject = perm.options.some((o) => (o.kind ?? '').startsWith('reject'))
  const sorted = [...perm.options].sort((a, b) => {
    const rank = (k?: string): number => (k === 'allow_once' ? 0 : k === 'allow_always' ? 1 : k === 'reject_once' ? 2 : 3)
    return rank(a.kind) - rank(b.kind)
  })
  return (
    <div className="permission">
      <div className="perm-title">Permission needed</div>
      <div className="perm-tool">{title}</div>
      <div className="perm-actions">
        {sorted.map((o) => (
          <button
            key={o.optionId}
            className={`perm-btn ${(o.kind ?? '').startsWith('allow') ? 'allow' : 'reject'}`}
            onClick={() => onAnswer(o.optionId)}
          >
            {o.name}
          </button>
        ))}
        {!hasReject ? (
          <button className="perm-btn reject" onClick={() => onAnswer(null)}>
            Deny
          </button>
        ) : null}
      </div>
    </div>
  )
}
