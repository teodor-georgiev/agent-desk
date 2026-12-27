import { Fragment, memo, useState, type ReactNode } from 'react'
import type { Item } from '../store'
import { IconChevronDown, IconChevronRight, IconSparkle } from './Icons'
import { ToolCallCard } from './ToolCallCard'

export type ProgressItem = Extract<Item, { kind: 'thought' | 'tool' }>

function isProgressItem(item: Item): item is ProgressItem {
  return item.kind === 'thought' || item.kind === 'tool'
}

function cleanLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function firstLine(text: string): string {
  for (const raw of text.split('\n')) {
    const line = cleanLine(raw)
    if (line) return line
  }
  return ''
}

function streamingTail(text: string): string {
  const lines = text.split('\n')
  let last = ''
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = cleanLine(lines[i])
    if (line) {
      last = line
      break
    }
  }
  if (!last) return ''
  const cap = 140
  return last.length > cap ? '…' + last.slice(last.length - cap) : last
}

export const ThoughtNode = memo(function ThoughtNode({
  item
}: {
  item: Extract<Item, { kind: 'thought' }>
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const { streaming, text, durationMs } = item
  const hasText = text.trim().length > 0
  const label = streaming
    ? 'Thinking…'
    : durationMs != null
      ? `Thought for ${Math.max(1, Math.round(durationMs / 1000))}s`
      : 'Thought'
  const preview = streaming ? streamingTail(text) : firstLine(text)

  return (
    <div className={`pnode pnode-thought thought${streaming ? ' is-live' : ''}`}>
      <span className="pnode-bullet">
        <IconSparkle size={12} className="pn-spark" />
      </span>
      <div className="pnode-main">
        <button
          className="pnode-head"
          onClick={() => setOpen((v) => !v)}
          disabled={!hasText}
          title={open ? 'Hide thought' : 'Show thought'}
        >
          <span className={`pn-label${streaming ? ' pn-live' : ''}`}>{label}</span>
          {hasText ? (
            <span className="chev">
              {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
            </span>
          ) : null}
        </button>
        {hasText && open ? <div className="pnode-detail thought-text">{text}</div> : null}
        {hasText && !open && preview ? (
          <div className="pnode-branch">
            <span className="pn-branch-glyph">⎿</span>
            <span className={`pn-summary${streaming ? ' live-preview' : ''}`}>{preview}</span>
          </div>
        ) : null}
      </div>
    </div>
  )
})

export const WorkingNode = memo(function WorkingNode(): React.JSX.Element {
  return (
    <div className="pnode pnode-working is-active">
      <span className="pnode-bullet">
        <span className="pn-spinring" />
      </span>
      <div className="pnode-main">
        <div className="pnode-head static">
          <span className="pn-label pn-live">Working…</span>
        </div>
      </div>
    </div>
  )
})

export const ProgressChain = memo(function ProgressChain({
  items,
  working,
  baseDir
}: {
  items: ProgressItem[]
  working?: boolean
  baseDir?: string
}): React.JSX.Element {
  const nodes: ReactNode[] = []
  for (const it of items) {
    if (it.kind === 'thought') nodes.push(<ThoughtNode key={it.id} item={it} />)
    else nodes.push(<ToolCallCard key={it.id} toolCall={it.toolCall} baseDir={baseDir} />)
  }
  if (working) nodes.push(<WorkingNode key="__working" />)
  return <div className="pchain">{nodes}</div>
})

export function GroupedTranscript({
  items,
  baseDir,
  working,
  renderOther
}: {
  items: Item[]
  baseDir?: string
  working?: boolean
  renderOther: (item: Exclude<Item, ProgressItem>) => React.JSX.Element
}): React.JSX.Element {
  const nodes: ReactNode[] = []
  let chain: ProgressItem[] = []
  let chainKey = ''
  const flush = (withWorking: boolean): void => {
    if (chain.length === 0 && !withWorking) return
    nodes.push(
      <ProgressChain key={`pc-${chainKey || 'single'}`} items={chain} working={withWorking} baseDir={baseDir} />
    )
    chain = []
    chainKey = ''
  }
  for (const it of items) {
    if (isProgressItem(it)) {
      if (chain.length === 0) chainKey = it.id
      chain.push(it)
    } else {
      flush(false)
      nodes.push(<Fragment key={it.id}>{renderOther(it as Exclude<Item, ProgressItem>)}</Fragment>)
    }
  }
  flush(!!working)
  return <>{nodes}</>
}
