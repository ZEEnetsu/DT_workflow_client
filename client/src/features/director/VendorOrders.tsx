import { useEffect, useState } from 'react'
import { useNotify } from '../../state/store'
import { NoticeEmailStatus } from './NoticeEmail'
import { useLocation } from 'react-router'
import { I, type IconType } from '../../shared/ui/icons'
import { shortDate, shortDateTime, StatusBadge } from '../../shared/components/ui'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { CancelWindow } from '../register/CancelWindow'
import { pcs } from '../register/look'
import {
  cancelVendorOrder, declineCancelRequests, dismissCancelRequest, previewCancellation, vendorOrders,
  type CancelKind, type NoticeResult, type VendorOrderGroup, type VendorOrderLine, type VendorOrders as VendorOrdersData, type VendorOrderStage,
} from '../../lib/vendor-orders-api'

const STAGE_TONE: Record<VendorOrderStage, 'purple' | 'amber' | 'blue' | 'red' | 'green'> = { 'RFQ sent': 'purple', 'Winner chosen': 'amber', Ordered: 'blue', Delayed: 'red', Received: 'green' }
const KIND_LOOK: Record<CancelKind, { icon: IconType; tone: string; button: string; title: string; confirm: string; done: string }> = {
  PO: { icon: I.cart, tone: 'vo-kind-po', button: 'Cancel order', title: 'Cancel purchase order', confirm: 'Cancel order & email vendor', done: 'Order cancelled' },
  Winner: { icon: I.user, tone: 'vo-kind-winner', button: 'Cancel selection', title: 'Cancel the chosen vendor', confirm: 'Cancel selection', done: 'Selection cancelled' },
  RFQ: { icon: I.send, tone: 'vo-kind-rfq', button: 'Withdraw RFQ', title: 'Withdraw the RFQ', confirm: 'Withdraw RFQ & email vendor', done: 'RFQ withdrawn' },
}
const SECTIONS = [['orders', 'Purchase orders'], ['chosen', 'Chosen, not ordered'], ['rfqs', 'Open RFQs']] as const
const failure =(error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

/** A purchase order names its PO number, so a part ordered in portions loses only this one (partial ordering). */
const poOf = (group: VendorOrderGroup) => group.kind === 'PO' && group.poNumber ? { poNumber: group.poNumber } : {}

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
  return <CancelWindow id="vo-cancel" title={look.title} line={[group.vendorName, group.poNumber].filter(Boolean).join(' · ')} only={only} confirm={look.confirm} busyLabel="Cancelling…"
    lines={group.lines.map((line) => ({ id: line.partId, title: line.partNo, line: `${line.partName} · ${pcs(line.quantity)}`, stage: line.stage, open: !!line.action }))}
    reason={{ required: false, hint: 'Kept internal. The vendor does not see it.' }}
    email={group.kind === 'Winner' ? undefined : { vendorName: group.vendorName, preview: (partIds, note) => previewCancellation(code, { kind: group.kind, vendorCode: group.vendorCode, ...poOf(group), partIds, ...(note ? { note } : {}) }) }}
    onSubmit={async ({ ids, reason, note }) => {
      const picked = new Set(ids)
      const lines = group.lines.filter((line) => picked.has(line.partId)).map((line) => ({ partId: line.partId, revision: line.revision }))
      onDone(await cancelVendorOrder(code, { kind: group.kind, vendorCode: group.vendorCode, ...poOf(group), lines, ...(reason ? { reason } : {}), ...(note ? { note } : {}) }))
    }}
    onClose={onClose} />
}

function LineRow({ line, target, onCancel, onDismiss, busy }: { line: VendorOrderLine; target: boolean; onCancel: () => void; onDismiss: () => void; busy: boolean }) {
  return <li id={target ? 'vo-target' : undefined} className={tw('vo-line')} data-request={!!line.cancelRequest} data-highlight={target}>
    <span className={tw('vo-part')}><small>{line.partNo}</small><strong>{line.partName}</strong></span>
    <b>{pcs(line.quantity)}</b>
    <span><StatusBadge tone={STAGE_TONE[line.stage]}>{line.stage}</StatusBadge></span>
    <time dateTime={line.due}>{line.due ? `Due ${shortDate(line.due)}` : ''}</time>
    {line.cancelRequest && <div className={tw('vo-request')}>
      <I.hand size={15} aria-hidden="true" />
      <p>{line.stage === 'RFQ sent' ? 'PPC asks to withdraw the RFQ' : 'PPC asks to cancel'}: <b>“{line.cancelRequest.reason}”</b> · {line.cancelRequest.by}, {shortDate(line.cancelRequest.at)}</p>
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
  const notify = useNotify()
  const setMessage = (message: { tone: 'ok' | 'error'; text: string }) => notify(message.tone === 'error' ? 'error' : 'success', message.text)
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
  // A PO or chosen vendor's request comes off the part; an RFQ request off that vendor.
  const dismiss = async (group: VendorOrderGroup, partId: string) => {
    setBusy(true)
    try {
      const next = group.kind === 'RFQ'
        ? await declineCancelRequests(code, { kind: 'RFQ', vendorCode: group.vendorCode, partIds: [partId] })
        : await dismissCancelRequest(code, partId, group.kind === 'PO' ? group.poNumber : undefined)
      orders.replace(() => next); setMessage({ tone: 'ok', text: 'Request declined. PPC has been told the order stays.' }); onChanged?.() }
    catch (reason) { setMessage({ tone: 'error', text: failure(reason, 'Could not decline the request.') }) }
    finally { setBusy(false) }
  }

  return <section className={tw('vo-panel')} aria-labelledby="vendor-orders-title">
    <div className={tw('vo-head')}>
      <h2 id="vendor-orders-title">Vendor orders<span className={tw('count-chip')}>{open}</span></h2>
      {requests > 0 && <span className={tw('vo-request-chip')}><I.hand size={13} aria-hidden="true" /><b>{requests}</b>{requests === 1 ? 'cancellation request' : 'cancellation requests'}</span>}
    </div>
    <div className={tw('vo-body')}>
      {!data
        ? orders.error
          ? <div className="grid justify-items-start gap-3"><p role="alert" className={tw('q-error')}>{orders.error}</p><button type="button" className={tw('button button-secondary q-touch')} onClick={() => void orders.refresh()}><I.turn size={15} aria-hidden="true" />Try again</button></div>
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
                  {group.lines.some((line) => line.action) && <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={() => setCancelling({ group })}><I.ban size={14} />{look.button}</button>}
                </header>
                <ul className={tw('vo-lines')}>{group.lines.map((line) => <LineRow key={line.partId} line={line} busy={busy}
                  target={target === group && line.partId === wanted}
                  onCancel={() => setCancelling({ group, only: line.partId })} onDismiss={() => void dismiss(group, line.partId)} />)}</ul>
              </article>
            })}
          </div>)}
          {data.cancelled.length > 0 && <details className={tw('vo-cancelled')} open={data.cancelled.some((entry) => entry.email?.status === 'failed' || entry.email?.status === 'uncertain') || undefined}>
            <summary><I.history size={15} aria-hidden="true" />Cancelled<span className={tw('count-chip')}>{data.cancelled.length}</span><I.down size={15} aria-hidden="true" /></summary>
            {data.cancelled.map((entry) => <div key={entry.id} className={tw('vo-cancel-entry')}>
              <div className={tw('vo-cancel-top')}><StatusBadge tone="red">{KIND_LOOK[entry.kind].done}</StatusBadge><strong>{entry.poNumber ?? entry.vendorName}</strong><small>{entry.poNumber ? `${entry.vendorName} · ` : ''}{entry.by} · {shortDateTime(entry.at)}</small></div>
              <p className="flex items-start gap-1.5"><I.alert size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />{entry.reason || <span className="text-muted">No reason given</span>}</p>
              {entry.note && <p className={tw('vo-quote')}>“{entry.note}”</p>}
              <p className="text-muted">{entry.lines.map((line) => `${line.partNo} (${pcs(line.quantity)})`).join(', ')}</p>
              {entry.email && <NoticeEmailStatus dispatchId={entry.email.dispatchId} status={entry.email.status} vendorName={entry.vendorName} onSettled={settled} />}
            </div>)}
          </details>}
        </>}
    </div>
    {cancelling && <CancelDialog code={code} group={cancelling.group} only={cancelling.only} onClose={() => setCancelling(null)}
      onDone={(result) => { const { email, ...next } = result; orders.replace(() => next); setCancelling(null); setMessage({ tone: email && email.status !== 'sent' ? 'error' : 'ok', text: emailMessage(cancelling.group, email) }); onChanged?.() }} />}
  </section>
}
