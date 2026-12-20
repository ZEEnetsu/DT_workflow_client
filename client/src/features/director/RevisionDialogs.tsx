import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Ban, ChevronDown } from 'lucide-react'
import { cleanText, LIMITS, reasonIssue, textIssue } from '../../domain/input-rules'
import { approveRevision, previewRevision, rejectRevision, type RevisionEmail, type RevisionRequest } from '../../lib/revisions-api'
import { choiceKey, decisionsOf, droppedCad, effectOf, OUTCOME_LABEL, type RevisionChoices } from './revision-effects'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field } from '../../shared/ui/Field'
import { Message, Loading } from '../../shared/ui/Message'
import { Effects, Effect, MailPreview } from '../../shared/ui/Details'

const EMAIL_TITLE = { REVISION: 'Revised drawing', CANCEL: 'Order cancellation', WITHDRAW: 'RFQ withdrawal' } as const
const failure = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const noteIssue = (note: string) => textIssue('Note to the vendor', note, { max: LIMITS.note })

/** The last step before approval: every effect, and each email exactly as the vendor will read it. */
export function ApproveDialog({ request, choices: initial, onClose, onDone }: { request: RevisionRequest; choices: RevisionChoices; onClose: () => void; onDone: (emails: { dispatchId: string; status: string; error?: string }[]) => void }) {
  const orders = request.orders ?? []
  const [choices, setChoices] = useState(initial)
  const [emails, setEmails] = useState<RevisionEmail[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const cad = droppedCad(request)
  const noteProblem = orders.some((order) => noteIssue(choices[choiceKey(order)]?.note ?? ''))
  useEffect(() => {
    // The preview shows the notes as the vendor will read them, so it waits for notes the server accepts.
    if (noteProblem) return
    let live = true
    const timer = window.setTimeout(() => {
      previewRevision(request.id, decisionsOf(orders, choices))
        .then((result) => { if (live) { setEmails(result.emails); setPreviewError('') } })
        .catch((reason) => { if (live) setPreviewError(failure(reason, 'Could not prepare the email previews.')) })
    }, emails ? 350 : 0)
    return () => { live = false; window.clearTimeout(timer) }
  }, [choices, noteProblem])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || noteProblem || previewError || !emails) return
    setBusy(true); setError('')
    try { onDone((await approveRevision(request.id, decisionsOf(orders, choices))).emails) }
    catch (reason) { setError(failure(reason, 'Could not approve the revision.')); setBusy(false) }
  }
  return <Window size="l" title="Review and approve" line={`${request.partNo} · ${request.partName} · Rev ${request.rev}`} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}
    summary={emails?.length === 0 && 'No vendor is emailed.'}
    actions={<><Button disabled={busy} onClick={onClose}>Back</Button><Button type="submit" kind="approve" disabled={!emails || noteProblem || !!previewError} busy={busy} busyLabel="Approving…">{emails?.length ? `Approve and send ${emails.length} ${emails.length === 1 ? 'email' : 'emails'}` : `Approve Rev ${request.rev}`}</Button></>}>
    <Effects>
      <Effect signal="done">Rev {request.rev} replaces Rev {request.rev - 1}.{cad.length > 0 && ` The old ${cad.join(' and ')} ${cad.length > 1 ? 'are' : 'is'} removed and the Designer uploads ${cad.length > 1 ? 'new ones' : 'a new one'}.`}</Effect>
      {orders.map((order) => {
        const choice = choices[choiceKey(order)]
        return <Effect key={order.orderCode} signal={choice?.outcome === 'reorder' ? 'rework' : 'done'}><b>{order.label} · {OUTCOME_LABEL[choice?.outcome ?? 'auto']}</b><small>{choice ? effectOf(order, choice.outcome) : order.detail}</small></Effect>
      })}
    </Effects>
    {previewError ? <Message>{previewError}</Message> : !emails && <Loading label="Preparing the email previews…" rows={2} />}
    {emails && orders.filter((order) => emails.some((email) => email.orderCode === order.orderCode)).map((order) => {
      const key = choiceKey(order), choice = choices[key]
      if (!choice) return null
      const problem = cleanText(choice.note) ? noteIssue(choice.note) : undefined
      return <Group key={order.orderCode} label={`Emails for ${order.label}`}>
        <Field label={`Note to the vendor · ${order.label}`} optional error={problem}>
          <textarea maxLength={LIMITS.note} value={choice.note} disabled={busy} onChange={(event) => setChoices((old) => ({ ...old, [key]: { ...choice, note: event.target.value } }))} />
        </Field>
        {emails.filter((email) => email.orderCode === order.orderCode).map((email, index) => <details key={`${email.vendorName}-${index}`} className="ui-more" open={emails.length === 1 || undefined}>
          <summary><ChevronDown size={15} aria-hidden="true" /><span>{EMAIL_TITLE[email.kind]} to {email.vendorName}{email.poNumber ? ` · ${email.poNumber}` : ''}</span></summary>
          <MailPreview subject={email.subject} html={email.html} title={`Email to ${email.vendorName}`} />
        </details>)}
      </Group>
    })}
    {error && <Message>{error}</Message>}
  </Window>
}

export function RejectDialog({ request, onClose, onDone }: { request: RevisionRequest; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const problem = reasonIssue(reason)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (busy || problem) return
    setBusy(true); setError('')
    try { await rejectRevision(request.id, reason.trim()); onDone() }
    catch (failed) { setError(failure(failed, 'Could not reject the revision.')); setBusy(false) }
  }
  return <Window size="s" title="Reject revision" line={`${request.partNo} · ${request.partName} · Rev ${request.rev}`} busy={busy} initialFocus={field} onClose={onClose} onSubmit={(event) => void submit(event)}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="reject" icon={Ban} busy={busy} busyLabel="Rejecting…">Reject revision</Button></>}>
    <Message signal="todo" live={false}>The current drawing stays and the uploaded files are deleted.</Message>
    <Field label="Reason for the Designer" error={checked && problem}><textarea ref={field} rows={3} maxLength={LIMITS.reason} value={reason} disabled={busy} onChange={(event) => { setReason(event.target.value); setError('') }} /></Field>
    {error && <Message>{error}</Message>}
  </Window>
}
