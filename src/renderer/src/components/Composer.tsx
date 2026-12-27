import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp, type SessionState } from '../store'
import type { AttachmentImage } from '../../../shared/types'
import {
  mergeSlashCommands,
  parseSlashInput,
  rankSlashCommands,
  resolveAgentCommand,
  resolveSlashDispatch,
  slashCommandText,
  slashQuery,
  type SlashItem
} from '../lib/slash'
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
  const [slashSel, setSlashSel] = useState(0)
  const [slashClosed, setSlashClosed] = useState(false)
  const busyEnter = useApp((s) => s.busyEnter)
  const setBusyEnter = useApp((s) => s.setBusyEnter)
  const defaultModes = useApp((s) => s.defaultModes)
  const setDefaultMode = useApp((s) => s.setDefaultMode)
  const lastDelegateCount = session.lastDelegateCount
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const slashListRef = useRef<HTMLDivElement>(null)

  const attach = async (): Promise<void> => {
    if (session.busy || session.starting || session.loading) return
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

  const slashItems = useMemo(() => mergeSlashCommands(session.availableCommands), [session.availableCommands])
  const slashQueryText = slashQuery(text)
  const slashMatches = slashQueryText !== null ? rankSlashCommands(slashItems, slashQueryText) : []
  const slashOpen = slashQueryText !== null && !slashClosed && slashMatches.length > 0
  const slashSelIdx = slashMatches.length ? Math.min(slashSel, slashMatches.length - 1) : 0

  useEffect(() => {
    if (!slashOpen) return
    const list = slashListRef.current
    const el = list?.children[slashSelIdx] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [slashOpen, slashSelIdx, slashMatches.length])

  const sendAgentSlash = (name: string, args: string): void => {
    const st = useApp.getState()
    if (session.busy) {
      st.setToast(`Cannot run /${name} while the agent is working — wait for the current turn to finish.`)
      return
    }
    onSend(slashCommandText(name, args))
    setText('')
    setAttachments([])
    setMenu(null)
    setSlashClosed(false)
  }

  const runLocalSlash = (item: SlashItem, args: string): void => {
    const st = useApp.getState()
    switch (item.name) {
      case 'new':
        onNewSession?.()
        return
      case 'mode': {
        if (!args) {
          setMenu('mode')
          return
        }
        const q = args.toLowerCase()
        const m =
          modes.find((x) => x.id.toLowerCase() === q) ??
          modes.find((x) => modeLabel(x.id, x.name).toLowerCase() === q) ??
          modes.find((x) => x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q))
        if (!m) {
          st.setToast(`Unknown mode "${args}". Available: ${modes.map((x) => x.id).join(', ') || 'none'}`)
          return
        }
        if (m.id !== currentMode) onMode(m.id)
        return
      }
      case 'model': {
        if (!args) {
          setMenu('model')
          return
        }
        const q = args.toLowerCase()
        const opts = modelOpt?.options ?? []
        const m =
          opts.find((o) => o.value.toLowerCase() === q) ??
          opts.find((o) => o.name.toLowerCase() === q) ??
          opts.find((o) => o.name.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
        if (!modelOpt || !m) {
          st.setToast(`Unknown model "${args}".`)
          return
        }
        if (m.value !== modelOpt.currentValue) onConfig(modelOpt.id, m.value)
        return
      }
      case 'effort': {
        if (!args) {
          setMenu('effort')
          return
        }
        const q = args.toLowerCase()
        const opts = effortOpt?.options ?? []
        const m =
          opts.find((o) => o.value.toLowerCase() === q) ??
          opts.find((o) => o.name.toLowerCase() === q) ??
          opts.find((o) => o.name.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
        if (!effortOpt || !m) {
          st.setToast(`Unknown effort "${args}".`)
          return
        }
        if (m.value !== effortOpt.currentValue) onConfig(effortOpt.id, m.value)
        return
      }
      case 'plan': {
        const pm = modes.find((m) => m.id.toLowerCase().includes('plan') || m.name.toLowerCase().includes('plan'))
        if (pm) {
          void (async () => {
            await st.setMode(pm.id, session.id).catch(() => {})
            if (args) await st.sendPrompt(args, session.id)
          })()
          return
        }
        const agentPlan = resolveAgentCommand('plan', session.availableCommands ?? [])
        if (agentPlan) {
          sendAgentSlash(agentPlan.name, args)
          return
        }
        st.setToast('This agent exposes no plan mode.')
        return
      }
      case 'rename': {
        if (!args) {
          st.setToast(`Session name: ${session.title?.trim() || 'New session'}`)
          return
        }
        st.renameSession(session.id, args)
        return
      }
      case 'theme': {
        const q = args.toLowerCase()
        if (!q) st.setTheme(st.theme === 'dark' ? 'light' : 'dark')
        else if (q === 'dark' || q === 'light') st.setTheme(q)
        else st.setToast('Usage: /theme [dark|light]')
        return
      }
      case 'copy':
        void st.copyLastReply(session.id)
        return
      case 'help':
        setText('/')
        setSlashClosed(false)
        areaRef.current?.focus()
        return
      default:
        return
    }
  }

  const runSlashItem = (item: SlashItem): void => {
    const parsed = parseSlashInput(text)
    const typedSame =
      !!parsed &&
      (parsed.name.toLowerCase() === item.name.toLowerCase() ||
        (item.aliases ?? []).some((a) => a.toLowerCase() === parsed.name.toLowerCase()))
    const args = parsed && typedSame ? parsed.args : ''
    if (item.local) {
      runLocalSlash(item, args)
      if (item.name !== 'help') {
        setText('')
        setAttachments([])
      }
      setSlashClosed(false)
      return
    }
    sendAgentSlash(item.name, args)
  }

  const send = (): void => {
    const t = text.trim()
    const parsed = parseSlashInput(t)
    if (parsed) {
      const dispatch = resolveSlashDispatch(parsed.name, session.availableCommands ?? [])
      if (dispatch.kind === 'local') {
        runLocalSlash(dispatch.item, parsed.args)
        if (dispatch.item.name !== 'help') {
          setText('')
          setAttachments([])
        }
        setSlashClosed(false)
        return
      }
      sendAgentSlash(dispatch.name, parsed.args)
      return
    }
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
      {slashOpen ? (
        <div className="menu slash-menu">
          <div className="menu-title">Slash commands</div>
          <div className="menu-list" ref={slashListRef}>
            {slashMatches.map((item, i) => (
              <button
                key={item.name}
                className={`menu-item slash-item ${i === slashSelIdx ? 'selected' : ''}`}
                onMouseEnter={() => setSlashSel(i)}
                onClick={() => runSlashItem(item)}
              >
                <span className="mi-lead slash-lead">/</span>
                <span className="mi-text">
                  <span className="slash-line">
                    <span className="mi-name">{item.name}</span>
                    {item.hint ? <span className="slash-hint">{item.hint}</span> : null}
                    {item.aliases?.length ? <span className="slash-alias">({item.aliases.join(', ')})</span> : null}
                    {item.local ? <span className="slash-badge">desk</span> : null}
                  </span>
                  {item.description ? <span className="mi-desc slash-desc">{item.description}</span> : null}
                </span>
              </button>
            ))}
          </div>
          <div className="slash-foot">↑↓ navigate · Enter run · Tab insert · Esc close</div>
        </div>
      ) : null}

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
            : session.starting
              ? 'Session starting — type your first message now (it sends as soon as it is ready)'
              : session.loading
                ? 'Loading session — type to queue a message'
                : 'Build anything'
        }
        rows={2}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setSlashClosed(false)
          setSlashSel(0)
        }}
        onKeyDown={(e) => {
          if (slashOpen && slashMatches.length > 0) {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSlashSel((v) => (v + 1) % slashMatches.length)
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSlashSel((v) => (v - 1 + slashMatches.length) % slashMatches.length)
              return
            }
            if (
              e.key === 'Tab' ||
              (e.key === 'ArrowRight' && (e.currentTarget.selectionStart ?? text.length) === text.length)
            ) {
              e.preventDefault()
              const it = slashMatches[slashSelIdx]
              if (it) {
                setText(`/${it.name} `)
                setSlashClosed(true)
                setSlashSel(0)
              }
              return
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setSlashClosed(true)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              const it = slashMatches[slashSelIdx]
              if (it) runSlashItem(it)
              return
            }
          }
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
            disabled={session.busy || session.starting || session.loading}
            onClick={() => void attach()}
            title={
              session.busy
                ? 'Attach images after this turn finishes'
                : session.starting || session.loading
                  ? 'Attach images once the session is ready'
                  : 'Attach images'
            }
          >
            <IconPaperclip size={15} />
          </button>
          <button className="pill" onClick={() => setMenu(menu === 'mode' ? null : 'mode')} title="Permissions">
            <ModeIcon mode={activeMode?.id ?? currentMode} size={14} />
            {modeLabel(activeMode?.id ?? currentMode, activeMode?.name)}
          </button>
          {lastDelegateCount != null && lastDelegateCount > 0 ? (
            <span
              className="delegate-decision"
              title={`Delegation is automatic: this task's complexity chose ${lastDelegateCount} subagent${lastDelegateCount === 1 ? '' : 's'} (max ${10}). Simple tasks stay with the main agent.`}
            >
              ⚡ auto {lastDelegateCount}
            </span>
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
