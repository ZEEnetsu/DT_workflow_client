import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useState, type FormEvent } from 'react'
import { BellOff, CirclePause, EyeOff, Hash, Play, RotateCcw, Trash2, TriangleAlert, Truck, X } from 'lucide-react'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { orderLabel } from '../../domain/orders'
import { LIMITS, reasonIssue } from '../../domain/input-rules'
import { vendorOrders, type VendorOrders } from '../../lib/vendor-orders-api'
import { openPause, projectAction, type PauseAction, type Project } from './api'

const when = (at: string) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Purchase orders still waiting for parts, and vendors still asked to quote: what a delete leaves open at vendors. */
export const openVendorWork = (view: Pick<VendorOrders, 'orders' | 'rfqs'>) => ({
  orders: view.orders.filter((group) => group.lines.some((line) => line.stage !== 'Received')).length,
  rfqs: view.rfqs.length,
})

/** An order on hold or deleted: since when, by whom and why, with the one way back. */
export function PauseBanner({ project, busy, canResume, canRestore, onAct }: {
  project: Project; busy: boolean; canResume: boolean; canRestore: boolean; onAct: (action: PauseAction) => void
}) {
  const held = project.status === 'On hold'
  if (!held && project.status !== 'Deleted') return null
  const pause = openPause(project, held ? 'hold' : 'delete')
  const Icon = held ? CirclePause : Trash2
  return <section aria-label={held ? 'Order on hold' : 'Order deleted'} className={`mb-5 flex flex-wrap items-center gap-3 rounded-xl p-4 text-sm ${held ? 'bg-warning-soft text-warning-ink' : 'bg-danger-soft text-danger-ink'}`}>
    <Icon size={18} aria-hidden="true" className="shrink-0" />
    <p className="min-w-[220px] flex-1 leading-relaxed">
      <b>{held ? 'On hold' : 'Deleted'}</b>{pause && <> {held ? 'since' : 'on'} {when(pause.at)} by {pause.by}: {pause.reason}</>}.{' '}
      {held ? 'Every team sees it read-only; PPC can still record deliveries.' : 'No team sees it now. Everything is kept, so restoring carries on where it left off.'}
    </p>
    {held ? canResume && <button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => onAct('resume')}><Play size={15} /> Resume</button>
      : canRestore && <button type="button" className={tw('button button-primary')} disabled={busy} onClick={() => onAct('restore')}><RotateCcw size={15} /> Restore</button>}
  </section>
}

/** Hold asks why and the teams read it; Delete asks why for the Director's history and shows what is still open at vendors. */
export function PauseDialog({ project, action, onClose, onDone }: { project: Project; action: 'hold' | 'delete'; onClose: () => void; onDone: (project: Project) => void }) {
  const deleting = action === 'delete'
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<{ orders: number; rfqs: number } | null>(null)
  const modal = useModal(onClose, busy)
  const label = deleting ? 'Reason (kept in your history)' : 'Reason (shown to the teams)'
  const order = orderLabel(project.code)
  useEffect(() => {
    // A draft never reached vendors. The warning is a help, so a failed load just leaves it out.
    if (!deleting || project.status === 'Draft') return
    let live = true
    vendorOrders(project.code).then((view) => { if (live) setOpen(openVendorWork(view)) }).catch(() => undefined)
    return () => { live = false }
  }, [deleting, project.code, project.status])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const issue = reasonIssue(reason, 'Reason')
    setReasonError(issue ?? '')
    if (issue) return
    setBusy(true); setError('')
    try { onDone(await projectAction(project, action, reason)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not change the order.') } finally { setBusy(false) }
  }
  const atVendors = open && (open.orders || open.rfqs) ? [open.orders && plural(open.orders, 'purchase order') + ' not fully received', open.rfqs && plural(open.rfqs, 'RFQ') + ' still open'].filter(Boolean).join(' and ') : ''

  return <dialog {...modal} aria-modal="true" aria-labelledby="order-pause-title" className={`${dialogClass} max-w-[560px]`}>
    <div className={tw('qr-dialog-head')}>
      <div><small>{deleting ? 'DELETE' : 'ON HOLD'} · {order}</small><h2 id="order-pause-title">{deleting ? `Delete ${order}?` : `Put ${order} on hold?`}</h2><p>{project.name}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </div>
    <form className={tw('qr-dialog-body')} onSubmit={(event) => void submit(event)}>
      <ul className={tw('qr-outcomes')} aria-label="What happens">
        {deleting ? <>
          <li className={tw('qr-outcome')}><span className={tw('status-red')} aria-hidden="true"><EyeOff size={16} /></span><p>The order leaves every team's lists. Nothing is lost: restore it from <b>Deleted</b> on the Projects list.</p></li>
          <li className={tw('qr-outcome')}><span className={tw('status-neutral')} aria-hidden="true"><Hash size={16} /></span><p>Its order number and machine serials stay reserved and are never used again.</p></li>
          {atVendors && <li className={tw('qr-outcome')}><span className={tw('status-amber')} aria-hidden="true"><TriangleAlert size={16} /></span><p><b>{atVendors}.</b> Vendors are not told; cancel them first under Vendor orders if they should stop.</p></li>}
        </> : <>
          <li className={tw('qr-outcome')}><span className={tw('status-amber')} aria-hidden="true"><CirclePause size={16} /></span><p>Designer, PPC, Quality and Assembly see the order read-only, with your reason.</p></li>
          <li className={tw('qr-outcome')}><span className={tw('status-blue')} aria-hidden="true"><Truck size={16} /></span><p>Vendors are not told. PPC can still mark their deliveries Received.</p></li>
          <li className={tw('qr-outcome')}><span className={tw('status-neutral')} aria-hidden="true"><BellOff size={16} /></span><p>Reminders stop, and Part journey due days move later by the days it stays on hold.</p></li>
        </>}
      </ul>
      <label className={tw('q-field')}><span>{label}</span>
        <textarea className={tw('q-textarea')} rows={2} maxLength={LIMITS.reason} value={reason} disabled={busy} aria-invalid={!!reasonError} aria-describedby={reasonError ? 'order-pause-reason-error' : undefined}
          onChange={(event) => { setReason(event.target.value); if (reasonError) setReasonError(reasonIssue(event.target.value, 'Reason') ?? '') }} />
        {reasonError && <small id="order-pause-reason-error" className="text-[11.5px] font-semibold text-danger-ink">{reasonError}</small>}
      </label>
      <PersistentMessage scope="director-order-pause-error" text={error} onDismiss={() => setError('')} className={tw('q-error')} />
      <div className={tw('qr-dialog-foot')}>
        <button type="button" className={tw('button button-ghost q-touch')} disabled={busy} onClick={onClose}>Cancel</button>
        {deleting
          ? <button type="submit" className={`${tw('button status-red q-touch')} border-transparent`} disabled={busy}><BusyIcon busy={busy} icon={Trash2} />{busy ? 'Deleting…' : 'Delete order'}</button>
          : <button type="submit" className={tw('button button-primary q-touch')} disabled={busy}><BusyIcon busy={busy} icon={CirclePause} />{busy ? 'Saving…' : 'Put on hold'}</button>}
      </div>
    </form>
  </dialog>
}
