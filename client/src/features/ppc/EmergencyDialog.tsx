import { useState } from 'react'
import { OctagonX, Play } from 'lucide-react'
import { reasonIssue } from '../../domain/input-rules'
import { overrideWork, type MachinePlanView, type PlannedJob } from './machine-plan-api'
import { pieceLimit } from './machine-sheet'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, Quantity } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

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
  return <Window title={`${action} ${op} on ${code}?`} line={`${job.partNo} · ${job.partName} · for ${who}`} busy={busy} onClose={onClose}
    summary={action === 'Stop' && !pieceIssue ? `${pieces} of ${job.pieces} pieces will be recorded.` : undefined}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button kind={action === 'Start' ? 'main' : 'reject'} icon={action === 'Start' ? Play : OctagonX} busy={busy} busyLabel="Saving…" onClick={() => void save()}>{action === 'Start' ? 'Start job' : 'Stop job'}</Button>
    </>}>
    <p className="text-soft">{action === 'Start'
      ? `This ready job starts running now for ${who}. The machine and machinist must be free, and a piece must be ready.`
      : `Stops the job now and releases ${code} and ${who} for other work. Record the pieces already finished so the rest of the batch is planned correctly.`}</p>
    {action === 'Stop' && <Field label="Completed pieces" hint={`${job.completedPieces} already recorded, ${job.pieces} in the batch`} error={pieceIssue}>
      <Quantity min={job.completedPieces} max={limit} value={Number.isNaN(pieces) ? '' : pieces} onChange={(event) => setPieces(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
    </Field>}
    <Field label="Reason" optional={action === 'Start'} hint={action === 'Start' ? 'If supplied, saved in the part history with your name.' : 'Saved in the part history with your name.'} error={checked && reasonProblem}>
      <textarea rows={2} maxLength={500} value={reason} placeholder={action === 'Start' ? 'Optional note about this start' : 'e.g. Spindle alarm on the machine'} onChange={(event) => setReason(event.target.value)} onBlur={() => reason && setChecked(true)} />
    </Field>
    {error && <Message>{error}</Message>}
  </Window>
}
