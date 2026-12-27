import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useApp, type SessionState } from '../store'
import type { AttachmentImage } from '../../../shared/types'
import {
  BrandIcon,
  IconArrowUp,
  IconClose,
  IconEffort,
  IconPaperclip,
  IconPlus,
  IconStop,
  ModeIcon
} from './Icons'

const INPUT_MAX_H = 220

const MODE_LABELS: Record<string, string> = {
  default: 'Standard',
  'auto-accept': 'Accept edits',
  acceptEdits: 'Accept edits',
  plan: 'Plan',
  'dont-ask': "Don't ask",
  dontAsk: "Don't ask",
  auto: 'Auto',
  bypass: 'Full access',
  bypassPermissions: 'Full access',
  'agent-full-access': 'Full access'
}

function modeLabel(id: string | undefined, name?: string): string {
  if (!id) return 'Standard'
  return MODE_LABELS[id] ?? name ?? id
}

function effortLabel(value: string): string {
  if (value === 'off') return 'Default'
  if (value === 'xhigh') return 'xHigh'
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function StarGlyph({ filled = false }: { filled?: boolean }): React.JSX.Element {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3.5l2.6 5.27 5.82.85-4.21 4.1.99 5.79L12 16.78l-5.2 2.73.99-5.79-4.21-4.1 5.82-.85L12 3.5z" />
    </svg>
  )
}

export function Composer({
  session,
  onSend,
  onCancel,
  onConfig,
  onMode,
  onNewSession
}: {
  session: SessionState
  onSend: (text: string, images?: AttachmentImage[]) => void
  onCancel: () => void
  onConfig: (configId: string, value: string) => void
  onMode: (modeId: string) => void
  onNewSession?: () => void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<AttachmentImage[]>([])
  const [menu, setMenu] = useState<'model' | 'effort' | 'mode' | null>(null)
  const [filter, setFilter] = useState('')
  const busyEnter = useApp((s) => s.busyEnter)
  const setBusyEnter = useApp((s) => s.setBusyEnter)
  const defaultModes = useApp((s) => s.defaultModes)
  const setDefaultMode = useApp((s) => s.setDefaultMode)
  const delegateEnabled = !!session.delegateEnabled
  const delegateMaxAgents = session.delegateMaxAgents
  const delegateSmart = session.delegateSmart !== false
  const lastDelegateCount = session.lastDelegateCount
  const setDelegateEnabled = useApp((s) => s.setDelegateEnabled)
  const setDelegateMaxAgents = useApp((s) => s.setDelegateMaxAgents)
  const setDelegateSmart = useApp((s) => s.setDelegateSmart)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const attach = async (): Promise<void> => {
    if (session.busy) return
    try {
      const imgs = await window.agentApi.pickImages()
      if (imgs.length) setAttachments((a) => [...a, ...imgs].slice(0, 8))
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setMenu(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  useLayoutEffect(() => {
    const el = areaRef.current
    if (!el) return
    const adjust = (): void => {
      el.style.height = 'auto'
      const h = Math.min(el.scrollHeight, INPUT_MAX_H)
      el.style.height = `${h}px`
      el.style.overflowY = el.scrollHeight > INPUT_MAX_H ? 'auto' : 'hidden'
    }
    adjust()
    window.addEventListener('resize', adjust)
    return () => window.removeEventListener('resize', adjust)
  }, [text])

  const modelOpt = session.configOptions.find((o) => o.id === 'model' || o.category === 'model')
  const effortOpt = session.configOptions.find((o) => o.id === 'effort' || o.category === 'thought_level')
  const currentModel = modelOpt?.options?.find((o) => o.value === modelOpt.currentValue)
  const modelLabel = currentModel?.name ?? String(modelOpt?.currentValue ?? 'Model')

  const modes = session.modes?.available ?? []
  const currentMode = session.modes?.current
  const activeMode = modes.find((m) => m.id === currentMode)
  const defaultModeId = defaultModes[session.backend]
  const defaultMode = modes.find((m) => m.id === defaultModeId)
  const builtinDefault = modes.find((m) => m.id === 'bypass')
  const defaultSummary = defaultMode
    ? `New sessions: ${modeLabel(defaultMode.id, defaultMode.name)}`
    : builtinDefault
      ? `New sessions: ${modeLabel(builtinDefault.id, builtinDefault.name)} (built-in)`
      : 'New sessions: agent default'

  const send = (): void => {
    const t = text.trim()
    if (session.busy) {
      if (!t) return
      onSend(t)
      setText('')
      setMenu(null)
      return
    }
    if (!t && attachments.length === 0) return
    onSend(t, attachments.length ? attachments : undefined)
    setText('')
    setAttachments([])
    setMenu(null)
  }

  const filteredModels = (modelOpt?.options ?? []).filter((o) =>
    filter ? (o.name + ' ' + o.value).toLowerCase().includes(filter.toLowerCase()) : true
  )

  return (
    <div className="composer" ref={rootRef}>
      {menu === 'model' && modelOpt?.options ? (
        <div className="menu model-menu">
          <input
            className="menu-filter"
            placeholder="Search models…"
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="menu-list">
            {filteredModels.map((o) => (
              <button
                key={o.value}
                className={`menu-item ${o.value === modelOpt.currentValue ? 'selected' : ''}`}
                onClick={() => {
                  setMenu(null)
                  setFilter('')
                  if (o.value !== modelOpt.currentValue) onConfig(modelOpt.id, o.value)
                }}
              >
                <span className="mi-lead">
                  <BrandIcon value={o.value} label={o.name} size={16} />
                </span>
                <span className="mi-text">
                  <span className="mi-name">{o.name}</span>
                  {o.description ? <span className="mi-desc">{o.description}</span> : null}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {menu === 'effort' && effortOpt?.options ? (
        <div className="menu small-menu effort-menu">
          <div className="menu-title">Reasoning effort</div>
          {effortOpt.options.map((o) => (
            <button
              key={o.value}
              className={`menu-item ${o.value === effortOpt.currentValue ? 'selected' : ''}`}
              onClick={() => {
                setMenu(null)
                if (o.value !== effortOpt.currentValue) onConfig(effortOpt.id, o.value)
              }}
            >
              <span className="mi-lead">
                <IconEffort size={16} />
              </span>
              <span className="mi-text">
                <span className="mi-name">{effortLabel(o.value)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {menu === 'mode' ? (
        <div className="menu small-menu">
          <div className="menu-title">Permissions</div>
          {modes.length === 0 ? <div className="menu-empty">This agent exposes no modes.</div> : null}
          {modes.map((m) => {
            const isDefault = m.id === defaultModeId
            const label = modeLabel(m.id, m.name)
            return (
              <div key={m.id} className={`menu-item mode-row ${m.id === currentMode ? 'selected' : ''}`}>
                <button
                  className="mode-row-main"
                  onClick={() => {
                    setMenu(null)
                    if (m.id !== currentMode) onMode(m.id)
                  }}
                >
                  <span className="mi-lead">
                    <ModeIcon mode={m.id} size={16} />
                  </span>
                  <span className="mi-text">
                    <span className="mi-name">{label}</span>
                    {m.description ? <span className="mi-desc">{m.description}</span> : null}
                  </span>
                </button>
                <button
                  className={`mode-star${isDefault ? ' active' : ''}`}
                  title={
                    isDefault
                      ? `Default for new sessions — click to clear`
                      : `Use ${label} as default for new sessions`
                  }
                  onClick={(e) => {
                    e.stopPropagation()
                    setDefaultMode(session.backend, isDefault ? null : m.id)
                  }}
                >
                  <StarGlyph filled={isDefault} />
                </button>
              </div>
            )
          })}
          {modes.length > 0 ? (
            <div className="menu-foot">
              <StarGlyph filled={!!defaultMode} />
              <span>{defaultSummary} — tap ★ to change</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {attachments.length > 0 ? (
        <div className="attach-row">
          {attachments.map((a, i) => (
            <div className="attach-chip" key={i} title={a.name}>
              <img src={`data:${a.mimeType};base64,${a.data}`} alt={a.name} />
              <button
                className="attach-remove"
                title="Remove"
                onClick={() => setAttachments((arr) => arr.filter((_, j) => j !== i))}
              >
                <IconClose size={10} />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <textarea
        ref={areaRef}
        className="composer-input"
        placeholder={
          session.busy
            ? busyEnter === 'steer'
              ? 'Steer the running turn… (Enter)'
              : 'Queue a follow-up… (Enter)'
            : 'Build anything'
        }
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
      />
      <div className="composer-bar">
        <div className="composer-left">
          {onNewSession ? (
            <button className="pill icon-pill" onClick={onNewSession} title="New session">
              <IconPlus size={16} />
            </button>
          ) : null}
          <button
            className="pill icon-pill"
            disabled={session.busy}
            onClick={() => void attach()}
            title={session.busy ? 'Attach images after this turn finishes' : 'Attach images'}
          >
            <IconPaperclip size={15} />
          </button>
          <button className="pill" onClick={() => setMenu(menu === 'mode' ? null : 'mode')} title="Permissions">
            <ModeIcon mode={activeMode?.id ?? currentMode} size={14} />
            {modeLabel(activeMode?.id ?? currentMode, activeMode?.name)}
          </button>
          <button
            className={`pill${delegateEnabled ? ' pill-active' : ''}`}
            title={
              delegateEnabled
                ? `Delegation mode ON for this chat: prompts are delegated to subagents (${delegateSmart ? `smart — chosen from task complexity, up to ${delegateMaxAgents}` : `fixed — up to ${delegateMaxAgents}`}). Click to turn off.`
                : 'Delegation mode for this chat: the agent splits tasks across subagents. Smart mode sizes the team to the task (max with the slider).'
            }
            onClick={() => setDelegateEnabled(session.id, !delegateEnabled)}
          >
            ⚡ Delegate
          </button>
          {delegateEnabled ? (
            <>
              <button
                className="pill pill-active"
                title={
                  delegateSmart
                    ? `Smart delegation ON: the number of subagents (up to ${delegateMaxAgents}) is chosen from each prompt's complexity — simple prompts aren't delegated at all. Click for a fixed team size.`
                    : `Fixed delegation: every prompt uses up to ${delegateMaxAgents} subagents. Click for smart sizing.`
                }
                onClick={() => setDelegateSmart(session.id, !delegateSmart)}
              >
                {delegateSmart ? 'Auto' : 'Fixed'}
              </button>
              <label
                className="delegate-range"
                title={
                  delegateSmart
                    ? `Max subagents (cap for smart mode): ${delegateMaxAgents}`
                    : `Max concurrent subagents: ${delegateMaxAgents}`
                }
              >
                <input
                  type="range"
                  min={1}
                  max={20}
                  step={1}
                  value={delegateMaxAgents}
                  onChange={(e) => setDelegateMaxAgents(session.id, Number(e.target.value))}
                  onMouseDown={(e) => e.stopPropagation()}
                />
                <span className="delegate-num">{delegateMaxAgents}</span>
              </label>
              {delegateSmart && lastDelegateCount != null ? (
                <span
                  className="delegate-decision"
                  title={
                    lastDelegateCount === 0
                      ? 'Last prompt was simple — no delegation was added (agent answered directly).'
                      : `Last prompt was delegated to ${lastDelegateCount} subagent${lastDelegateCount === 1 ? '' : 's'}.`
                  }
                >
                  → {lastDelegateCount === 0 ? 'direct' : lastDelegateCount}
                </span>
              ) : null}
            </>
          ) : null}
          {session.busy ? (
            <button
              className="pill"
              title={
                busyEnter === 'steer'
                  ? 'Enter steers: cancels the current turn and sends this message immediately. Click to switch to queue.'
                  : 'Enter queues: sends after the current turn finishes. Click to switch to steer.'
              }
              onClick={() => setBusyEnter(busyEnter === 'steer' ? 'queue' : 'steer')}
            >
              {busyEnter === 'steer' ? '↯ Steer' : '⏎ Queue'}
            </button>
          ) : null}
          {effortOpt?.options?.length ? (
            <button className="pill" onClick={() => setMenu(menu === 'effort' ? null : 'effort')} title="Reasoning effort">
              <IconEffort size={14} />
              {effortLabel(String(effortOpt.currentValue ?? ''))}
            </button>
          ) : null}
        </div>
        <div className="composer-right">
          <button className="pill model-pill" onClick={() => setMenu(menu === 'model' ? null : 'model')} title="Model">
            <BrandIcon value={String(modelOpt?.currentValue ?? '')} label={currentModel?.name} size={14} />
            {modelLabel}
          </button>
          {session.busy ? (
            <>
              {text.trim() ? (
                <button
                  className="send-btn"
                  onClick={send}
                  title={busyEnter === 'steer' ? 'Steer (cancel current turn & send)' : 'Queue after this turn'}
                >
                  <IconArrowUp size={15} />
                </button>
              ) : null}
              <button className="send-btn stop" onClick={onCancel} title="Stop">
                <IconStop size={13} />
              </button>
            </>
          ) : (
            <button
              className="send-btn"
              onClick={send}
              disabled={!text.trim() && attachments.length === 0}
              title="Send"
            >
              <IconArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
