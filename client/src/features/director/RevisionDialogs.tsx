import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Ban, Check, FileStack, Mail, Repeat2, X } from 'lucide-react'
import { cleanText, LIMITS, reasonIssue, textIssue } from '../../domain/input-rules'
import { approveRevision, previewRevision, rejectRevision, type RevisionEmail, type RevisionRequest } from '../../lib/revisions-api'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { choiceKey, decisionsOf, droppedCad, effectOf, OUTCOME_LABEL, type RevisionChoices } from './revision-effects'

const EMAIL_TITLE = { REVISION: 'Revised drawing', CANCEL: 'Order cancellation', WITHDRAW: 'RFQ withdrawal' } as const
const FIELD_ERROR = 'text-[11.5px] font-semibold text-danger-ink'
const failure = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const noteIssue = (note: string) => textIssue('Note to the vendor', note, { max: LIMITS.note })

/** The last step before approval: every effect, and each email exactly as the vendor will read it. */
export function ApproveDialog({ request, choices: initial, onClose, onDone }: { request: RevisionRequest; choices: RevisionChoices; onClose: () => void; onDone: (emails: { dispatchId: string; status: string; error?: string }[]) => void }) {
  const id = useId()
  const orders = request.orders ?? []
  const [choices, setChoices] = useState(initial)
  const [emails, setEmails] = useState<RevisionEmail[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const modal = useModal(onClose, busy)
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
  return <dialog {...modal} aria-modal="true" aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[720px]`}>
    <div className={tw('qr-dialog-head')}>
      <div className="min-w-0"><small>REV {request.rev}</small><h2 id={`${id}-title`}>Review and approve</h2><p>{request.partNo} · {request.partName}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} noValidate onSubmit={(event) => void submit(event)}>
      <ul className={tw('qr-outcomes')} aria-label="What happens">
        <li className={tw('qr-outcome')}><span className="bg-accent-soft text-accent"><FileStack size={16} aria-hidden="true" /></span><p className="min-w-0 break-words">Rev {request.rev} replaces Rev {request.rev - 1}.{cad.length > 0 && ` The old ${cad.join(' and ')} ${cad.length > 1 ? 'are' : 'is'} removed and the Designer uploads ${cad.length > 1 ? 'new ones' : 'a new one'}.`}</p></li>
        {orders.map((order) => {
          const choice = choices[choiceKey(order)]
          const reorder = choice?.outcome === 'reorder'
          return <li key={order.orderCode} className={tw('qr-outcome')}><span className={reorder ? 'bg-warning-soft text-warning-ink' : 'bg-positive-soft text-positive-ink'}>{reorder ? <Repeat2 size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}</span>
            <p className="min-w-0 break-words"><b className="font-extrabold">{order.label} · {OUTCOME_LABEL[choice?.outcome ?? 'auto']}</b><br /><span className="text-[12.5px] text-ink-soft">{choice ? effectOf(order, choice.outcome) : order.detail}</span></p></li>
        })}
      </ul>
      {previewError ? <p role="alert" className={tw('q-error')}>{previewError}</p>
        : !emails ? <p role="status" className="m-0 text-[12.5px] font-semibold text-muted">Preparing the email previews…</p>
        : emails.length === 0 ? <p className={tw('qr-lock-note')}><Mail size={15} aria-hidden="true" />No vendor is emailed.</p>
        : null}
      {emails && orders.filter((order) => emails.some((email) => email.orderCode === order.orderCode)).map((order) => {
        const key = choiceKey(order), choice = choices[key]
        if (!choice) return null
        const problem = cleanText(choice.note) ? noteIssue(choice.note) : undefined
        return <section key={order.orderCode} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border border-line p-3.5" aria-label={`Emails for ${order.label}`}>
          <label className={tw('q-field')}><span>Note to the vendor · {order.label} (optional)</span>
            <textarea className={tw('q-textarea')} maxLength={LIMITS.note} value={choice.note} disabled={busy} aria-invalid={!!problem} aria-describedby={problem ? `${id}-${order.orderCode}-note` : undefined} onChange={(event) => setChoices((old) => ({ ...old, [key]: { ...choice, note: event.target.value } }))} />
            {problem && <small id={`${id}-${order.orderCode}-note`} className={FIELD_ERROR}>{problem}</small>}
          </label>
          {emails.filter((email) => email.orderCode === order.orderCode).map((email, index) => <details key={`${email.vendorName}-${index}`} className={`${tw('qr-details')} min-w-0 [&>div]:grid-cols-[minmax(0,1fr)]`} open={emails.length === 1 || undefined}>
            <summary><ArrowRight size={14} className="shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{EMAIL_TITLE[email.kind]} to {email.vendorName}{email.poNumber ? ` · ${email.poNumber}` : ''}</span></summary>
            <div className={`${tw('vo-preview')} min-w-0`}><p title={email.subject}>{email.subject}</p><iframe title={`Email to ${email.vendorName}`} sandbox="" srcDoc={email.html} /></div>
          </details>)}
        </section>
      })}
      {error && <p role="alert" className={tw('q-error')}>{error}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Back</button>
        <button type="submit" className={tw('button button-primary q-touch')} disabled={busy || !emails || noteProblem || !!previewError}><BusyIcon busy={busy} icon={Check} />{busy ? 'Approving…' : emails?.length ? `Approve and send ${emails.length} ${emails.length === 1 ? 'email' : 'emails'}` : `Approve Rev ${request.rev}`}</button>
      </div>
    </form>
  </dialog>
}

export function RejectDialog({ request, onClose, onDone }: { request: RevisionRequest; onClose: () => void; onDone: () => void }) {
  const id = useId()
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const modal = useModal(onClose, busy, field)
  const problem = reasonIssue(reason)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (busy || problem) return
    setBusy(true); setError('')
    try { await rejectRevision(request.id, reason.trim()); onDone() }
    catch (failed) { setError(failure(failed, 'Could not reject the revision.')); setBusy(false) }
  }
  return <dialog {...modal} aria-modal="true" aria-labelledby={`${id}-title`} className={`${dialogClass} max-w-[500px]`}>
    <div className={tw('qr-dialog-head')}>
      <div className="min-w-0"><small>REV {request.rev}</small><h2 id={`${id}-title`}>Reject revision</h2><p>{request.partNo} · {request.partName}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} noValidate onSubmit={(event) => void submit(event)}>
      <p className={tw('qr-warn')}>The current drawing stays and the uploaded files are deleted.</p>
      <label className={tw('q-field')}><span>Reason for the Designer</span>
        <textarea ref={field} className={tw('q-textarea')} rows={3} maxLength={LIMITS.reason} value={reason} disabled={busy} aria-invalid={checked && !!problem} aria-describedby={checked && problem ? `${id}-error` : undefined} onChange={(event) => { setReason(event.target.value); setError('') }} />
        {checked && problem && <small id={`${id}-error`} className={FIELD_ERROR}>{problem}</small>}
      </label>
      {error && <p role="alert" className={tw('q-error')}>{error}</p>}
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className={`${tw('button q-touch')} border border-line bg-danger-soft text-danger-ink`} disabled={busy}><BusyIcon busy={busy} icon={Ban} />{busy ? 'Rejecting…' : 'Reject revision'}</button>
      </div>
    </form>
  </dialog>
}
