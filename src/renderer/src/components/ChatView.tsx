import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useApp, type Item, type SessionState } from '../store'
import { Markdown } from './Markdown'
import { ToolCallCard } from './ToolCallCard'
import { PermissionPrompt } from './PermissionPrompt'
import { Composer } from './Composer'
import { QueuePanel } from './QueuePanel'
import { SubagentPanel } from './SubagentPanel'
import { SubagentView } from './SubagentView'
import { IconBrain, IconCheck, IconClose, IconCopy, IconFolderOpen, IconPlus, IconRotate } from './Icons'

const PANE_MIME = 'application/x-agent-pane'

function ThoughtBlock({
  text,
  streaming,
  durationMs
}: {
  text: string
  streaming: boolean
  durationMs?: number
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const label = streaming
    ? 'Thinking…'
    : durationMs
      ? `Thought for ${Math.max(1, Math.round(durationMs / 1000))}s`
      : 'Thought'
  return (
    <div className="thought">
      <button className="row-btn" onClick={() => setOpen((v) => !v)}>
        <span className="row-ico">
          <IconBrain size={14} />
        </span>
        <span className="row-label">{label}</span>
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open ? <div className="thought-text">{text}</div> : null}
    </div>
  )
}

function planCounts(entries: { status?: string }[]): { done: number; total: number; pct: number } {
  const total = entries.length
  const done = entries.filter((e) => e.status === 'completed').length
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 }
}

function PlanCard({ entries }: { entries: { content: string; status?: string }[] }): React.JSX.Element {
  const { done, total, pct } = planCounts(entries)
  return (
    <div className="plan-card">
      <div className="plan-head">
        <span className="plan-title">Todos</span>
        <span className="plan-count">
          {done}/{total} · {pct}%
        </span>
      </div>
      <div className="plan-bar">
        <div className="plan-bar-fill" style={{ width: `${pct}%` }} />
      </div>
      {entries.map((e, i) => {
        const st = e.status ?? 'pending'
        return (
          <div key={i} className={`plan-row st-${st}`}>
            <span className="plan-box">
              {st === 'completed' ? (
                <IconCheck size={13} />
              ) : st === 'in_progress' ? (
                <IconRotate size={12} className="spin" />
              ) : (
                <span className="plan-empty-box" />
              )}
            </span>
            <span className="plan-text">{e.content}</span>
            {st === 'in_progress' ? <span className="plan-tag">(in progress)</span> : null}
          </div>
        )
      })}
    </div>
  )
}

function StepsPanel({ session, onDismiss }: { session: SessionState; onDismiss: () => void }): React.JSX.Element {
  const entries = session.plan ?? []
  const [collapsed, setCollapsed] = useState(false)
  const { done, total, pct } = planCounts(entries)
  const active = entries.find((e) => e.status === 'in_progress')
  return (
    <div className="steps-panel">
      <div className="steps-head">
        <button
          className="steps-toggle"
          title={collapsed ? 'Show todos' : 'Hide todos'}
          onClick={() => setCollapsed((v) => !v)}
        >
          <span className="steps-chev">{collapsed ? '▸' : '▾'}</span>
          <span className="steps-title">Todos</span>
          <span className="steps-count">
            {done}/{total}
          </span>
        </button>
        {active ? (
          <span className="steps-current" title={active.content}>
            {active.content}
          </span>
        ) : (
          <span className="steps-current steps-current-idle">
            {total > 0 && done === total ? 'All steps done' : `${total} items`}
          </span>
        )}
        <span className="steps-pct">{pct}%</span>
        <button className="steps-dismiss" title="Clear todos" onClick={onDismiss}>
          <IconClose size={13} />
        </button>
      </div>
      <div className="steps-bar">
        <div className="steps-bar-fill" style={{ width: `${pct}%` }} />
      </div>
      {collapsed ? null : (
        <div className="steps-list">
          {entries.map((e, i) => {
            const st = e.status ?? 'pending'
            return (
              <div key={i} className={`steps-row st-${st}`}>
                <span className="steps-box">
                  {st === 'completed' ? (
                    <IconCheck size={13} />
                  ) : st === 'in_progress' ? (
                    <IconRotate size={12} className="spin" />
                  ) : (
                    <span className="steps-empty-box" />
                  )}
                </span>
                <span className="steps-text">{e.content}</span>
                {st === 'in_progress' ? <span className="steps-tag">(in progress)</span> : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const ItemView = memo(function ItemView({ item }: { item: Item }): React.JSX.Element {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg user">
          <div className="user-bubble">
            {item.images && item.images.length > 0 ? (
              <div className="user-images">
                {item.images.map((src, i) => (
                  <img key={i} src={src} alt="attachment" />
                ))}
              </div>
            ) : null}
            {item.text ? <span>{item.text}</span> : null}
          </div>
        </div>
      )
    case 'assistant':
      return (
        <div className="msg assistant">
          <Markdown text={item.text} />
        </div>
      )
    case 'thought':
      return <ThoughtBlock text={item.text} streaming={item.streaming} durationMs={item.durationMs} />
    case 'tool':
      return <ToolCallCard toolCall={item.toolCall} />
    case 'plan':
      return <PlanCard entries={item.entries} />
    case 'error':
      return (
        <div className="msg error">
          <span className="err-ico">⚠</span> {item.text}
        </div>
      )
    default:
      return <div />
  }
})

const TRANSCRIPT_PAGE = 60

function Welcome(): React.JSX.Element {
  const cwd = useApp((s) => s.cwd)
  const creating = useApp((s) => s.creating)
  return (
    <div className="welcome">
      <div className="welcome-logo">AGENT·DESK</div>
      <div className="welcome-title">What should we work on?</div>
      <div className="welcome-sub">Working in {cwd || 'your home folder'}</div>
      <div className="welcome-actions">
        <button className="welcome-btn" onClick={() => void useApp.getState().pickCwd()}>
          <IconFolderOpen size={14} /> {cwd ? 'Change folder' : 'Open folder'}
        </button>
        <button
          className="welcome-btn primary"
          disabled={creating}
          onClick={() => void useApp.getState().newSession()}
        >
          <IconPlus size={14} /> {creating ? 'Starting…' : 'New session'}
        </button>
      </div>
    </div>
  )
}

function SessionHeader({ session }: { session: SessionState }): React.JSX.Element {
  const { usage } = session
  return (
    <div
      className="chat-head"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(PANE_MIME, session.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="chat-title">{session.title?.trim() || 'New session'}</div>
      <div className="chat-meta">
        <span className="meta-cwd" title={session.cwd}>
          {session.cwd}
        </span>
        {usage?.used != null && usage?.size ? (
          <span className="meta-usage">
            {Math.round((usage.used / usage.size) * 100)}% ctx
            {usage.cost != null ? ` · $${usage.cost.toFixed(4)}` : ''}
          </span>
        ) : null}
      </div>
      <button
        className="pane-close"
        title="Copy last reply"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          void useApp.getState().copyLastReply(session.id)
        }}
      >
        <IconCopy size={14} />
      </button>
      <button
        className="pane-close"
        title="New session"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          void useApp.getState().newSession()
        }}
      >
        <IconPlus size={14} />
      </button>
      <button
        className="pane-close"
        title="Reload session (replay history)"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          void useApp.getState().reloadSession(session.id)
        }}
      >
        <IconRotate size={14} />
      </button>
      <button
        className="pane-close"
        title="Close chat"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation()
          useApp.getState().closePane(session.id)
        }}
      >
        <IconClose size={14} />
      </button>
    </div>
  )
}

export function ChatView({
  sessionId,
  style
}: {
  sessionId: string | null
  style?: React.CSSProperties
}): React.JSX.Element {
  const session = useApp((s) => (sessionId ? s.sessions[sessionId] : undefined))
  const focused = useApp((s) => (sessionId ? s.activeId === sessionId : false))
  const [dropSide, setDropSide] = useState<'left' | 'right' | null>(null)
  const [visibleCount, setVisibleCount] = useState(TRANSCRIPT_PAGE)
  const [subView, setSubView] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const wasLoadingRef = useRef(false)
  const anchorRef = useRef<number | null>(null)
  const sendPrompt = useApp((s) => s.sendPrompt)
  const cancel = useApp((s) => s.cancel)
  const setConfig = useApp((s) => s.setConfig)
  const setMode = useApp((s) => s.setMode)
  const answerPermission = useApp((s) => s.answerPermission)

  const total = session?.items.length ?? 0
  const start = Math.max(0, total - visibleCount)

  const loadEarlier = (): void => {
    const el = scrollRef.current
    if (!el || start <= 0) return
    anchorRef.current = el.scrollHeight
    setVisibleCount((c) => c + TRANSCRIPT_PAGE)
  }

  useEffect(() => {
    if (session?.loading) {
      stickRef.current = true
      setVisibleCount(TRANSCRIPT_PAGE)
    }
  }, [session?.loading, session?.id])

  useEffect(() => {
    setSubView(null)
  }, [session?.id])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (session && wasLoadingRef.current && !session.loading) {
      stickRef.current = true
      el.scrollTop = el.scrollHeight
      wasLoadingRef.current = false
    }
    if (anchorRef.current != null) {
      const delta = el.scrollHeight - anchorRef.current
      anchorRef.current = null
      el.scrollTop += delta
      return
    }
    if (stickRef.current) el.scrollTop = el.scrollHeight
    if (session) wasLoadingRef.current = !!session.loading
  }, [visibleCount, total, session?.loading, session?.id])

  if (!session) {
    return (
      <main className="chat">
        <Welcome />
      </main>
    )
  }

  const lastItem = session.items[session.items.length - 1]
  const showWorking = session.busy && (!lastItem || (lastItem.kind !== 'assistant' && lastItem.kind !== 'thought'))
  const subs = session.subagents ?? []
  const activeSub = subView ? subs.find((x) => x.id === subView) : undefined
  const renderItem = (it: Item): React.JSX.Element => <ItemView key={it.id} item={it} />

  return (
    <main
      className={`chat${focused ? ' focused' : ''}${dropSide ? ` drop-${dropSide}` : ''}`}
      data-session-id={session.id}
      style={style}
      onMouseDownCapture={() => {
        if (sessionId && useApp.getState().activeId !== sessionId) useApp.getState().activateSession(sessionId)
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(PANE_MIME)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const rect = e.currentTarget.getBoundingClientRect()
        setDropSide(e.clientX < rect.left + rect.width / 2 ? 'left' : 'right')
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropSide(null)
      }}
      onDrop={(e) => {
        const src = e.dataTransfer.getData(PANE_MIME)
        setDropSide(null)
        if (!src || src === session.id) return
        e.preventDefault()
        e.stopPropagation()
        const rect = e.currentTarget.getBoundingClientRect()
        useApp.getState().movePane(src, session.id, e.clientX >= rect.left + rect.width / 2)
      }}
    >
      <SessionHeader session={session} />
      <QueuePanel session={session} />
      {subs.length > 0 ? (
        <div className="subagent-tabs" role="tablist">
          <button
            className={`subagent-tab${activeSub ? '' : ' active'}`}
            role="tab"
            aria-selected={!activeSub}
            onClick={() => setSubView(null)}
            title="Back to the main chat"
          >
            Chat
          </button>
          {subs.map((sa) => {
            const st = sa.state || (sa.stopReason ? 'idle' : 'running')
            return (
              <button
                key={sa.id}
                className={`subagent-tab${subView === sa.id ? ' active' : ''}${st === 'running' ? ' running' : ''}`}
                role="tab"
                aria-selected={subView === sa.id}
                title={`${sa.role ? sa.role + ' · ' : ''}${sa.title || sa.description || sa.id}\n${st}${sa.stopReason ? ' · ' + sa.stopReason : ''}`}
                onClick={() => setSubView(sa.id)}
              >
                <span className={`sa-dot${st === 'running' ? ' on' : ''}`} />
                {sa.role ? <span className="st-role">{sa.role}</span> : null}
                <span className="st-title">{sa.title || sa.description || sa.id.slice(0, 8)}</span>
              </button>
            )
          })}
        </div>
      ) : null}
      {activeSub ? (
        <SubagentView sub={activeSub} renderItem={renderItem} />
      ) : (
        <>
          <SubagentPanel session={session} onOpen={(id) => setSubView(id)} />
          {session.plan && session.plan.length > 0 ? (
            <StepsPanel session={session} onDismiss={() => useApp.getState().clearPlan(session.id)} />
          ) : null}
          <div
            className="transcript"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
              if (el.scrollTop < 40 && start > 0) loadEarlier()
            }}
          >
            {session.loading && session.items.length === 0 ? <div className="working">Loading session…</div> : null}
            {start > 0 ? (
              <button className="transcript-earlier" onClick={loadEarlier}>
                ↑ Show earlier ({start} hidden)
              </button>
            ) : null}
            {session.items.slice(start).map(renderItem)}
            {showWorking ? <div className="working">Working…</div> : null}
          </div>
          <div className="bottom">
            {session.pendingPermissions.map((p) => (
              <PermissionPrompt
                key={p.requestId}
                perm={p}
                onAnswer={(oid) => void answerPermission(p.requestId, oid, session.id)}
              />
            ))}
            <Composer
              session={session}
              onSend={(t, imgs) => void sendPrompt(t, session.id, imgs)}
              onCancel={() => void cancel(session.id)}
              onConfig={(id, v) => void setConfig(id, v, session.id)}
              onMode={(id) => void setMode(id, session.id)}
              onNewSession={() => void useApp.getState().newSession()}
            />
          </div>
        </>
      )}
    </main>
  )
}
