import type { CSSProperties } from 'react'
import { I } from '../../shared/ui/icons'
import { hm, laneOf, shortSpan, STATE_LABEL, timelineOf } from './machine-sheet'
import { enterClass, overSeconds, RowGrip, rowKeys, type SequenceViewProps } from './SheetView'
import { useRowFlip } from './useSequenceDrag'
import { afterWorkingMinutes, formatTick, type ShopCalendar } from './work-time'

export const TIMELINE_HOURS = [8, 24, 72] as const
export type TimelineHours = typeof TIMELINE_HOURS[number]

/**
 * Each part against working hours from now: the operations before it still to run, the moment a piece reaches this
 * machine (◆), the wait until it starts, and its slot here. The machine's own schedule runs along the top.
 * Hours are working hours, so nights and closed days take no space; each column also gives its clock time.
 */
export function TimelineView({ rows, code, asOf, codeOf, focusKey, openKey, enter, rootRef, skipFlip, canDrag, onOpen, onFocusRow, hours, onHours, calendar, lane, laneNote }: SequenceViewProps & {
  hours: TimelineHours; onHours: (hours: TimelineHours) => void; calendar?: ShopCalendar
  /** The machine's schedule; absent for work with no machine. */
  lane?: ReturnType<typeof laneOf>; laneNote: string
}) {
  useRowFlip(rootRef, rows.map((row) => row.key).join('|'), skipFlip)
  // Eight columns for every range: by the hour, by 3 hours or by 9 hours.
  const range = hours * 60, step = hours <= 8 ? 1 : hours <= 24 ? 3 : 9, count = hours / step
  const origin = asOf ? new Date(asOf) : new Date()
  const ticks = Array.from({ length: count }, (_, index) => ({ label: index ? `+${index * step} hr` : 'Now',
    clock: calendar ? formatTick(afterWorkingMinutes(calendar, origin, index * step * 60)) : '' }))
  const pct = (minutes: number) => Math.max(0, Math.min(100, minutes / range * 100))
  const box = (start: number, end: number): CSSProperties => ({ left: `${pct(start).toFixed(2)}%`, width: `${Math.max(.4, pct(end) - pct(start)).toFixed(2)}%` })
  return <div ref={rootRef} className={`mp-tl${enterClass(enter)}`} style={{ '--n': count } as CSSProperties} role="table" aria-label={`Timeline of ${code}, next ${hours} working hours`}>
    <div className="mp-thead" role="row">
      <div className="mp-tl-r" role="columnheader"><span className="sr-only">Part</span>
        <span className="mp-seg sm" role="radiogroup" aria-label="Hours shown">{TIMELINE_HOURS.map((option) =>
          <button key={option} type="button" role="radio" aria-checked={hours === option} onClick={() => onHours(option)}>{option} hr</button>)}</span>
      </div>
      <div className="mp-axis" role="columnheader" aria-label="Working hours from now">
        {ticks.map((tick) => <span key={tick.label}><b className="num">{tick.label}</b>{tick.clock && <small className="num">{tick.clock}</small>}</span>)}
      </div>
    </div>
    {lane && <div className="mp-lane" role="row">
      <div className="mp-tl-l" role="rowheader"><b>{code} schedule</b><small>{laneNote}</small></div>
      <div className="mp-track" role="cell">{lane.filter((block) => block.start < range).map((block) =>
        <span key={block.key} className={`mp-lblk s-${block.state}`} style={box(block.start, block.end)} title={`${block.partName} · ${block.partNo} · ${STATE_LABEL[block.state]} · ${hm(block.end - block.start)} hr`}><b>{block.partName}</b></span>)}</div>
    </div>}
    {rows.map((row, index) => {
      const { job } = row, draggable = canDrag(row), segments = timelineOf(row)
      const slot = segments.find((segment) => segment.kind === 'slot')
      const later = slot && slot.start >= range ? slot.start : undefined
      // Over time only when the work running past its estimate is this operation, not one upstream.
      const over = row.now?.key === job.key ? overSeconds(row) : 0
      return <div key={row.key} data-row data-key={row.key} {...(draggable ? { 'data-drag': '' } : {})} role="row" tabIndex={0}
        className={`mp-trow c-${row.cls}${focusKey === row.key ? ' is-focus' : ''}${openKey === row.key ? ' is-open' : ''}`} style={{ '--i': Math.min(index, 14) } as CSSProperties}
        aria-label={`${job.partNo}, OP ${job.index + 1}, ${row.cls === 'done' ? 'done here' : over ? `${shortSpan(over)} over its estimate` : slot ? `starts here in ${hm(slot.start)} hours` : job.blocker ?? 'not planned'}`}
        onClick={() => onOpen(row.key)} onFocus={() => onFocusRow(row.key)} onKeyDown={rowKeys(onOpen, row.key)}>
        <div className="c-part" role="cell"><RowGrip row={row} draggable={draggable} /><b title={job.partName}>{job.partName}</b><small className="num">{job.partNo}, OP{job.index + 1}, {job.pieces} pcs</small></div>
        <div className="mp-track" role="cell">
          {row.cls === 'done' && <span className="mp-tl-done">Done on this machine</span>}
          {segments.map((segment, part) => {
            if (segment.kind === 'blocked') return <span key={part} className="mp-tseg blk">{segment.text}</span>
            if (segment.kind === 'arrive') return segment.at < range ? <i key={part} className="mp-tarr" style={{ left: `${pct(segment.at)}%` }} title={`A piece reaches ${code} in ${hm(segment.at)} hr`} /> : null
            if (segment.start >= range) return null
            if (segment.kind === 'gap') return <i key={part} className="mp-tseg gap" style={box(segment.start, segment.end)} title={`Waits ${hm(segment.end - segment.start)} hr for ${code}`} />
            if (segment.kind === 'up') return <i key={part} className={`mp-tseg up s-${segment.state}`} style={box(segment.start, segment.end)}
              title={`OP ${segment.op.index + 1} · ${segment.op.machineId ? codeOf(segment.op.machineId) : 'No machine'} · ${STATE_LABEL[segment.state]} · ${hm(segment.end - segment.start)} hr`} />
            if (over) return <span key={part} className="mp-tl-over" title={`It should be finished. It is still on ${code}`}><b className="num">{shortSpan(over)} over time</b></span>
            return <span key={part} className={`mp-tseg slot s-${segment.state}`} style={box(segment.start, segment.end)} title={`${segment.start ? `Starts in ${hm(segment.start)} hr` : 'Now'} · ${hm(segment.end - segment.start)} hr on ${code}`}><b className="num">{hm(segment.end - segment.start)}</b></span>
          })}
          {later !== undefined && <span className="mp-tl-later num">Starts in {hm(later)} hr<I.right size={13} aria-hidden="true" /></span>}
        </div>
      </div>
    })}
  </div>
}
