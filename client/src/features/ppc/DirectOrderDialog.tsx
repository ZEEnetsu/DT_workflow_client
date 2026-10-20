import { useState } from 'react'
import { Send, X } from 'lucide-react'
import type { Part, Vendor } from '../../domain/types'
import { orderQuantity } from '../../domain/model'
import { vendorPickerOrder } from '../../domain/vendor-fields'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, Field, money } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import type { DirectOrder } from '../../state/store'
import { vendorDetailLine } from './quoteColumns'
import { ReorderBadge } from './ReorderBadge'
import { VendorInfoButton } from './VendorDetails'

/**
 * Orders one or many vendor parts directly from one vendor, without quotations: one delivery date,
 * an agreed unit price per part, then one combined purchase order is emailed.
 */
export function DirectOrderDialog({ parts, vendors, blocker, onClose, onOrder }: {
  parts: Part[]; vendors: Vendor[]; blocker?: string; onClose: () => void; onOrder: (order: DirectOrder) => Promise<void>
}) {
  // A vendor already chosen on every part (e.g. Vendor 1 of a single part) is a sensible start.
  const shared = parts.map((part) => part.ppc.vendor?.selectedVendorCodes.find(Boolean) ?? '')
  const [vendorCode, setVendorCode] = useState(shared.every((code) => code && code === shared[0]) ? shared[0] : '')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  const choices = vendors.filter((vendor) => !vendor.deletedAt).sort(vendorPickerOrder)
  const vendor = vendors.find((item) => item.code === vendorCode)
  const amount = (part: Part) => Number(prices[part.id]) * orderQuantity(part)
  const total = parts.reduce((sum, part) => sum + (Number.isFinite(amount(part)) ? amount(part) : 0), 0)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || blocker) return
    setBusy(true); setError('')
    try {
      await onOrder({ vendorCode, deliveryDate, prices })
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not place the direct order.')
    } finally { setBusy(false) }
  }

  return <dialog {...modal} aria-labelledby="direct-order-title" className={`${dialogClass} max-w-[720px]`}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-xs font-bold uppercase tracking-widest text-accent">Without quotation</span><h2 id="direct-order-title" className="mt-2 text-xl font-bold">Direct order · {parts.length} {parts.length === 1 ? 'part' : 'parts'}</h2></div><button type="button" className={tw('icon-button')} aria-label="Close direct order" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
        <div><Field label="Vendor" hint={vendor ? vendorDetailLine(vendor) : undefined}><select className={fieldClass} required value={vendorCode} onChange={(event) => setVendorCode(event.target.value)}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code})</option>)}</select></Field>{vendor && <div className="mt-1.5"><VendorInfoButton vendor={vendor} text="View details" /></div>}</div>
        <Field label="Delivery date"><input className={fieldClass} type="date" required value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></Field>
        <div className="sm:col-span-2 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs text-muted"><th className="py-2 pr-3 font-bold">Part no.</th><th className="py-2 pr-3 font-bold">Part name</th><th className="py-2 pr-3 text-right font-bold">Qty</th><th className="py-2 pr-3 font-bold">Unit price ₹</th><th className="py-2 text-right font-bold">Amount</th></tr></thead>
            <tbody>{parts.map((part) => <tr key={part.id} className="border-b border-line-soft last:border-0">
              <td className="py-2 pr-3 font-semibold text-accent">{part.partNo}</td>
              <td className="py-2 pr-3"><span className="inline-flex flex-wrap items-center gap-1.5">{part.partName}<ReorderBadge part={part} /></span></td>
              <td className="py-2 pr-3 text-right">{orderQuantity(part)}</td>
              <td className="py-2 pr-3"><input className={`${fieldClass} !py-1.5`} type="number" inputMode="decimal" min={0} step="0.01" required aria-label={`Unit price for ${part.partNo}`} value={prices[part.id] ?? ''} onChange={(event) => setPrices((current) => ({ ...current, [part.id]: event.target.value }))} /></td>
              <td className="py-2 text-right">{prices[part.id] ? money(amount(part)) : '—'}</td>
            </tr>)}</tbody>
            <tfoot><tr><td colSpan={4} className="pt-3 pr-3 text-right text-xs font-bold text-muted">Order total</td><td className="pt-3 text-right font-bold">{money(total)}</td></tr></tfoot>
          </table>
        </div>
      </fieldset>
      {(error || blocker) && <p role="alert" className="mt-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error || blocker}</p>}
      <div className="mt-6 flex justify-end gap-3"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={tw('button button-primary')} disabled={busy || !!blocker}><BusyIcon busy={busy} icon={Send} />{busy ? 'Sending…' : 'Send PO'}</button></div>
    </form>
  </dialog>
}
