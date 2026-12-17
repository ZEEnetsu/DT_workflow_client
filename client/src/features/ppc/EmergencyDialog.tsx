import { useId, useState } from 'react'
import { OctagonX, Play, X } from 'lucide-react'
import { reasonIssue } from '../../domain/input-rules'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { overrideWork, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { pieceLimit } from './machine-sheet'

/**
 * PPC starts or stops one job for its machinist in an emergency, such as when the shop-floor screen cannot be used.
 * The shop-floor rules still apply; the reason goes in the part's history with PPC's name.
 */
export function EmergencyDialog({ job, action, code, onClose, onDone }: {
  job: PlannedJob; action: 'Start' | 'Stop'; code: string; onClose: () => void; onDone: (view: MachinePlanView, message: string) => void
}) {
  const [pieces, setPieces] = useState(job.completedPieces)
  const [reason, setReason] = useState(''), [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const id = useId(), modal = useModal(onClose, busy)
  const op = `OP ${job.index + 1}`, who = job.machinistName ?? 'the machinist', limit = pieceLimit(job)
  const pieceIssue = action !== 'Stop' ? '' : !Number.isInteger(pieces) ? 'Enter a whole number of pieces.'
    : pieces < job.completedPieces ? `At least ${job.completedPieces} are already recorded.`
    : pieces > limit ? limit < job.pieces - 1 ? `Only ${limit} pieces have come through OP ${job.index} so far.` : 'A stop records fewer than the whole batch. The machinist finishes the batch on the shop floor.' : ''
  const reasonProblem = action === 'Stop' || reason.trim() ? reasonIssue(reason) ?? '' : ''
  const save = async () => {
    setChecked(true)
    if (pieceIssue || reasonProblem) return
    setBusy(true); setError('')
    try {
      const view = await overrideWork({ key: job.key, action, expectedStatus: job.status, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(action === 'Stop' ? { completedPieces: pieces } : {}) })
      onDone(view, `${action === 'Start' ? 'Start' : 'Emergency stop'} recorded for ${job.partNo} · ${op} on ${code}.`)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not record the emergency action.') } finally { setBusy(false) }
  }
  const showReason = checked && !!reasonProblem
  return <dialog {...modal} className={`${dialogClass} max-w-[540px]`} aria-labelledby={`${id}-title`}>
    <header className="flex items-start justify-between gap-3 border-b border-line pb-4">
      <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-danger-ink">{action === 'Start' ? 'Machine work' : 'Emergency override'}</p><h2 id={`${id}-title`} className="mt-1 text-xl font-bold">{action} {op} on {code}?</h2><p className="mt-1 text-sm text-muted">{job.partNo} · {job.partName} · for {who}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="grid gap-4 py-5">
      <p className="text-sm text-ink-soft">{action === 'Start'
        ? `This ready job starts running now for ${who}. The machine and machinist must be free, and a piece must be ready.`
        : `Stops the job now and releases ${code} and ${who} for other work. Record the pieces already finished so the rest of the batch is planned correctly.`}</p>
      {action === 'Stop' && <label className="block text-sm font-semibold">Completed pieces
        <input type="number" min={job.completedPieces} max={limit} inputMode="numeric" className={`${fieldClass} mt-1.5`} value={Number.isNaN(pieces) ? '' : pieces} aria-invalid={!!pieceIssue} aria-describedby={`${id}-pieces`}
          onChange={(event) => setPieces(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
        <span id={`${id}-pieces`} className={`mt-1 block text-xs ${pieceIssue ? 'font-semibold text-danger-ink' : 'text-muted'}`}>{pieceIssue || `${job.completedPieces} already recorded · ${job.pieces} in the batch`}</span>
      </label>}
      <label className="block text-sm font-semibold">Reason{action === 'Start' ? ' (optional)' : ''}
        <textarea rows={2} maxLength={500} className={`${fieldClass} mt-1.5 resize-y`} value={reason} placeholder={action === 'Start' ? 'Optional note about this start' : 'e.g. Spindle alarm on the machine'}
          aria-invalid={showReason} aria-describedby={`${id}-reason`} onChange={(event) => setReason(event.target.value)} onBlur={() => reason && setChecked(true)} />
        <span id={`${id}-reason`} className={`mt-1 block text-xs ${showReason ? 'font-semibold text-danger-ink' : 'text-muted'}`}>{showReason ? reasonProblem : action === 'Start' ? 'If supplied, saved in the part history with your name.' : 'Required and saved in the part history with your name.'}</span>
      </label>
      <p className="rounded-xl bg-surface-soft p-3 text-xs text-ink-soft">Review: PPC {action === 'Start' ? 'starts' : 'stops'} <b className="text-ink">{job.partNo} · {op}</b> on <b className="text-ink">{code}</b> for {who}{action === 'Stop' && !pieceIssue ? ` · ${pieces} of ${job.pieces} pieces recorded` : ''}.</p>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className={action === 'Start' ? tw('button button-primary') : `${tw('button')} border-transparent bg-danger-soft text-danger-ink hover:enabled:brightness-95`} disabled={busy} onClick={() => void save()}>
        {action === 'Start' ? <Play size={15} aria-hidden="true" /> : <OctagonX size={15} aria-hidden="true" />}{busy ? 'Saving…' : action === 'Start' ? 'Start job' : 'Stop job'}
      </button>
    </footer>
  </dialog>
}
