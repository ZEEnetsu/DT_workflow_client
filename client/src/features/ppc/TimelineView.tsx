import type { CSSProperties } from 'react'
import { hm, laneOf, STATE_LABEL, timelineOf } from './machine-sheet'
import { enterClass, isCurrent, RowGrip, rowKeys, type SequenceViewProps } from './SheetView'
import { useRowFlip } from './useSequenceDrag'
import { afterWorkingMinutes, formatTick, type ShopCalendar } from './work-time'

export const TIMELINE_HOURS = [8, 24, 72] as const
export type TimelineHours = typeof TIMELINE_HOURS[number]

/**
 * Each part against working hours from now: the operations before it still to run, the moment a piece reaches this
 * machine (◆), the wait until it starts, and its slot here. The machine's own schedule runs along the top.
 * Hours are working hours, so nights and closed days take no space; each tick also gives its clock time.
 */
export function TimelineView({ rows, code, asOf, codeOf, focusKey, enter, rootRef, skipFlip, canDrag, onOpen, onFocusRow, hours, onHours, calendar, lane, laneNote }: SequenceViewProps & {
  hours: TimelineHours; onHours: (hours: TimelineHours) => void; calendar?: ShopCalendar
  /** The machine's schedule; absent for work with no machine. */
  lane?: ReturnType<typeof laneOf>; laneNote: string
}) {
  useRowFlip(rootRef, rows.map((row) => row.key).join('|'), skipFlip)
  const range = hours * 60, step = hours <= 8 ? 1 : hours <= 24 ? 2 : 6, count = hours / step
  const origin = asOf ? new Date(asOf) : new Date()
  const ticks = Array.from({ length: count }, (_, index) => ({ left: index / count * 100, label: index ? `+${index * step}h` : 'Now',
    clock: calendar ? formatTick(afterWorkingMinutes(calendar, origin, index * step * 60)) : '' }))
  const pct = (minutes: number) => Math.max(0, Math.min(100, minutes / range * 100))
  const box = (start: number, end: number): CSSProperties => ({ left: `${pct(start)}%`, width: `${Math.max(0, pct(end) - pct(start))}%` })
  const current = isCurrent(rows[0]) ? rows[0] : undefined
  return <div ref={rootRef} className={`mp-tl${enterClass(enter)}`} style={{ '--n': count } as CSSProperties} role="table" aria-label={`Timeline of ${code}, next ${hours} working hours`}>
    <div className="mp-thead" role="row">
      <div className="mp-tl-l" role="columnheader"><span>Part</span>
        <span className="mp-mini" role="radiogroup" aria-label="Time range">{TIMELINE_HOURS.map((option) => <button key={option} type="button" role="radio" aria-checked={hours === option} onClick={() => onHours(option)}>{option}h</button>)}</span>
      </div>
      <div className="mp-axis" role="columnheader" aria-label="Working hours from now">
        {ticks.map((tick) => <span key={tick.label} style={{ left: `${tick.left}%` }}><b>{tick.label}</b><em className="num">{tick.clock}</em></span>)}
      </div>
    </div>
    {lane && <div className="mp-trow mp-lane" role="row">
      <div className="mp-tl-l" role="cell"><b>{code} schedule</b><span>{laneNote}</span></div>
      <div className="mp-track" role="cell">{lane.filter((block) => block.start < range).map((block, index) =>
        <i key={block.key} className={`mp-lblk s-${block.state}${index % 2 ? ' alt' : ''}`} style={box(block.start, block.end)} title={`${block.partNo} · ${STATE_LABEL[block.state]} · ${hm(block.end - block.start)} hr`}>{block.partNo.slice(5)}</i>)}</div>
    </div>}
    {rows.map((row, index) => {
      const { job } = row, draggable = canDrag(row), segments = timelineOf(row)
      const slot = segments.find((segment) => segment.kind === 'slot')
      const later = slot && slot.start >= range ? slot.start : undefined
      return <div key={row.key} data-row data-key={row.key} {...(draggable ? { 'data-drag': '' } : {})} role="row" tabIndex={0}
        className={`mp-trow c-${row.cls}${row === current ? ' is-cur' : ''}${focusKey === row.key ? ' is-focus' : ''}`} style={{ '--i': Math.min(index, 14) } as CSSProperties}
        aria-label={`${job.partNo}, OP ${job.index + 1}, ${row.cls === 'done' ? 'done here' : slot ? `starts here in ${hm(slot.start)} hours` : job.blocker ?? 'not planned'}`}
        onClick={() => onOpen(row.key)} onFocus={() => onFocusRow(row.key)} onKeyDown={rowKeys(onOpen, row.key)}>
        <RowGrip row={row} draggable={draggable} />
        <div className="mp-tl-l" role="cell"><b className="num">{job.partNo}</b><span title={`${job.partName} · ${job.pieces} pcs · OP ${job.index + 1}`}>{job.partName} · {job.pieces} pcs · OP {job.index + 1}</span></div>
        <div className="mp-track" role="cell">
          {row.cls === 'done' && <span className="mp-tl-done">Done on this machine</span>}
          {segments.map((segment, part) => {
            if (segment.kind === 'blocked') return <i key={part} className="mp-tseg blk">{segment.text}</i>
            if (segment.kind === 'arrive') return segment.at < range ? <i key={part} className="mp-tarr" style={{ left: `${pct(segment.at)}%` }} title={`A piece reaches ${code} in ${hm(segment.at)} hr`} /> : null
            if (segment.start >= range) return null
            if (segment.kind === 'gap') return <i key={part} className="mp-tseg gap" style={box(segment.start, segment.end)} title={`Waits ${hm(segment.end - segment.start)} hr for ${code}`} />
            if (segment.kind === 'up') return <i key={part} className={`mp-tseg up s-${segment.state}`} style={box(segment.start, segment.end)}
              title={`OP ${segment.op.index + 1} · ${segment.op.machineId ? codeOf(segment.op.machineId) : 'No machine'} · ${STATE_LABEL[segment.state]} · ${hm(segment.end - segment.start)} hr`} />
            return <i key={part} className={`mp-tseg slot s-${segment.state}`} style={box(segment.start, segment.end)} title={`On ${code} · ${hm(segment.end - segment.start)} hr`}><span className="num">{hm(segment.end - segment.start)}</span></i>
          })}
          {later !== undefined && <span className="mp-tl-later num">Starts in {hm(later)} hr →</span>}
        </div>
      </div>
    })}
  </div>
}
