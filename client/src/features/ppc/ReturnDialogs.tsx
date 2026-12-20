import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useRef, useState, type FormEvent } from 'react'
import { dayLabel, validDay } from '../../domain/days'
import { dueDayIssue, LIMITS, reasonIssue, todayIst } from '../../domain/input-rules'
import { pcs, pieces, type ConfirmItem, type ReworkItem } from '../../domain/quality'
import type { ReturnStatus } from '../../domain/types'
import { InspectorStamp } from './ReturnDetails'
import { DateInput } from '../../shared/ui/DateInput'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Mark } from '../../shared/ui/Status'

const message = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
/** The calendar offers today to three years ahead, the days the server takes for a return date that is set or changed. */
const dueBounds = () => { const today = todayIst(); return { min: today, max: plusDays(today, LIMITS.daysAhead) } }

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

  return <Window id="confirm-return" title={`${part.partNo} · Round ${lot.round}`} line={`${part.partName} · ${pieces(lot.qty)} inspected`} busy={busy} initialFocus={rework ? dateField : undefined} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary="Once confirmed, Quality can no longer change this verdict."
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!ready} busy={busy} busyLabel="Confirming…">Confirm verdict</Button></>}>
    <InspectorStamp verdict={lot.verdict!} />
    <ul className="pn-rows" aria-label="What happens">
      {outcome.map((line) => <li key={line.kind}><Mark signal={line.kind === 'rework' ? 'rework' : 'problem'} /><div>{line.text}</div></li>)}
      {!inHouse && <li><Mark signal="idle" /><div>No email is sent to the vendor.</div></li>}
    </ul>
    {rework && <Field className="max-w-[280px]" label={inHouse ? 'Machined again by' : 'Rework expected back on'} error={dateProblem}>
      <DateInput ref={dateField} required disabled={busy} {...dueBounds()} value={expectedDate} onChange={(event) => { setExpectedDate(event.target.value); setError('') }} />
    </Field>}
    <PersistentMessage scope={`ppc-return-confirm-${lot.id}`} text={error} onDismiss={() => setError('')} />
  </Window>
}

/** Moving rework back from Received (marked by mistake, or the pieces did not come) needs a reason. */
export function ReworkReasonDialog({ item, status, onClose, onSubmit }: {
  item: ReworkItem; status: ReturnStatus; onClose: () => void; onSubmit: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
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

  return <Window id="rework-back" size="s" title={`Back to ${status}`} line={`${part.partNo} · ${pcs(batch.qty)} · ${batch.status} → ${status}`} busy={busy} initialFocus={field} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!reason.trim() || !!reasonProblem} busy={busy} busyLabel="Saving…">{`Move back to ${status}`}</Button></>}>
    {batch.status === 'Received' && <Message signal="todo" live={false}>The {pieces(batch.qty)} handed to Quality{returnLot ? ` as round ${returnLot.round}` : ''} are withdrawn.</Message>}
    <Field label="Reason" error={reasonProblem}><textarea ref={field} rows={3} maxLength={LIMITS.reason} required value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} /></Field>
    <PersistentMessage scope={`ppc-return-status-${part.id}`} text={error} onDismiss={() => setError('')} />
  </Window>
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

  return <Window id="rework-dates" size="s" title={expected ? 'Revise the return date' : 'Set the expected return date'} line={`${part.partNo} · ${pcs(batch.qty)} rework. ${expected ? `Expected back ${dayLabel(expected)}${revised ? `, revised to ${dayLabel(revised)}` : ''}.` : 'No return date recorded yet.'}`} busy={busy} initialFocus={field} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!ready} busy={busy} busyLabel="Saving…">{expected ? 'Save revised date' : 'Save expected date'}</Button></>}>
    <Field label={expected ? 'Revised date' : 'Expected back on'} error={dayProblem}>
      <DateInput ref={field} required disabled={busy} {...dueBounds()} value={day} onChange={(event) => { setDay(event.target.value); setError('') }} />
    </Field>
    {needsReason && <Field label="Reason" error={reasonProblem}><textarea rows={3} maxLength={LIMITS.reason} required disabled={busy} value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} /></Field>}
    <PersistentMessage scope={`ppc-return-date-${part.id}`} text={error} onDismiss={() => setError('')} />
  </Window>
}
