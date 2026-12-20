import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { reasonIssue } from '../../domain/input-rules'
import { arrivalLots, orderPieces, pendingPieces, receivedPieces } from '../../domain/receiving'
import type { InspectionLot, Part } from '../../domain/types'
import { addArrival, voidArrival } from '../../lib/workflow-api'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'

/** Each arrival goes to Quality at once; the confirmation shows the balance that will remain on this PO. */
export function ArrivalDialog({ part, onClose }: { part: Part; onClose: () => void }) {
  const { refresh, notify } = useDemo()
  const [quantity, setQuantity] = useState('')
  const [returned, setReturned] = useState(part.ppc.vendor?.returnedMaterialQty === undefined ? '' : String(part.ppc.vendor.returnedMaterialQty))
  const [voiding, setVoiding] = useState<InspectionLot | null>(null)
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestId = useRef(crypto.randomUUID())
  const modal = useModal(onClose, busy)
  const flow = part.ppc.vendor!
  const ordered = orderPieces(part), received = receivedPieces(part), pending = pendingPieces(part)
  const qty = Number(quantity)
  const qtyIssue = !quantity || !Number.isInteger(qty) || qty < 1 || qty > pending ? `Enter a whole number from 1 to ${pending}.` : ''
  const material = flow.poTerms?.material
  const house = material?.source === 'house'
  const returnedQty = returned === '' ? undefined : Number(returned)
  const returnIssue = house && returnedQty !== undefined && (!Number.isFinite(returnedQty) || returnedQty < 0 || returnedQty > material.quantity)
    ? `Enter a returned quantity from 0 to ${material.quantity} ${material.unit}.` : ''
  const finalReturnIssue = house && !qtyIssue && qty === pending && (returnedQty ?? 0) < (material.expectedReturn ?? 0)
    ? `Record at least ${material.expectedReturn ?? 0} ${material.unit} of leftover material before the final arrival.` : ''
  const voidIssue = reasonIssue(reason)
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setAttempted(true); setError('')
    if (voiding ? voidIssue : qtyIssue || returnIssue || finalReturnIssue) return
    setBusy(true)
    try {
      if (voiding) await voidArrival(part.id, voiding.id, part.revision ?? 0, reason.trim())
      else await addArrival(part.id, part.revision ?? 0, qty, requestId.current, house ? returnedQty : undefined)
      await refresh()
      notify('success', voiding ? 'Arrival removed.' : `${qty} pieces recorded and sent to Quality.`)
      onClose()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the arrival.') }
    finally { setBusy(false) }
  }
  const arrivals = arrivalLots(part).sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt))
  return <dialog {...modal} aria-labelledby="arrival-title" className={`${dialogClass} flex max-w-[620px] flex-col overflow-hidden`}>
    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line-soft pb-4">
      <div><p className="text-small font-bold text-accent-ink">PPC / receiving</p><h2 id="arrival-title" className="mt-1 text-head font-bold">{voiding ? 'Remove arrival' : 'Add arrival'}</h2><p className="mt-1 text-body text-muted">{part.partNo} · {part.partName} · {flow.poNumber ?? 'Purchase order'}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <form onSubmit={(event) => void save(event)} className="flex min-h-0 flex-col">
      <div className="min-h-0 space-y-4 overflow-y-auto py-4">
        <section className="rounded-xl border border-line-soft bg-surface-soft p-4" aria-label="Purchase order balance">
          <h3 className="text-body font-bold text-ink">Purchase order balance</h3>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-body"><div><dt className="text-small text-muted">PO quantity</dt><dd className="font-bold tabular-nums">{ordered}</dd></div><div><dt className="text-small text-muted">Received</dt><dd className="font-bold tabular-nums">{received}</dd></div><div><dt className="text-small text-muted">Pending</dt><dd className="font-bold tabular-nums">{pending}</dd></div></dl>
        </section>
        {voiding ? <section className="rounded-xl border border-line-soft p-4" aria-label="Arrival correction">
          <h3 className="text-body font-bold text-ink">Correct this arrival</h3>
          <p className="mt-2 text-body text-ink-soft">Remove {voiding.qty} pieces recorded by {voiding.deliveredBy}. Quality’s uninspected lot will be withdrawn; {pending + voiding.qty} pieces will remain pending.</p>
          <label className="mt-4 block text-small font-bold text-ink-soft" htmlFor="arrival-reason">Reason for correction</label>
          <textarea id="arrival-reason" className={`${fieldClass} mt-1.5 min-h-20`} value={reason} aria-invalid={attempted && !!voidIssue} onChange={(event) => setReason(event.target.value)} />
          {attempted && voidIssue && <p role="alert" className="mt-1 text-small text-danger-ink">{voidIssue}</p>}
        </section> : pending > 0 && <section className="rounded-xl border border-line-soft p-4" aria-label="New arrival">
          <h3 className="text-body font-bold text-ink">Record pieces received</h3>
          <label className="mt-3 block text-small font-bold text-ink-soft" htmlFor="arrival-quantity">Quantity arriving now</label>
          <input id="arrival-quantity" className={`${fieldClass} mt-1.5`} type="number" min="1" max={pending} step="1" inputMode="numeric" value={quantity} aria-invalid={attempted && !!qtyIssue} onChange={(event) => setQuantity(event.target.value)} />
          {attempted && qtyIssue && <p role="alert" className="mt-1 text-small text-danger-ink">{qtyIssue}</p>}
          {house && <><label className="mt-4 block text-small font-bold text-ink-soft" htmlFor="arrival-returned">Cumulative leftover material returned ({material.unit})</label>
            <input id="arrival-returned" className={`${fieldClass} mt-1.5`} type="number" min="0" max={material.quantity} step="any" inputMode="decimal" value={returned} aria-invalid={attempted && !!(returnIssue || finalReturnIssue)} onChange={(event) => setReturned(event.target.value)} />
            <p className="mt-1 text-small text-muted">Expected from Denso Tech supplied material: {material.expectedReturn ?? 0} {material.unit}. Enter 0 if none has been returned.</p>
            {attempted && (returnIssue || finalReturnIssue) && <p role="alert" className="mt-1 text-small text-danger-ink">{returnIssue || finalReturnIssue}</p>}</>}
          {!qtyIssue && <p className="mt-4 rounded-lg bg-accent-soft p-3 text-body text-ink">After this arrival: <strong>{received + qty} received · {pending - qty} pending</strong>. Quality can inspect these {qty} pieces immediately.</p>}
        </section>}
        <section className="rounded-xl border border-line-soft p-4" aria-label="Arrival history"><h3 className="text-body font-bold text-ink">Arrival history</h3>
          {arrivals.length ? <ul className="mt-3 space-y-2">{arrivals.map((lot) => <li key={lot.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-soft px-3 py-2 text-body"><span><strong>{lot.qty} pcs</strong> · {new Date(lot.deliveredAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })} · {lot.deliveredBy}{lot.verdict ? ' · Inspected' : ' · Awaiting inspection'}</span>{!lot.verdict && <button type="button" className={tw('text-link')} disabled={busy} onClick={() => { setVoiding(lot); setAttempted(false); setError('') }}>Remove</button>}</li>)}</ul> : <p className="mt-2 text-body text-muted">No arrivals recorded on this PO.</p>}
        </section>
        {error && <p role="alert" className="text-body text-danger-ink">{error}</p>}
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-line-soft pt-4"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={voiding ? () => { setVoiding(null); setAttempted(false); setReason('') } : onClose}>{voiding ? 'Back' : 'Close'}</button>{(voiding || pending > 0) && <button type="submit" className={tw('button button-primary')} disabled={busy}>{busy ? 'Saving…' : voiding ? 'Remove arrival' : 'Record arrival'}</button>}</footer>
    </form>
  </dialog>
}
