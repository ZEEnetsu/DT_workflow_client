import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useRef, useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import { cancellable } from '../../domain/model'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import type { Part } from '../../domain/types'
import { requestCancellation } from '../../lib/workflow-api'
import { shortDate, StatusBadge } from '../../shared/components/ui'
import { useAuth } from '../../state/auth'
import { useDemo } from '../../state/store'
import { Window } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import type { PartFlag } from '../../shared/ui/PartCell'

const requestOf = (part: Part) => part.ppc.route === 'Vendor' ? part.ppc.vendor?.cancelRequest : undefined

/** PPC's open request to cancel the line, on the rows that list it; the tooltip says who asked and why. */
export function cancelRequestFlag(part: Part): PartFlag | null {
  const request = requestOf(part)
  return request ? { label: 'Cancellation requested', signal: 'todo', title: `${request.by} · ${shortDate(request.at)}: ${request.reason}` } : null
}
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

  return <Window id="cancel-request" size="s" title="Request cancellation" line={`${part.partNo} · ${vendorName}${poNumber ? ` · ${poNumber}` : ''}`} busy={busy} initialFocus={field} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="main" disabled={!reason.trim()} busy={busy} busyLabel="Sending…">Send request</Button></>}>
    <Field label="Reason" hint="Only the Director can cancel. They get a notification with this reason." error={checked && problem}>
      <textarea ref={field} rows={3} maxLength={LIMITS.reason} required value={reason} onChange={(event) => { setReason(event.target.value); setError('') }} />
    </Field>
    <PersistentMessage scope="ppc-cancel-error" text={error} onDismiss={() => setError('')} />
  </Window>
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
    ? <Button icon={I.ban} onClick={() => setAsking(true)}>Request cancellation</Button>
    : null
  const note = request
    ? <Message signal="todo" live={false}><b>Cancellation requested</b> by {request.by} on {shortDate(request.at)}: {request.reason}</Message>
    : null
  const dialog = asking ? <CancelRequestDialog part={part} vendorName={vendorName} onClose={() => setAsking(false)} /> : null
  return { button, note, dialog }
}
