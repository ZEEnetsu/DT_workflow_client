import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useRef, useState, type FormEvent } from 'react'
import { Ban, Hourglass, X } from 'lucide-react'
import { cancellable } from '../../domain/model'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import type { Part } from '../../domain/types'
import { requestCancellation } from '../../lib/workflow-api'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, shortDate, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { useAuth } from '../../state/auth'
import { useDemo } from '../../state/store'

const requestOf = (part: Part) => part.ppc.route === 'Vendor' ? part.ppc.vendor?.cancelRequest : undefined

/** PPC's open request to cancel the line, on the rows that list it; the tooltip says who asked and why. */
export function CancelRequestBadge({ part }: { part: Part }) {
  const request = requestOf(part)
  if (!request) return null
  return <span className="inline-flex" title={`${request.by} · ${shortDate(request.at)}: ${request.reason}`}><StatusBadge tone="amber">Cancellation requested</StatusBadge></span>
}

function CancelRequestDialog({ part, vendorName, onClose }: { part: Part; vendorName: string; onClose: () => void }) {
  const { refresh, notify } = useDemo()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The reason's own message shows once PPC tried to send, then follows each change.
  const [checked, setChecked] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const modal = useModal(onClose, busy, field)
  const poNumber = part.ppc.vendor?.poNumber
  const problem = reasonIssue(reason)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (busy || problem) return
    setBusy(true); setError('')
    try {
      await requestCancellation(part.id, reason.trim(), part.revision ?? 0)
      await refresh()
      notify('success', `Cancellation of ${part.partNo} requested. The Director has been notified.`)
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send the request.')
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-labelledby="cancel-request-title" className={`${dialogClass} max-w-[500px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>ONLY THE DIRECTOR CAN CANCEL</small><h2 id="cancel-request-title">Request cancellation</h2><p>{part.partNo} · {vendorName}{poNumber ? ` · ${poNumber}` : ''}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <label className={tw('q-field')}>
        <span>Reason</span>
        <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} required aria-invalid={checked && !!problem} aria-describedby={checked && problem ? 'cancel-request-reason-error' : undefined} value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} />
        {checked && problem && <span id="cancel-request-reason-error" className="text-[11px] leading-tight text-danger-ink">{problem}</span>}
      </label>
      <PersistentMessage scope="ppc-cancel-error" text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={tw('qr-action')} disabled={busy || !reason.trim()}><BusyIcon busy={busy} icon={Ban} />{busy ? 'Sending…' : 'Send request'}</button>
      </div>
    </form>
  </dialog>
}

/**
 * The part panel's one way to ask the Director to cancel a chosen vendor or open purchase order: the
 * request, once sent, stands in for the button until the Director acts or the parts are received.
 */
export function useCancelRequest(part: Part, vendorName: string) {
  const { state } = useDemo()
  const { has } = useAuth()
  const [asking, setAsking] = useState(false)
  const request = requestOf(part)
  const active = state.machines.some((machine) => machine.code === part.machineCode && machine.status === 'Active')
  const button = !request && active && cancellable(part) && has('parts.planning:write')
    ? <button className={tw('button button-secondary')} type="button" onClick={() => setAsking(true)}><Ban size={15} /> Request cancellation</button>
    : null
  const note = request
    ? <p className={tw('cancel-request-note')}><Hourglass size={15} aria-hidden="true" /><span><strong>Cancellation requested</strong> by {request.by} on {shortDate(request.at)}: {request.reason}</span></p>
    : null
  const dialog = asking ? <CancelRequestDialog part={part} vendorName={vendorName} onClose={() => setAsking(false)} /> : null
  return { button, note, dialog }
}
