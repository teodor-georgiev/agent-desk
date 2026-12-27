import { useState } from 'react'
import { useApp, type SessionState } from '../store'
import { IconClose } from './Icons'

const QUEUE_MIME = 'application/x-agent-queue'

export function QueuePanel({ session }: { session: SessionState }): React.JSX.Element | null {
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [overIdx, setOverIdx] = useState<{ i: number; after: boolean } | null>(null)
  const queue = session.queue ?? []
  if (!session.pendingSteer && queue.length === 0) return null

  const dropAt = (targetIdx: number, after: boolean): void => {
    if (dragIdx === null || dragIdx === targetIdx) return
    let desired = Math.min(queue.length, targetIdx + (after ? 1 : 0))
    if (dragIdx < desired) desired -= 1
    useApp.getState().reorderQueued(session.id, dragIdx, desired)
  }

  return (
    <div className="queue-panel">
      {session.pendingSteer ? (
        <div className="queue-row steer">
          <span className="q-tag">steering</span>
          <span className="q-text">{session.pendingSteer}</span>
        </div>
      ) : null}
      {queue.map((q, i) => (
        <div
          key={`${i}-${q}`}
          className={`queue-row${dragIdx === i ? ' dragging' : ''}${
            overIdx && overIdx.i === i ? (overIdx.after ? ' drop-after' : ' drop-before') : ''
          }`}
          draggable
          title="Click to steer now (cancels the current turn and sends this); drag to reorder"
          onDragStart={(e) => {
            setDragIdx(i)
            e.dataTransfer.setData(QUEUE_MIME, String(i))
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragEnd={() => {
            setDragIdx(null)
            setOverIdx(null)
          }}
          onDragOver={(e) => {
            if (dragIdx === i || !e.dataTransfer.types.includes(QUEUE_MIME)) return
            e.preventDefault()
            e.stopPropagation()
            const rect = e.currentTarget.getBoundingClientRect()
            setOverIdx({ i, after: e.clientY > rect.top + rect.height / 2 })
          }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(QUEUE_MIME)
            if (!raw) return
            e.preventDefault()
            e.stopPropagation()
            const from = Number(raw)
            const rect = e.currentTarget.getBoundingClientRect()
            const after = e.clientY > rect.top + rect.height / 2
            if (Number.isFinite(from)) {
              let desired = Math.min(queue.length, i + (after ? 1 : 0))
              if (from < desired) desired -= 1
              useApp.getState().reorderQueued(session.id, from, desired)
            }
            setDragIdx(null)
            setOverIdx(null)
          }}
          onClick={() => void useApp.getState().promoteQueued(session.id, i)}
        >
          <span className="q-drag" aria-hidden>
            ⠿
          </span>
          <span className="q-tag">queued</span>
          <span className="q-text">{q}</span>
          <button
            className="q-btn"
            title="Steer now: cancel the current turn and send this message"
            onClick={(e) => {
              e.stopPropagation()
              void useApp.getState().promoteQueued(session.id, i)
            }}
          >
            Steer
          </button>
          <button
            className="q-x"
            title="Remove from queue"
            onClick={(e) => {
              e.stopPropagation()
              useApp.getState().removeQueued(session.id, i)
            }}
          >
            <IconClose size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}
