import { useEffect, useState } from 'react'
import { I } from '../../shared/ui/icons'
import type { PlannedJob } from './machine-plan-api'
import { boxState, hm, hms, shortSpan, STATE_LABEL, type SheetRow } from './machine-sheet'

/**
 * Seconds left and over the estimate for work on a machine. The server supplies them at `asOf`; only the display
 * advances between plan refreshes, and only while the work runs.
 */
export function useWorkClock(job: PlannedJob, asOf?: string) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    setElapsed(0)
    if (job.status !== 'Running') return
    const received = performance.now()
    const timer = window.setInterval(() => setElapsed((performance.now() - received) / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [job.key, job.status, job.workedSeconds, job.remainingMinutes, asOf])
  const worked = (job.workedSeconds ?? job.actualMinutes * 60) + elapsed
  const left = job.overrun ? 0 : Math.max(0, job.remainingMinutes * 60 - elapsed)
  const over = job.overrun ? Math.max(0, worked - job.estimateMinutes * 60) : Math.max(0, elapsed - job.remainingMinutes * 60)
  return { left, over, worked, share: job.estimateMinutes ? Math.min(1, left / (job.estimateMinutes * 60)) : 0 }
}

function LiveBox({ op, className, title, asOf }: { op: PlannedJob; className: string; title: string; asOf?: string }) {
  const clock = useWorkClock(op, asOf)
  return <div className={`${className}${clock.over > 0 ? ' is-over' : ''}`} title={title} aria-hidden="true">
    <span className="in"><i className="fill" style={{ clipPath: `inset(0 ${(100 - clock.share * 100).toFixed(2)}% 0 0)` }} /></span>
    {className.includes('is-act') && <i className="glow" aria-hidden="true" />}
    {op.status === 'Paused' && <I.pause size={13} aria-hidden="true" />}<span className="t num">{hms(clock.left)}</span>
    {clock.over > 0 && <b className="ovb num">+{shortSpan(clock.over)}</b>}
  </div>
}

/** One box per operation of the part (`ops` columns, empty ones dashed): colour is its state, the text its hours; this machine's operation is ringed. */
export function OpStrip({ row, ops = 5, asOf, codeOf }: { row: SheetRow; ops?: number; asOf?: string; codeOf: (machineId?: string) => string }) {
  const { job, now, route } = row
  const bracket = now && now.index < job.index && (row.cls === 'upstream' || row.cls === 'blocked')
  const summary = route.map((op) => `OP ${op.index + 1} ${op.machineId ? codeOf(op.machineId) : 'no machine'} ${STATE_LABEL[boxState(op)]}${op.key === job.key ? ' (this machine)' : ''}`).join(', ')
  return <div className="mp-strip" role="group" aria-label={summary}>
    {Array.from({ length: Math.max(ops, route.length) }, (_, index) => {
      const op = route[index]
      if (!op) return <div key={`ghost-${index}`} className="mp-box s-ghost" aria-hidden="true" />
      const state = boxState(op)
      const className = `mp-box s-${state}${op.key === job.key ? ' is-mc' : ''}${op.key === now?.key ? ' is-act' : ''}`
      const title = `OP ${index + 1} · ${op.type} · ${op.machineId ? codeOf(op.machineId) : 'No machine'} · ${op.machinistName ?? 'No machinist'}\n${STATE_LABEL[state]}${op.blocker && state === 'blocked' ? ` · ${op.blocker}` : ''}\n${hm(op.unitMinutes)} × ${op.pieces} pcs = ${hm(op.estimateMinutes)} hr`
      if (state === 'running' || state === 'paused') return <LiveBox key={op.key} op={op} className={className} title={title} asOf={asOf} />
      return <div key={op.key} className={className} title={title} aria-hidden="true">
        <span className="in" />
        {op.key === now?.key && <i className="glow" aria-hidden="true" />}
        {state === 'finished' && <I.check size={13} aria-hidden="true" />}<span className="t num">{op.estimateMinutes ? hm(state === 'finished' ? op.actualMinutes : op.remainingMinutes) : '—'}</span>
      </div>
    })}
    {bracket && <div className={`mp-link${row.cls === 'blocked' ? ' blk' : ''}`} style={{ gridColumn: `${now!.index + 1} / ${job.index + 2}`, ['--n' as string]: job.index - now!.index + 1 }}>
      <i className="ln" /><span className="lb num">{row.cls === 'blocked' ? 'Blocked' : `${hm(job.arriveMinutes)} hr`}</span>
    </div>}
  </div>
}
