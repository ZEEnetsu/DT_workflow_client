import { useRef, useState, type FormEvent } from 'react'
import { CheckCheck, Lock, MailX, RotateCcw, Undo2, Wrench, X } from 'lucide-react'
import { pcs, pieces, type ConfirmItem, type ReworkItem } from '../../domain/quality'
import type { ReturnStatus } from '../../domain/types'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { InspectorStamp } from './ReturnCard'

const message = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback

/**
 * PPC confirms Quality's verdict on a lot. The dialog spells out what happens to the returned pieces;
 * the counts are Quality's and cannot be changed here.
 */
export function ConfirmReturnDialog({ item, outcome, onClose, onConfirm }: {
  item: ConfirmItem; outcome: { kind: 'rework' | 'reject'; text: string }[]; onClose: () => void; onConfirm: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const { part, lot } = item

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await onConfirm()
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
      <p className={tw('qr-mail-note')}><MailX size={16} aria-hidden="true" />No email is sent to the vendor.</p>
      <p className={tw('qr-lock-note')}><Lock size={14} aria-hidden="true" />Once confirmed, Quality can no longer change this verdict.</p>
      {error && <p role="alert" className={tw('q-error')}>{error}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy}><BusyIcon busy={busy} icon={CheckCheck} />{busy ? 'Confirming…' : 'Confirm verdict'}</button>
      </div>
    </form>
  </dialog>
}

/** Moving rework back a step (a status entered by mistake, or a delivery that did not happen) needs a reason. */
export function ReworkReasonDialog({ item, status, onClose, onSubmit }: {
  item: ReworkItem; status: ReturnStatus; onClose: () => void; onSubmit: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const modal = useModal(onClose, busy, field)
  const { part, batch, returnLot } = item

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !reason.trim()) return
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
      {batch.status === 'Delivered' && <p className={tw('qr-warn')}>The {pieces(batch.qty)} handed to Quality{returnLot ? ` as round ${returnLot.round}` : ''} are withdrawn.</p>}
      <label className={tw('q-field')}>
        <span>Reason</span>
        <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={1000} required value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      {error && <p role="alert" className={tw('q-error')}>{error}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy || !reason.trim()}><BusyIcon busy={busy} icon={Undo2} />{busy ? 'Saving…' : `Move back to ${status}`}</button>
      </div>
    </form>
  </dialog>
}
