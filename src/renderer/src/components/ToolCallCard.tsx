import { memo, useMemo, useState } from 'react'
import { diffLines } from 'diff'
import type { ToolCallInfo } from '../../../shared/types'
import { IconCheck, IconChevronDown, IconChevronRight, IconClose, IconRotate, ToolKindIcon } from './Icons'

function StatusMark({ status }: { status: ToolCallInfo['status'] }): React.JSX.Element {
  if (status === 'completed') return <IconCheck size={13} />
  if (status === 'failed') return <IconClose size={13} />
  if (status === 'in_progress') return <IconRotate size={13} className="spin" />
  return <span className="status-dot" />
}

function DiffBlock({ path, oldText, newText }: { path?: string; oldText?: string; newText?: string }): React.JSX.Element {
  const parts = useMemo(() => diffLines(oldText ?? '', newText ?? ''), [oldText, newText])
  return (
    <div className="diff">
      {path ? <div className="diff-path">{path}</div> : null}
      {parts.map((p, i) => (
        <pre
          key={i}
          className={`diff-line ${p.added ? 'add' : p.removed ? 'del' : 'same'}`}
        >
          {(p.added ? '+ ' : p.removed ? '- ' : '  ') + p.value.replace(/\n$/, '')}
        </pre>
      ))}
    </div>
  )
}

function renderContent(content: unknown[]): React.JSX.Element[] {
  const out: React.JSX.Element[] = []
  content.forEach((block: any, i) => {
    if (!block || typeof block !== 'object') return
    if (block.type === 'diff') {
      out.push(<DiffBlock key={i} path={block.path} oldText={block.oldText} newText={block.newText} />)
    } else if (block.type === 'content') {
      const inner = block.content
      if (inner?.type === 'text') {
        out.push(
          <pre key={i} className="tool-text">
            {inner.text}
          </pre>
        )
      } else if (inner?.type === 'diff') {
        out.push(<DiffBlock key={i} path={inner.path} oldText={inner.oldText} newText={inner.newText} />)
      } else if (inner?.type === 'image') {
        out.push(
          <div key={i} className="tool-note">
            [image]
          </div>
        )
      }
    } else if (block.type === 'terminal') {
      out.push(
        <div key={i} className="tool-note">
          terminal: {String(block.terminalId ?? '')}
        </div>
      )
    }
  })
  return out
}

export const ToolCallCard = memo(function ToolCallCard({ toolCall }: { toolCall: ToolCallInfo }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const content = Array.isArray(toolCall.content) ? toolCall.content : []
  const hasDetail = content.length > 0 || toolCall.rawInput !== undefined || toolCall.rawOutput !== undefined
  const subtitle =
    toolCall.locations && toolCall.locations.length > 0
      ? toolCall.locations.map((l) => l.path).join(', ')
      : undefined

  return (
    <div className={`tool-card status-${toolCall.status}`}>
      <button className="tool-header" onClick={() => setOpen((v) => !v)} disabled={!hasDetail}>
        <span className="tool-icon">
          <ToolKindIcon kind={toolCall.kind} size={14} />
        </span>
        <span className="tool-title">{toolCall.title || toolCall.kind || 'tool'}</span>
        {subtitle ? <span className="tool-sub">{subtitle}</span> : null}
        <span className={`tool-status st-${toolCall.status}`}>
          <StatusMark status={toolCall.status} />
        </span>
        {hasDetail ? (
          <span className="chev">{open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}</span>
        ) : null}
      </button>
      {open && hasDetail ? (
        <div className="tool-body">
          {content.length > 0 ? renderContent(content) : null}
          {toolCall.rawInput !== undefined && content.length === 0 ? (
            <pre className="tool-text">{JSON.stringify(toolCall.rawInput, null, 2).slice(0, 4000)}</pre>
          ) : null}
          {toolCall.rawOutput !== undefined && typeof toolCall.rawOutput === 'string' ? (
            <pre className="tool-text">{String(toolCall.rawOutput).slice(0, 4000)}</pre>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})
