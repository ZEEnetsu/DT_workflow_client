import type { CSSProperties, KeyboardEvent, RefObject } from 'react'
import { GripVertical, Lock, OctagonX, Play, Wrench } from 'lucide-react'
import { MAX_OPERATIONS } from '../../domain/operations'
import { orderLabel } from '../../domain/orders'
import { PriorityBadge } from '../../shared/components/ui'
import type { PlannedJob } from './machine-plan-api'
import { canEmergencyStart, headTag, hm, isActive, shortSpan, whereNow, type SheetRow } from './machine-sheet'
import { OpStrip } from './OpStrip'
import { useRowFlip } from './useSequenceDrag'

export interface SequenceViewProps {
  rows: SheetRow[]
  /** The machine's code, or "Needs machine". */
  code: string
  asOf?: string
  codeOf: (machineId?: string) => string
  focusKey?: string
  /** Rows slide in after a machine or view change: from the right, the left, or in place. */
  enter?: 'r' | 'l' | 'fade'
  rootRef: RefObject<HTMLDivElement | null>
  skipFlip: RefObject<boolean>
  canDrag: (row: SheetRow) => boolean
  onOpen: (key: string) => void
  onFocusRow: (key: string) => void
  onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => void
}

/** The first row carries the machine's tag when it is the work on the machine now, or next. */
export const isCurrent = (row: SheetRow | undefined) => !!row && !row.job.quick && (!row.job.machineId ? row.cls !== 'done' : row.cls === 'running' || row.cls === 'paused' || row.cls === 'ready')
export const enterClass = (enter: SequenceViewProps['enter']) => enter ? ` mp-anim-in${enter === 'r' ? ' from-r' : enter === 'l' ? ' from-l' : ''}` : ''

/** The grip of a row that can move, or the lock of the work on the machine now. */
export function RowGrip({ row, draggable }: { row: SheetRow; draggable: boolean }) {
  if (draggable) return <span className="mp-grip" data-grip aria-hidden="true" title="Drag to resequence · Alt+↑/↓"><GripVertical size={13} /></span>
  if (row.job.machineId && isActive(row.job)) return <span className="mp-grip lock" data-grip-lock aria-hidden="true" title="On the machine now · its slot is locked"><Lock size={11} /></span>
  return null
}

/** Emergency controls for PPC; the shop-floor screen will put the machinist's own controls here. */
export function RowActions({ row, onOpen, onEmergency }: { row: SheetRow; onOpen: (key: string) => void; onEmergency: SequenceViewProps['onEmergency'] }) {
  const { job } = row, op = `${job.partNo} OP ${job.index + 1}`
  const stop = (event: React.MouseEvent) => event.stopPropagation()
  if (job.quick) return null
  if (!job.machineId) return job.status === 'Finished' ? null : <div className="mp-acts"><button type="button" className="mp-btn sm" onClick={(event) => { stop(event); onOpen(row.key) }}><Wrench size={12} aria-hidden="true" />Assign machine</button></div>
  if (isActive(job)) return <div className="mp-acts"><button type="button" className="mp-btn sm stop" aria-label={`Emergency stop ${op}`} onClick={(event) => { stop(event); onEmergency(job, 'Stop') }}><OctagonX size={13} aria-hidden="true" />Emergency stop</button></div>
  if (canEmergencyStart(job)) return <div className="mp-acts"><button type="button" className="mp-btn sm" aria-label={`Emergency start ${op}`} onClick={(event) => { stop(event); onEmergency(job, 'Start') }}><Play size={12} aria-hidden="true" />Emergency start</button></div>
  return null
}

/** OP columns to show: the longest route among the rows, at least five and at most ten. */
export const opColumns = (rows: readonly SheetRow[]) => Math.min(MAX_OPERATIONS, Math.max(5, ...rows.map((row) => row.route.length)))

const minutesSince = (iso: string) => Math.max(0, (Date.now() - Date.parse(iso)) / 60_000)

/** Where the part is now, in words: the machine, the machinist, how long it has waited, why it is blocked. */
export function WhereCell({ row, codeOf }: { row: SheetRow; codeOf: SequenceViewProps['codeOf'] }) {
  const where = whereNow(row, codeOf)
  const over = row.over && row.now ? Math.max(0, (row.now.workedSeconds ?? row.now.actualMinutes * 60) - row.now.estimateMinutes * 60) : 0
  return <div className={`mp-wn${where.warn ? ' warn' : ''}`}>
    <b><i className={`mp-sd s-${where.state}`} aria-hidden="true" /><span>{where.title}</span></b>
    <span title={where.detail}>{where.detail}{where.queuedAt && <> · in queue <em className="num">{hm(minutesSince(where.queuedAt))} hr</em></>}{over > 0 && <em className="mp-ovt num">+{shortSpan(over)} over</em>}</span>
  </div>
}

export const rowKeys = (onOpen: (key: string) => void, key: string) => (event: KeyboardEvent<HTMLDivElement>) => {
  if (event.target !== event.currentTarget || event.altKey) return
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(key) }
}

/** The machine's operations, one row each: the part, the product machine, priority, material, where it is now and its route. */
export function SheetView({ rows, code, asOf, codeOf, focusKey, enter, rootRef, skipFlip, canDrag, onOpen, onFocusRow, onEmergency }: SequenceViewProps) {
  useRowFlip(rootRef, rows.map((row) => row.key).join('|'), skipFlip)
  const current = isCurrent(rows[0]) ? rows[0] : undefined
  const tag = headTag(current, code)
  const ops = opColumns(rows)
  return <div ref={rootRef} className={`mp-sheet${enterClass(enter)}`} style={{ '--ops': ops } as CSSProperties} role="table" aria-label={`Operations on ${code}`}>
    <div className="mp-sh-head" role="row">
      {['Part no.', 'Part name', 'Machine name', 'Priority', 'Material', 'Where now'].map((label) => <div key={label} role="columnheader">{label}</div>)}
      <div role="columnheader"><div className="mp-sh-ops">{Array.from({ length: ops }, (_, index) => <span key={index}>OP{index + 1}</span>)}</div></div>
    </div>
    {rows.map((row, index) => {
      const { job } = row, draggable = canDrag(row), cur = row === current
      return <div key={row.key} data-row data-key={row.key} {...(draggable ? { 'data-drag': '' } : {})} role="row" tabIndex={0}
        className={`mp-row c-${row.cls}${cur ? ' is-cur' : ''}${focusKey === row.key ? ' is-focus' : ''}`} style={{ '--i': Math.min(index, 14) } as CSSProperties}
        aria-label={`${job.partNo}, OP ${job.index + 1}, ${whereNow(row, codeOf).title}`} onClick={() => onOpen(row.key)} onFocus={() => onFocusRow(row.key)} onKeyDown={rowKeys(onOpen, row.key)}>
        <RowGrip row={row} draggable={draggable} />
        <div className="c-no" role="cell">{cur && tag && <span className={`mp-tag t-${tag.tone}`}>{tag.tone === 'run' && <i className="pd" aria-hidden="true" />}{tag.text}</span>}<b className="num">{job.partNo}</b></div>
        <div className="c-name" role="cell"><span className="nm" title={job.partName}>{job.partName}</span><span className="mp-qty num">{job.pieces} pcs</span></div>
        <div className="c-mach" role="cell"><span className="nm" title={job.modelName}>{job.modelName}</span><span className="sub2">{orderLabel(job.orderCode)}</span></div>
        <div className="c-pri" role="cell"><PriorityBadge priority={job.priority} /></div>
        <div className="c-mat" role="cell"><span className="nm" title={job.material}>{job.material || '—'}</span></div>
        <div className="c-where" role="cell"><WhereCell row={row} codeOf={codeOf} /><RowActions row={row} onOpen={onOpen} onEmergency={onEmergency} /></div>
        <div className="c-ops" role="cell"><OpStrip row={row} ops={ops} asOf={asOf} codeOf={codeOf} /></div>
      </div>
    })}
  </div>
}
