import type { CSSProperties, KeyboardEvent, RefObject } from 'react'
import { I } from '../../shared/ui/icons'
import { MAX_OPERATIONS } from '../../domain/operations'
import { orderLabel } from '../../domain/orders'
import { PriorityBadge } from '../../shared/components/ui'
import { Mark, type Signal } from '../../shared/ui/Status'
import type { PlannedJob } from './machine-plan-api'
import { canEmergencyStart, hm, isActive, shortSpan, whereNow, type BoxState, type SheetRow } from './machine-sheet'
import { OpStrip } from './OpStrip'
import { useRowFlip } from './useSequenceDrag'

export interface SequenceViewProps {
  rows: SheetRow[]
  /** The machine's code, or "Needs machine". */
  code: string
  asOf?: string
  codeOf: (machineId?: string) => string
  focusKey?: string
  /** The row whose details are open beside the sheet. */
  openKey?: string | null
  /** Rows slide in after a machine or view change: from the right, the left, or in place. */
  enter?: 'r' | 'l' | 'fade'
  rootRef: RefObject<HTMLDivElement | null>
  skipFlip: RefObject<boolean>
  canDrag: (row: SheetRow) => boolean
  onOpen: (key: string) => void
  onFocusRow: (key: string) => void
  onEmergency: (job: PlannedJob, action: 'Start' | 'Stop') => void
}

/** Each box state as a signal: the shape beside Where now and in the legend. */
export const BOX_SIGNAL: Record<BoxState, Signal> = { waiting: 'idle', running: 'active', paused: 'hold', stopped: 'todo', finished: 'done', blocked: 'problem' }

/** The first row is the machine's current work when it is on the machine now, or next. */
export const isCurrent = (row: SheetRow | undefined) => !!row && !row.job.quick && (!row.job.machineId ? row.cls !== 'done' : row.cls === 'running' || row.cls === 'paused' || row.cls === 'ready')
export const enterClass = (enter: SequenceViewProps['enter']) => enter ? ` mp-anim-in${enter === 'r' ? ' from-r' : enter === 'l' ? ' from-l' : ''}` : ''

/** The grip of a row that can move, or the lock of the work on the machine now. */
export function RowGrip({ row, draggable }: { row: SheetRow; draggable: boolean }) {
  if (draggable) return <span className="mp-grip" data-grip aria-hidden="true" title="Drag to resequence · Alt+↑/↓"><I.grip size={13} /></span>
  if (row.job.machineId && isActive(row.job)) return <span className="mp-grip lock" data-grip-lock aria-hidden="true" title="On the machine now · its slot is locked"><I.lock size={11} /></span>
  return null
}

/** Emergency controls for PPC; the shop-floor screen will put the machinist's own controls here. */
export function RowActions({ row, onOpen, onEmergency }: { row: SheetRow; onOpen: (key: string) => void; onEmergency: SequenceViewProps['onEmergency'] }) {
  const { job } = row, op = `${job.partNo} OP ${job.index + 1}`
  const stop = (event: React.MouseEvent) => event.stopPropagation()
  if (job.quick) return null
  if (!job.machineId) return job.status === 'Finished' ? null : <div className="mp-acts"><button type="button" className="mp-btn sm" onClick={(event) => { stop(event); onOpen(row.key) }}><I.tool size={12} aria-hidden="true" />Assign machine</button></div>
  if (isActive(job)) return <div className="mp-acts"><button type="button" className="mp-btn sm stop" aria-label={`Emergency stop ${op}`} onClick={(event) => { stop(event); onEmergency(job, 'Stop') }}><I.ban size={13} aria-hidden="true" />Emergency stop</button></div>
  if (canEmergencyStart(job)) return <div className="mp-acts"><button type="button" className="mp-btn sm" aria-label={`Start ${op}`} onClick={(event) => { stop(event); onEmergency(job, 'Start') }}><I.play size={12} aria-hidden="true" />Start</button></div>
  return null
}

/** OP columns to show: the longest route among the rows, at least five and at most ten. */
export const opColumns = (rows: readonly SheetRow[]) => Math.min(MAX_OPERATIONS, Math.max(5, ...rows.map((row) => row.route.length)))

const minutesSince = (iso: string) => Math.max(0, (Date.now() - Date.parse(iso)) / 60_000)

/** Seconds the work on the machine now has run past its estimate; 0 when it has not. */
export const overSeconds = (row: SheetRow) => row.over && row.now ? Math.max(0, (row.now.workedSeconds ?? row.now.actualMinutes * 60) - row.now.estimateMinutes * 60) : 0

/** Where the part is now, in words: the machine, the machinist, how long it has waited, why it is blocked. */
export function WhereCell({ row, codeOf }: { row: SheetRow; codeOf: SequenceViewProps['codeOf'] }) {
  const where = whereNow(row, codeOf)
  const over = overSeconds(row)
  return <div className={`mp-wn${where.warn ? ' warn' : ''}`}>
    <b><Mark signal={BOX_SIGNAL[where.state]} /><span>{where.title}</span></b>
    <span title={where.detail}>{where.detail}{where.queuedAt && <> · in queue <em className="num">{hm(minutesSince(where.queuedAt))} hr</em></>}{over > 0 && <em className="mp-ovt num">+{shortSpan(over)} over</em>}</span>
  </div>
}

export const rowKeys = (onOpen: (key: string) => void, key: string) => (event: KeyboardEvent<HTMLDivElement>) => {
  if (event.target !== event.currentTarget || event.altKey) return
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(key) }
}

/** The machine's operations, one row each: the part, the product machine, priority, material, where it is now and its route. */
export function SheetView({ rows, code, asOf, codeOf, focusKey, openKey, enter, rootRef, skipFlip, canDrag, onOpen, onFocusRow, onEmergency }: SequenceViewProps) {
  useRowFlip(rootRef, rows.map((row) => row.key).join('|'), skipFlip)
  const current = isCurrent(rows[0]) ? rows[0] : undefined
  const ops = opColumns(rows)
  return <div ref={rootRef} className={`mp-sheet${enterClass(enter)}`} style={{ '--ops': ops, '--og': `${(ops * .62).toFixed(2)}fr` } as CSSProperties} role="table" aria-label={`Operations on ${code}`}>
    <div className="mp-sh-head" role="row">
      {['Part', 'Machine name', 'Priority', 'Material', 'Where now'].map((label) => <div key={label} role="columnheader">{label}</div>)}
      <div role="columnheader"><div className="mp-sh-ops">{Array.from({ length: ops }, (_, index) => <span key={index}>OP{index + 1}</span>)}</div></div>
    </div>
    {rows.map((row, index) => {
      const { job } = row, draggable = canDrag(row), cur = row === current
      return <div key={row.key} data-row data-key={row.key} {...(draggable ? { 'data-drag': '' } : {})} role="row" tabIndex={0}
        className={`mp-row c-${row.cls}${cur ? ' is-cur' : ''}${focusKey === row.key ? ' is-focus' : ''}${openKey === row.key ? ' is-open' : ''}`} style={{ '--i': Math.min(index, 14) } as CSSProperties}
        aria-label={`${job.partNo}, OP ${job.index + 1}, ${whereNow(row, codeOf).title}`} onClick={() => onOpen(row.key)} onFocus={() => onFocusRow(row.key)} onKeyDown={rowKeys(onOpen, row.key)}>
        <div className="c-part" role="cell"><RowGrip row={row} draggable={draggable} /><b title={job.partName}>{job.partName}</b><small className="num">{job.partNo}, {job.pieces} pcs</small></div>
        <div className="c-mach" role="cell"><span className="nm" title={job.modelName}>{job.modelName}</span><small>{orderLabel(job.orderCode)}</small></div>
        <div className="c-pri" role="cell"><PriorityBadge priority={job.priority} /></div>
        <div className="c-mat" role="cell"><span className="nm" title={job.material}>{job.material || '—'}</span></div>
        <div className="c-where" role="cell"><WhereCell row={row} codeOf={codeOf} /><RowActions row={row} onOpen={onOpen} onEmergency={onEmergency} /></div>
        <div className="c-ops" role="cell"><OpStrip row={row} ops={ops} asOf={asOf} codeOf={codeOf} /></div>
      </div>
    })}
  </div>
}
