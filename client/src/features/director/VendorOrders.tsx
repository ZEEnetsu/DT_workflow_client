import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useLocation } from 'react-router'
import { Ban, ChevronDown, CircleAlert, Hand, History, MailCheck, MailQuestion, MailX, ReceiptText, RefreshCw, Send, UserCheck, X } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, shortDate, shortDateTime, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { cleanText, LIMITS, reasonIssue, textIssue } from '../../domain/input-rules'
import {
  cancelVendorOrder, dismissCancelRequest, previewCancellation, reconcileCancellationEmail, retryCancellationEmail, vendorOrders,
  type CancelKind, type CancelledOrder, type EmailPreview, type NoticeResult, type VendorOrderGroup, type VendorOrderLine, type VendorOrders as VendorOrdersData, type VendorOrderStage,
} from '../../lib/vendor-orders-api'

const STAGE_TONE: Record<VendorOrderStage, 'purple' | 'amber' | 'blue' | 'red' | 'green'> = { 'RFQ sent': 'purple', 'Winner chosen': 'amber', Ordered: 'blue', Delayed: 'red', Received: 'green' }
const KIND_LOOK: Record<CancelKind, { icon: typeof Send; tone: string; button: string; title: string; confirm: string; done: string }> = {
  PO: { icon: ReceiptText, tone: 'vo-kind-po', button: 'Cancel order', title: 'Cancel purchase order', confirm: 'Cancel order & email vendor', done: 'Order cancelled' },
  Winner: { icon: UserCheck, tone: 'vo-kind-winner', button: 'Cancel selection', title: 'Cancel the chosen vendor', confirm: 'Cancel selection', done: 'Selection cancelled' },
  RFQ: { icon: Send, tone: 'vo-kind-rfq', button: 'Withdraw RFQ', title: 'Withdraw the RFQ', confirm: 'Withdraw RFQ & email vendor', done: 'RFQ withdrawn' },
}
const SECTIONS = [['orders', 'Purchase orders'], ['chosen', 'Chosen, not ordered'], ['rfqs', 'Open RFQs']] as const
const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`
/** The server's check of the note that goes into the vendor's email, with its message. */
const noteIssue = (note: string) => textIssue('Note to the vendor', note, { max: LIMITS.note })
const failure =(error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

/** How the vendor's email went, in one line for the Director. */
function emailMessage(group: VendorOrderGroup, email?: NoticeResult) {
  if (!email) return `${group.vendorName} is no longer chosen. PPC, Quality and Assembly have been notified.`
  if (email.status === 'sent') return `${KIND_LOOK[group.kind].done}. ${group.vendorName} was emailed${email.to ? ` at ${email.to}` : ''}; PPC, Quality and Assembly have been notified.`
  if (email.status === 'uncertain') return `${KIND_LOOK[group.kind].done}, but delivery of the email to ${group.vendorName} is uncertain. Check the sending mailbox, then record it under Cancelled.`
  return `${KIND_LOOK[group.kind].done}, but the email to ${group.vendorName} did not go out${email.error ? `: ${email.error}` : ''}. Retry it under Cancelled.`
}

/**
 * Lines are ticked as they open (a PPC request ticks only its line); Received lines cannot be cancelled. The reason
 * stays internal; for a PO or RFQ the optional note goes into the vendor's email, previewed exactly as it will be sent.
 */
function CancelDialog({ code, group, only, onClose, onDone }: { code: string; group: VendorOrderGroup; only?: string; onClose: () => void; onDone: (result: VendorOrdersData & { email?: NoticeResult }) => void }) {
  const look = KIND_LOOK[group.kind]
  const emails = group.kind !== 'Winner'
  const [picked, setPicked] = useState(() => new Set(group.lines.filter((line) => line.action && (!only || line.partId === only)).map((line) => line.partId)))
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  // A field's message shows once the Director leaves it or tries to send.
  const [checked, setChecked] = useState({ reason: false, note: false })
  const [preview, setPreview] = useState<EmailPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const partIds = useMemo(() => group.lines.filter((line) => picked.has(line.partId)).map((line) => line.partId), [group.lines, picked])
  // The reason is optional; one that is written must still read as a reason.
  const reasonProblem = reason.trim() ? reasonIssue(reason) : undefined
  const noteProblem = emails ? noteIssue(note) : undefined
  useEffect(() => {
    // The preview shows the note as the vendor will read it, so it waits for a note the server accepts.
    if (!emails || !partIds.length || noteIssue(note)) { setPreview(null); return }
    let live = true
    const timer = window.setTimeout(() => {
      previewCancellation(code, { kind: group.kind, vendorCode: group.vendorCode, partIds, ...(cleanText(note) ? { note: note.trim() } : {}) })
        .then((value) => { if (live) { setPreview(value); setPreviewError('') } })
        .catch((reason) => { if (live) setPreviewError(failure(reason, 'Could not prepare the email preview.')) })
    }, 350)
    return () => { live = false; window.clearTimeout(timer) }
  }, [code, emails, group.kind, group.vendorCode, partIds, note])

  const toggle = (partId: string) => setPicked((current) => { const next = new Set(current); if (next.has(partId)) next.delete(partId); else next.add(partId); return next })
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !partIds.length) return
    setChecked({ reason: true, note: true })
    if (reasonProblem || noteProblem) return
    setBusy(true); setError('')
    try {
      const lines = group.lines.filter((line) => picked.has(line.partId)).map((line) => ({ partId: line.partId, revision: line.revision }))
      onDone(await cancelVendorOrder(code, { kind: group.kind, vendorCode: group.vendorCode, lines, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(emails && cleanText(note) ? { note: note.trim() } : {}) }))
    } catch (reason) { setError(failure(reason, 'Could not cancel.')); setBusy(false) }
  }

  return <dialog {...modal} aria-modal="true" aria-labelledby="vo-cancel-title" className={`${dialogClass} max-w-[680px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>{group.poNumber ?? group.vendorName.toUpperCase()}</small><h2 id="vo-cancel-title">{look.title}</h2><p>{group.vendorName}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <fieldset className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 border-0 p-0" aria-label="Parts to cancel">
        {group.lines.map((line) => <label key={line.partId} className={tw('vo-check')}>
          <input type="checkbox" checked={picked.has(line.partId)} disabled={!line.action || busy} onChange={() => toggle(line.partId)} />
          <span><strong className="block truncate text-ink">{line.partNo} · {line.partName}</strong><small className="text-muted">{pcs(line.quantity)}</small></span>
          <StatusBadge tone={STAGE_TONE[line.stage]}>{line.stage}</StatusBadge>
        </label>)}
      </fieldset>
      <label className={tw('q-field')}><span>Reason (optional, kept internal)</span>
        <textarea className={tw('q-textarea')} maxLength={LIMITS.reason} value={reason} disabled={busy} aria-invalid={checked.reason && !!reasonProblem} aria-describedby={checked.reason && reasonProblem ? 'vo-reason-error' : undefined}
          onChange={(event) => setReason(event.target.value)} onBlur={() => { if (reason.trim()) setChecked((old) => ({ ...old, reason: true })) }} />
        {checked.reason && reasonProblem && <small id="vo-reason-error" className="text-[11.5px] font-semibold text-danger-ink">{reasonProblem}</small>}
      </label>
      {emails && <label className={tw('q-field')}><span>Note to {group.vendorName} (optional)</span>
        <textarea className={tw('q-textarea')} maxLength={LIMITS.note} value={note} disabled={busy} aria-invalid={checked.note && !!noteProblem} aria-describedby={checked.note && noteProblem ? 'vo-note-error' : undefined}
          onChange={(event) => setNote(event.target.value)} onBlur={() => setChecked((old) => ({ ...old, note: true }))} />
        {checked.note && noteProblem && <small id="vo-note-error" className="text-[11.5px] font-semibold text-danger-ink">{noteProblem}</small>}
      </label>}
      {emails && partIds.length > 0 && <div className={tw('vo-preview')}>
        {noteProblem ? <p role="status" className="!font-semibold !text-muted">The email preview follows once the note can be sent.</p>
          : preview ? <><p title={preview.subject}>{preview.subject}</p><iframe title="Email preview" sandbox="" srcDoc={preview.html} /></> : previewError ? <p role="alert" className={tw('q-error')}>{previewError}</p> : <p role="status" className="!font-semibold !text-muted">Preparing the email preview…</p>}
      </div>}
      <PersistentMessage scope={`director-vendor-cancel-${code}-${group.vendorCode}-error`} text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Keep it</button>
        <button type="submit" className={tw('button button-primary q-touch')} disabled={busy || !partIds.length}><BusyIcon busy={busy} icon={Ban} />{busy ? 'Cancelling…' : look.confirm}</button>
      </div>
    </form>
  </dialog>
}

function EmailStatus({ entry, onSettled }: { entry: CancelledOrder; onSettled: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const email = entry.email
  if (!email) return null
  const act = async (run: () => Promise<NoticeResult>, done: (result: NoticeResult) => string) => {
    setBusy(true); setError('')
    try { onSettled(done(await run())) } catch (reason) { setError(failure(reason, 'Could not update the email.')) } finally { setBusy(false) }
  }
  const retry = () => act(() => retryCancellationEmail(email.dispatchId), (result) => result.status === 'sent' ? `${entry.vendorName} was emailed.` : `The email to ${entry.vendorName} still did not go out${result.error ? `: ${result.error}` : ''}.`)
  const review = (outcome: 'sent' | 'not-sent') => act(() => reconcileCancellationEmail(email.dispatchId, outcome), () => outcome === 'sent' ? 'Recorded as sent.' : 'Recorded as not sent. Retry when ready.')
  return <div className={tw('vo-email')}>
    {email.status === 'sent' && <span className="inline-flex items-center gap-1.5 text-positive-ink"><MailCheck size={14} />Vendor emailed</span>}
    {email.status === 'pending' && <span className="inline-flex items-center gap-1.5 text-muted"><MailQuestion size={14} />Email being sent</span>}
    {email.status === 'failed' && <>
      <span className="inline-flex items-center gap-1.5 text-danger-ink"><MailX size={14} />Email not sent</span>
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => void retry()}><BusyIcon busy={busy} icon={RefreshCw} size={13} />Retry</button>
    </>}
    {email.status === 'uncertain' && <>
      <span className="inline-flex items-center gap-1.5 text-warning-ink"><MailQuestion size={14} />Delivery uncertain · check the sending mailbox</span>
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => void review('sent')}>It was sent</button>
      <button type="button" className={tw('button button-ghost')} disabled={busy} onClick={() => void review('not-sent')}>Not sent</button>
    </>}
    <PersistentMessage scope={`director-vendor-email-${email.dispatchId}-error`} text={error} onDismiss={() => setError('')} className="basis-full text-danger-ink" />
  </div>
}

function LineRow({ line, target, onCancel, onDismiss, busy }: { line: VendorOrderLine; target: boolean; onCancel: () => void; onDismiss: () => void; busy: boolean }) {
  return <li id={target ? 'vo-target' : undefined} className={tw('vo-line')} data-request={!!line.cancelRequest} data-highlight={target}>
    <span className={tw('vo-part')}><small>{line.partNo}</small><strong>{line.partName}</strong></span>
    <b>{pcs(line.quantity)}</b>
    <span><StatusBadge tone={STAGE_TONE[line.stage]}>{line.stage}</StatusBadge></span>
    <time dateTime={line.due}>{line.due ? `Due ${shortDate(line.due)}` : ''}</time>
    {line.cancelRequest && <div className={tw('vo-request')}>
      <Hand size={15} aria-hidden="true" />
      <p>PPC asks to cancel: <b>“{line.cancelRequest.reason}”</b> · {line.cancelRequest.by}, {shortDate(line.cancelRequest.at)}</p>
      {/* ml-auto keeps both buttons, Approve last, at the right edge when they wrap below the request on a phone. */}
      <button type="button" className={`${tw('button button-ghost')} ml-auto`} disabled={busy} onClick={onDismiss}>Dismiss</button>
      {line.action && <button type="button" className={tw('button button-primary')} disabled={busy} onClick={onCancel}>Approve cancellation</button>}
    </div>}
  </li>
}

/**
 * The Director's view of every vendor holding work on this order: purchase orders, vendors chosen but not ordered
 * yet and open RFQs, each with its parts. The Director cancels from here (or declines PPC's request), and cancelled
 * work stays listed, folded away, with how its email went. `?line=<partId>` scrolls to that part's line.
 */
export function VendorOrders({ code, onChanged }: { code: string; onChanged?: () => void }) {
  const location = useLocation()
  const [cancelling, setCancelling] = useState<{ group: VendorOrderGroup; only?: string } | null>(null)
  const orders = useLiveQuery(() => vendorOrders(code), { busy: !!cancelling })
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const data = orders.data
  const wanted = new URLSearchParams(location.search).get('line')
  const groups = data ? SECTIONS.flatMap(([key]) => data[key]) : []
  // The requested line, preferring the group that carries PPC's request.
  const target = wanted ? (groups.find((group) => group.lines.some((line) => line.partId === wanted && line.cancelRequest)) ?? groups.find((group) => group.lines.some((line) => line.partId === wanted))) : undefined
  useEffect(() => {
    if (target) document.getElementById('vo-target')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [target?.kind, target?.vendorCode, wanted])
  const open = groups.reduce((sum, group) => sum + group.lines.filter((line) => line.action).length, 0)
  const requests = groups.reduce((sum, group) => sum + group.lines.filter((line) => line.cancelRequest).length, 0)

  const settled = (text: string) => { setMessage({ tone: 'ok', text }); void orders.refresh(); onChanged?.() }
  const dismiss = async (partId: string) => {
    setBusy(true); setMessage(null)
    try { const next = await dismissCancelRequest(code, partId); orders.replace(() => next); setMessage({ tone: 'ok', text: 'Request declined. PPC has been told the order stays.' }); onChanged?.() }
    catch (reason) { setMessage({ tone: 'error', text: failure(reason, 'Could not decline the request.') }) }
    finally { setBusy(false) }
  }

  return <section className={tw('vo-panel')} aria-labelledby="vendor-orders-title">
    <div className={tw('vo-head')}>
      <h2 id="vendor-orders-title">Vendor orders<span className={tw('count-chip')}>{open}</span></h2>
      {requests > 0 && <span className={tw('vo-request-chip')}><Hand size={13} aria-hidden="true" /><b>{requests}</b>{requests === 1 ? 'cancellation request' : 'cancellation requests'}</span>}
    </div>
    <div className={tw('vo-body')}>
      <PersistentMessage scope={`director-vendor-orders-${code}-notice`} text={message?.text} kind={message?.tone === 'error' ? 'error' : 'success'} onDismiss={() => setMessage(null)} />
      {!data
        ? orders.error
          ? <div className="grid justify-items-start gap-3"><p role="alert" className={tw('q-error')}>{orders.error}</p><button type="button" className={tw('button button-secondary q-touch')} onClick={() => void orders.refresh()}><RefreshCw size={15} aria-hidden="true" />Try again</button></div>
          : <div className="grid gap-3" role="status" aria-label="Loading vendor orders">{Array.from({ length: 2 }, (_, index) => <span key={index} className="block h-14 animate-pulse rounded-xl bg-surface-soft motion-reduce:animate-none" />)}</div>
        : <>
          {!groups.length && !data.cancelled.length && <p className={tw('q-empty')}>No RFQs or purchase orders on this order yet.</p>}
          {SECTIONS.map(([key, title]) => data[key].length > 0 && <div key={key} className={tw('vo-section')}>
            <h3>{title}</h3>
            {data[key].map((group) => {
              const look = KIND_LOOK[group.kind]
              const Icon = look.icon
              return <article key={`${group.kind}:${group.vendorCode}:${group.poNumber ?? ''}`} className={tw('vo-group')} aria-label={`${group.poNumber ?? look.title} ${group.vendorName}`}>
                <header className={tw('vo-group-head')}>
                  <span className={`${tw('vo-kind')} ${tw(look.tone)}`} aria-hidden="true"><Icon size={16} /></span>
                  <span className={tw('vo-group-title')}><strong>{group.kind === 'PO' ? group.poNumber ?? 'Purchase order' : group.vendorName}</strong>{group.kind === 'PO' && <small>{group.vendorName}{group.orderDate ? ` · ordered ${shortDate(group.orderDate)}` : ''}</small>}</span>
                  {group.lines.some((line) => line.action) && <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => { setMessage(null); setCancelling({ group }) }}><Ban size={14} />{look.button}</button>}
                </header>
                <ul className={tw('vo-lines')}>{group.lines.map((line) => <LineRow key={line.partId} line={line} busy={busy}
                  target={target === group && line.partId === wanted}
                  onCancel={() => { setMessage(null); setCancelling({ group, only: line.partId }) }} onDismiss={() => void dismiss(line.partId)} />)}</ul>
              </article>
            })}
          </div>)}
          {data.cancelled.length > 0 && <details className={tw('vo-cancelled')} open={data.cancelled.some((entry) => entry.email?.status === 'failed' || entry.email?.status === 'uncertain') || undefined}>
            <summary><History size={15} aria-hidden="true" />Cancelled<span className={tw('count-chip')}>{data.cancelled.length}</span><ChevronDown size={15} aria-hidden="true" /></summary>
            {data.cancelled.map((entry) => <div key={entry.id} className={tw('vo-cancel-entry')}>
              <div className={tw('vo-cancel-top')}><StatusBadge tone="red">{KIND_LOOK[entry.kind].done}</StatusBadge><strong>{entry.poNumber ?? entry.vendorName}</strong><small>{entry.poNumber ? `${entry.vendorName} · ` : ''}{entry.by} · {shortDateTime(entry.at)}</small></div>
              <p className="flex items-start gap-1.5"><CircleAlert size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />{entry.reason || <span className="text-muted">No reason given</span>}</p>
              {entry.note && <p className={tw('vo-quote')}>“{entry.note}”</p>}
              <p className="text-muted">{entry.lines.map((line) => `${line.partNo} (${pcs(line.quantity)})`).join(', ')}</p>
              <EmailStatus entry={entry} onSettled={settled} />
            </div>)}
          </details>}
        </>}
    </div>
    {cancelling && <CancelDialog code={code} group={cancelling.group} only={cancelling.only} onClose={() => setCancelling(null)}
      onDone={(result) => { const { email, ...next } = result; orders.replace(() => next); setCancelling(null); setMessage({ tone: email && email.status !== 'sent' ? 'error' : 'ok', text: emailMessage(cancelling.group, email) }); onChanged?.() }} />}
  </section>
}
