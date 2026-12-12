import { useId, useRef, type CSSProperties } from 'react'
import { ArrowDownUp, Lock, RotateCcw } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import type { MachinePlanView } from './machine-plan-api'
import { compareQueues, hm } from './machine-sheet'

function Delta({ minutes, partNo }: { minutes?: number; partNo: string }) {
  if (minutes === undefined) return <span className="dd eq">—</span>
  if (Math.abs(minutes) < 1) return <span className="dd eq">no change</span>
  const earlier = minutes < 0
  return <span className={`dd ${earlier ? 'up' : 'dn'} num`} aria-label={`${partNo} starts ${hm(Math.abs(minutes))} hours ${earlier ? 'earlier' : 'later'}`}>{earlier ? '−' : '+'}{hm(Math.abs(minutes))}</span>
}

/**
 * Review a proposed sequence before it is saved: the queue in its new order, each job's planned start, and how
 * much earlier or later that is. `kind` is a drag ("move") or putting the machine back on the automatic ranking.
 */
export function SequenceDialog({ kind, before, after, machineId, code, moved, busy, error, onCancel, onConfirm }: {
  kind: 'move' | 'reset'; before: MachinePlanView; after: MachinePlanView; machineId: string; code: string; moved?: string
  busy: boolean; error: string; onCancel: () => void; onConfirm: () => void
}) {
  const id = useId(), confirm = useRef<HTMLButtonElement>(null)
  const modal = useModal(onCancel, busy, confirm)
  const { current, lines, from, to, clears, blocked } = compareQueues(before, after, machineId, moved)
  const movedJob = lines.find((line) => line.moved)?.job
  const title = kind === 'move' ? `Change the sequence on ${code}?` : `Reset ${code} to the automatic ranking?`
  const summary = kind === 'move' && movedJob
    ? <><b>{movedJob.partNo}</b> · OP {movedJob.index + 1} moves from position {from} to {to}. Locking it keeps this order on {code}; new work still joins by the automatic ranking.</>
    : <>The saved sequence is removed. Waiting work goes back to the ranking: planned start, then priority, due day, arrival and remaining time.</>
  return <dialog {...modal} className={`${dialogClass} mp-dialog max-w-[620px] !overflow-hidden !p-0`} aria-labelledby={`${id}-title`} aria-describedby={`${id}-summary`}>
    <div className="flex max-h-[calc(90dvh-2px)] min-h-0 flex-col">
      <header className="mp-dlg-h">
        <span className="mp-dlg-ic" aria-hidden="true">{kind === 'move' ? <ArrowDownUp size={22} /> : <RotateCcw size={22} />}</span>
        <div className="min-w-0"><h2 id={`${id}-title`}>{title}</h2><p id={`${id}-summary`}>{summary}</p></div>
      </header>
      <div className="mp-dlg-b">
        {current.map((job) => <div key={job.key} className="mp-sq-now"><Lock size={12} aria-hidden="true" /><span>On the machine now: <b>{job.partNo}</b> · OP {job.index + 1} · stays first</span></div>)}
        <ol className="mp-sq-list" aria-label={`Waiting work on ${code} in the new order`}>
          {lines.map((line, index) => <li key={line.job.key} className={`mp-sq${line.moved ? ' moved' : ''}`} style={{ '--k': Math.min(index, 12) } as CSSProperties}>
            <span className="pos num">{line.position}</span>
            <div className="min-w-0">
              <b className="num">{line.job.partNo}{line.moved && <span className="mp-mvb">{to < from ? '▲' : '▼'} {Math.abs(to - from)}</span>}</b>
              <span className="nm">{line.job.partName} · OP {line.job.index + 1} · {line.job.pieces} pcs</span>
            </div>
            <span className="eta num">{line.start === undefined ? line.job.blocker ?? 'Blocked' : line.start === 0 ? 'starts now' : `starts in ${hm(line.start)} hr`}<small>{hm((line.job.setupMinutes ?? 0) + line.job.remainingMinutes)} hr on {code}</small></span>
            <Delta minutes={line.delta} partNo={line.job.partNo} />
          </li>)}
        </ol>
      </div>
      <p className="mp-dlg-note">Queue on {code} clears in <b className="num">{hm(clears.before)} hr</b> now, <b className="num">{hm(clears.after)} hr</b> after this change{blocked ? ' (blocked work not counted)' : ''}. Start times are working hours from now; each job starts once a piece reaches {code} and the machine and machinist are free.</p>
      {error && <p role="alert" className="mp-dlg-err">{error}</p>}
      <footer className="mp-dlg-f">
        <button type="button" className="mp-btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button ref={confirm} type="button" className="mp-btn pri" onClick={onConfirm} disabled={busy}>{kind === 'move' ? <Lock size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}{busy ? 'Saving…' : kind === 'move' ? 'Lock sequence' : 'Reset to automatic'}</button>
      </footer>
    </div>
  </dialog>
}
