import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useRef, useState, type FormEvent } from 'react'
import { CalendarClock, CheckCheck, Lock, MailX, RotateCcw, Undo2, Wrench, X } from 'lucide-react'
import { dayLabel, validDay } from '../../domain/days'
import { dueDayIssue, LIMITS, reasonIssue, todayIst } from '../../domain/input-rules'
import { pcs, pieces, type ConfirmItem, type ReworkItem } from '../../domain/quality'
import type { ReturnStatus } from '../../domain/types'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { InspectorStamp } from './ReturnCard'

const message = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
/** The calendar offers today to three years ahead, the days the server takes for a return date that is set or changed. */
const dueBounds = () => { const today = todayIst(); return { min: today, max: plusDays(today, LIMITS.daysAhead) } }
const Problem = ({ id, text }: { id: string; text?: string }) => text ? <span id={id} className="text-[11px] leading-tight text-danger-ink">{text}</span> : null

/**
 * PPC confirms Quality's verdict on a lot. The dialog spells out what happens to the returned pieces and,
 * for rework, asks the day the vendor will send them back; the counts are Quality's and cannot be changed here.
 */
export function ConfirmReturnDialog({ item, outcome, onClose, onConfirm }: {
  item: ConfirmItem; outcome: { kind: 'rework' | 'reject'; text: string }[]; onClose: () => void; onConfirm: (expectedDate?: string) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const { part, lot } = item
  const inHouse = part.ppc.route === 'In-house'
  // In-house rejects are machined again, so they need a day too.
  const rework = (lot.verdict?.counts.rework ?? 0) > 0 || inHouse && (lot.verdict?.counts.reject ?? 0) > 0
  // The return day is required for rework, so the dialog opens with the cursor in it.
  const dateField = useRef<HTMLInputElement>(null)
  const modal = useModal(onClose, busy, rework ? dateField : undefined)
  const dateProblem = rework && expectedDate ? dueDayIssue(expectedDate, 'Expected return date') : undefined
  const ready = !rework || (!!expectedDate && !dateProblem)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ready) return
    setBusy(true); setError('')
    try {
      await onConfirm(rework ? expectedDate : undefined)
      onClose()
    } catch (failure) {
      setError(message(failure, 'Could not confirm this verdict.'))
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-labelledby="confirm-return-title" className={`${dialogClass} max-w-[580px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>CONFIRM QUALITY VERDICT</small><h2 id="confirm-return-title">{part.partNo} · Round {lot.round}</h2><p>{part.partName} · {pieces(lot.qty)} inspected</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <InspectorStamp verdict={lot.verdict!} />
      <ul className={tw('qr-outcomes')} aria-label="What happens">
        {outcome.map((line) => <li key={line.kind} className={tw('qr-outcome')}>
          <span className={tw(line.kind === 'rework' ? 'status-amber' : 'status-red')} aria-hidden="true">{line.kind === 'rework' ? <Wrench size={16} /> : <RotateCcw size={16} />}</span>
          <p>{line.text}</p>
        </li>)}
      </ul>
      {rework && <label className={tw('q-field')}>
        <span>{inHouse ? 'Machined again by' : 'Rework expected back on'}</span>
        <input ref={dateField} className={tw('q-input')} type="date" required disabled={busy} {...dueBounds()} aria-invalid={!!dateProblem} aria-describedby={dateProblem ? 'confirm-return-date-error' : undefined} value={expectedDate} onChange={(event) => { setExpectedDate(event.target.value); setError('') }} />
        <Problem id="confirm-return-date-error" text={dateProblem} />
      </label>}
      {!inHouse && <p className={tw('qr-mail-note')}><MailX size={16} aria-hidden="true" />No email is sent to the vendor.</p>}
      <p className={tw('qr-lock-note')}><Lock size={14} aria-hidden="true" />Once confirmed, Quality can no longer change this verdict.</p>
      <PersistentMessage scope={`ppc-return-confirm-${lot.id}`} text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy || !ready}><BusyIcon busy={busy} icon={CheckCheck} />{busy ? 'Confirming…' : 'Confirm verdict'}</button>
      </div>
    </form>
  </dialog>
}

/** Moving rework back from Received (marked by mistake, or the pieces did not come) needs a reason. */
export function ReworkReasonDialog({ item, status, onClose, onSubmit }: {
  item: ReworkItem; status: ReturnStatus; onClose: () => void; onSubmit: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const modal = useModal(onClose, busy, field)
  const { part, batch, returnLot } = item
  const reasonProblem = reason.trim() ? reasonIssue(reason) : undefined

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !reason.trim() || reasonProblem) return
    setBusy(true); setError('')
    try {
      await onSubmit(reason.trim())
      onClose()
    } catch (failure) {
      setError(message(failure, 'Could not move the rework back.'))
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-labelledby="rework-back-title" className={`${dialogClass} max-w-[500px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>MOVE REWORK BACK</small><h2 id="rework-back-title">Back to {status}</h2><p>{part.partNo} · {pcs(batch.qty)} · {batch.status} → {status}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      {batch.status === 'Received' && <p className={tw('qr-warn')}>The {pieces(batch.qty)} handed to Quality{returnLot ? ` as round ${returnLot.round}` : ''} are withdrawn.</p>}
      <label className={tw('q-field')}>
        <span>Reason</span>
        <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} required aria-invalid={!!reasonProblem} aria-describedby={reasonProblem ? 'rework-back-reason-error' : undefined} value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} />
        <Problem id="rework-back-reason-error" text={reasonProblem} />
      </label>
      <PersistentMessage scope={`ppc-return-status-${part.id}`} text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy || !reason.trim() || !!reasonProblem}><BusyIcon busy={busy} icon={Undo2} />{busy ? 'Saving…' : `Move back to ${status}`}</button>
      </div>
    </form>
  </dialog>
}

/**
 * The day reworked pieces are due back. Without an expected day (rework confirmed before return dates) PPC sets
 * one; otherwise it records the vendor's revised day and the expected one stays. Changing a recorded revised day needs a reason.
 */
export function ReworkDatesDialog({ item, onClose, onSubmit }: {
  item: ReworkItem; onClose: () => void; onSubmit: (dates: { expectedDate?: string; revisedDate?: string; reason?: string }) => Promise<void>
}) {
  const { part, batch } = item
  const expected = validDay(batch.expectedDate), revised = validDay(batch.revisedDate)
  const [day, setDay] = useState(revised ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const modal = useModal(onClose, busy, field)
  // Back on the expected day clears the revision.
  const changed = !!validDay(day) && (!expected || day !== (revised ?? expected))
  const needsReason = !!revised
  // Going back to the expected day clears the revision, whatever day that is.
  const dayProblem = changed && day !== expected ? dueDayIssue(day, expected ? 'Revised date' : 'Expected return date') : undefined
  const reasonProblem = needsReason && reason.trim() ? reasonIssue(reason) : undefined
  const ready = changed && !dayProblem && (!needsReason || (!!reason.trim() && !reasonProblem))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !ready) return
    setBusy(true); setError('')
    try {
      await onSubmit(expected ? { revisedDate: day, ...(needsReason ? { reason: reason.trim() } : {}) } : { expectedDate: day })
      onClose()
    } catch (failure) {
      setError(message(failure, 'Could not save the return date.'))
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-labelledby="rework-dates-title" className={`${dialogClass} max-w-[500px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>{expected ? 'REVISE RETURN DATE' : 'SET EXPECTED RETURN DATE'}</small><h2 id="rework-dates-title">{part.partNo} · {pcs(batch.qty)} rework</h2><p>{expected ? `Expected back ${dayLabel(expected)}${revised ? ` · revised to ${dayLabel(revised)}` : ''}` : 'No return date recorded yet'}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <label className={tw('q-field')}>
        <span>{expected ? 'Revised date' : 'Expected back on'}</span>
        <input ref={field} className={tw('q-input')} type="date" required disabled={busy} {...dueBounds()} aria-invalid={!!dayProblem} aria-describedby={dayProblem ? 'rework-dates-day-error' : undefined} value={day} onChange={(event) => { setDay(event.target.value); setError('') }} />
        <Problem id="rework-dates-day-error" text={dayProblem} />
      </label>
      {needsReason && <label className={tw('q-field')}>
        <span>Reason</span>
        <textarea className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} required disabled={busy} aria-invalid={!!reasonProblem} aria-describedby={reasonProblem ? 'rework-dates-reason-error' : undefined} value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} />
        <Problem id="rework-dates-reason-error" text={reasonProblem} />
      </label>}
      <PersistentMessage scope={`ppc-return-date-${part.id}`} text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy || !ready}><BusyIcon busy={busy} icon={CalendarClock} />{busy ? 'Saving…' : expected ? 'Save revised date' : 'Save expected date'}</button>
      </div>
    </form>
  </dialog>
}
