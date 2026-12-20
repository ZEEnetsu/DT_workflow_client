import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState } from 'react'
import { Lock, PackageOpen, RotateCcw, Send, X } from 'lucide-react'
import type { Part, Vendor } from '../../domain/types'
import { cancelledEarlier, orderQuantity } from '../../domain/model'
import { dueDayIssue, emailIssue, LIMITS, moneyIssue, todayIst } from '../../domain/input-rules'
import { vendorPickerOrder } from '../../domain/vendor-fields'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, Field, money } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { OrderNotSent, type DirectOrder } from '../../state/store'
import { vendorDetailLine } from './quoteColumns'
import { ReorderBadge } from './ReorderBadge'
import { VendorInfoButton } from './VendorDetails'
import { VendorTermsFields, initialSendTerms, termsIssues, type SendTerms } from './VendorSendReview'

const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const invalid = 'aria-invalid:outline-danger'
const FieldError = ({ id, message }: { id: string; message?: string }) => message ? <span id={id} className="mt-1 block text-small leading-tight text-danger-ink">{message}</span> : null

/** Why the dialog cannot place the order yet, per field, in the words of the input standard. */
export function directOrderIssues(vendors: Vendor[], parts: Part[], order: DirectOrder, now = new Date()) {
  const issues: { vendor?: string; date?: string; prices: Record<string, string> } = { prices: {} }
  const vendor = vendors.find((item) => item.code === order.vendorCode)
  if (!vendor) issues.vendor = 'Choose a vendor.'
  else if (vendor.deletedAt) issues.vendor = `${vendor.name} was deleted from the vendor directory. Choose an active vendor.`
  else if (!vendor.email?.trim() || emailIssue(vendor.email)) issues.vendor = `${vendor.name} has no valid email address. The Director can add it in the vendor directory.`
  issues.date = order.deliveryDate ? dueDayIssue(order.deliveryDate, 'Delivery date', now) : 'Choose the delivery date.'
  for (const part of parts) {
    const price = order.prices[part.id]?.trim() ?? ''
    const problem = price ? moneyIssue(price, { label: 'Unit price' }) : undefined
    if (problem) issues.prices[part.id] = problem
  }
  return issues
}
const hasIssues = (issues: ReturnType<typeof directOrderIssues>) => !!issues.vendor || !!issues.date || Object.keys(issues.prices).length > 0

/**
 * Orders one or many vendor parts directly from one vendor, without quotations: one delivery date, an optional
 * agreed unit price per part, then one combined purchase order is emailed. The confirm step says that sending
 * locks the vendor (only the Director can cancel) and, when a price is blank, that the PO lists quantities only.
 * If the email does not go out, the order stays saved and the dialog offers to send it again.
 */
export function DirectOrderDialog({ parts, vendors, blocker, onClose, onOrder }: {
  parts: Part[]; vendors: Vendor[]; blocker?: string; onClose: () => void; onOrder: (order: DirectOrder) => Promise<void>
}) {
  // A vendor already chosen on every part (e.g. Vendor 1 of a single part) is a sensible start.
  const shared = parts.map((part) => part.ppc.vendor?.selectedVendorCodes.find(Boolean) ?? '')
  const [vendorCode, setVendorCode] = useState(shared.every((code) => code && code === shared[0]) ? shared[0] : '')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [mailTerms, setMailTerms] = useState<SendTerms>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Field messages show once PPC tried to send, and follow every change after that.
  const [checked, setChecked] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // The order is saved and only its email failed: the fields are final and the button sends again.
  const [saved, setSaved] = useState(false)
  const modal = useModal(onClose, busy)
  const choices = vendors.filter((vendor) => !vendor.deletedAt).sort(vendorPickerOrder)
  // A vendor the Director cancelled on one of these parts may be chosen again; the list says so.
  const cancelled = (code: string) => parts.some((part) => cancelledEarlier(part, code))
  const vendor = vendors.find((item) => item.code === vendorCode)
  const sendGroups = vendorCode ? [{ vendorCode, parts }] : []
  const termsByVendor = mailTerms[vendorCode] ? mailTerms : initialSendTerms(sendGroups, 'order')
  const materialIssues = vendorCode ? termsIssues(sendGroups, termsByVendor) : []
  const order: DirectOrder = { vendorCode, deliveryDate, prices, termsByVendor }
  const issues = directOrderIssues(vendors, parts, order)
  const shown = checked ? issues : { prices: {} as Record<string, string> }
  const amount = (part: Part) => Number(prices[part.id]) * orderQuantity(part)
  const total = parts.reduce((sum, part) => sum + (Number.isFinite(amount(part)) ? amount(part) : 0), 0)
  const unpriced = parts.filter((part) => !prices[part.id]?.trim())
  const today = todayIst()
  // Any change clears what the last attempt said and goes back to the form.
  const changed = () => { setError(''); setConfirming(false) }

  const place = async () => {
    setBusy(true); setError('')
    try {
      await onOrder(order)
      onClose()
    } catch (failure) {
      if (failure instanceof OrderNotSent) setSaved(true)
      setConfirming(false)
      setError(failure instanceof Error ? failure.message : 'Could not place the direct order.')
    } finally { setBusy(false) }
  }
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || blocker) return
    if (saved) { void place(); return }
    setChecked(true)
    if (hasIssues(issues) || materialIssues.length) { setConfirming(false); return }
    if (confirming) void place()
    else setConfirming(true)
  }

  return <dialog {...modal} aria-labelledby="direct-order-title" className={`${dialogClass} max-w-[720px]`}>
    <div className="mb-6 flex items-start justify-between gap-4"><div><span className="text-small font-bold text-accent-ink">Without quotation</span><h2 id="direct-order-title" className="mt-2 text-head font-bold">Direct order · {parts.length} {parts.length === 1 ? 'part' : 'parts'}</h2></div><button type="button" className={tw('icon-button')} aria-label="Close direct order" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy || saved} className="grid gap-4 sm:grid-cols-2">
        <div>
          <Field label="Vendor" hint={vendor ? vendorDetailLine(vendor) : undefined}><select className={`${fieldClass} ${invalid}`} required aria-invalid={!!shown.vendor} aria-describedby={shown.vendor ? 'direct-order-vendor-error' : undefined} value={vendorCode} onChange={(event) => { setVendorCode(event.target.value); changed() }}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code}){cancelled(item.code) ? ' · Cancelled earlier' : ''}</option>)}</select></Field>
          <FieldError id="direct-order-vendor-error" message={shown.vendor} />
          {vendor && <div className="mt-1.5"><VendorInfoButton vendor={vendor} text="View details" /></div>}
        </div>
        <div>
          <Field label="Delivery date"><input className={`${fieldClass} ${invalid}`} type="date" required min={today} max={plusDays(today, LIMITS.daysAhead)} aria-invalid={!!shown.date} aria-describedby={shown.date ? 'direct-order-date-error' : undefined} value={deliveryDate} onChange={(event) => { setDeliveryDate(event.target.value); changed() }} /></Field>
          <FieldError id="direct-order-date-error" message={shown.date} />
        </div>
        <div className="sm:col-span-2 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-body">
            <thead><tr className="border-b border-line text-small text-muted"><th className="py-2 pr-3 font-bold">Part no.</th><th className="py-2 pr-3 font-bold">Part name</th><th className="py-2 pr-3 text-right font-bold">Qty</th><th className="py-2 pr-3 font-bold">Unit price ₹</th><th className="py-2 text-right font-bold">Amount</th></tr></thead>
            <tbody>{parts.map((part) => {
              const problem = shown.prices[part.id]
              return <tr key={part.id} className="border-b border-line-soft align-top last:border-0">
                <td className="py-2 pr-3 font-semibold text-accent-ink">{part.partNo}</td>
                <td className="py-2 pr-3"><span className="inline-flex flex-wrap items-center gap-1.5">{part.partName}<ReorderBadge part={part} /></span></td>
                <td className="py-2 pr-3 text-right">{orderQuantity(part)}</td>
                <td className="py-2 pr-3"><input className={`${fieldClass} ${invalid} !py-1.5`} type="text" inputMode="decimal" placeholder="Optional" aria-label={`Unit price for ${part.partNo}`} aria-invalid={!!problem} aria-describedby={problem ? `direct-order-price-${part.id}` : undefined} value={prices[part.id] ?? ''} onChange={(event) => { setPrices((current) => ({ ...current, [part.id]: event.target.value })); changed() }} /><FieldError id={`direct-order-price-${part.id}`} message={problem} /></td>
                <td className="py-2 text-right">{prices[part.id] && Number.isFinite(amount(part)) ? money(amount(part)) : '—'}</td>
              </tr>
            })}</tbody>
            <tfoot><tr><td colSpan={4} className="pt-3 pr-3 text-right text-small font-bold text-muted">Order total</td><td className="pt-3 text-right font-bold">{unpriced.length ? <span className="whitespace-nowrap text-warning-ink">Quantities only</span> : money(total)}</td></tr></tfoot>
          </table>
        </div>
      </fieldset>
      {vendorCode && <div className="mt-5 max-h-[42dvh] overflow-y-auto"><VendorTermsFields groups={sendGroups} vendors={vendors} values={termsByVendor} onChange={(next) => { setMailTerms(next); changed() }} showErrors={checked} /></div>}
      {checked && materialIssues.length > 0 && <p role="alert" className="mt-3 text-body text-danger-ink">{materialIssues[0]}</p>}
      {confirming && vendor && <div role="group" aria-label="Confirm the purchase order" className="mt-4 grid gap-2">
        <p className="m-0 flex items-start gap-3 rounded-xl bg-accent-soft p-3 text-body text-ink"><Lock size={17} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden="true" /><span>Sending locks <strong>{vendor.name}</strong> for {parts.length === 1 ? 'this part' : `these ${parts.length} parts`}; only the Director can cancel.</span></p>
        <p className="m-0 rounded-xl bg-accent-soft p-3 text-body text-ink">In live vendor mail, anyone who receives a drawing link can open and download the file, including after forwarding.</p>
        {unpriced.length > 0 && <p className="m-0 flex items-start gap-3 rounded-xl bg-warning-soft p-3 text-body text-warning-ink"><PackageOpen size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{unpriced.length} of {parts.length} {parts.length === 1 ? 'part' : 'parts'} {unpriced.length === 1 ? 'has' : 'have'} no price — this PO will be sent without any prices (quantities only).</span></p>}
      </div>}
      <PersistentMessage scope="ppc-direct-order-error" text={error || blocker ? `${error || blocker}${saved && !busy ? ' It waits on the Purchase orders page; Retry sends it again.' : ''}` : ''} onDismiss={() => setError('')} className="mt-4 rounded-xl bg-danger-soft p-3 text-body text-danger-ink" />
      <div className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-6 flex justify-end gap-3 border-t border-line-soft bg-surface px-5 py-4 md:-mx-6 md:-mb-6 md:px-6">
        <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={saved || !confirming ? onClose : () => setConfirming(false)}>{saved ? 'Close' : confirming ? 'Back' : 'Cancel'}</button>
        <button type="submit" className={tw('button button-primary')} disabled={busy || !!blocker}><BusyIcon busy={busy} icon={saved ? RotateCcw : Send} />{busy ? 'Sending…' : saved ? 'Retry sending' : confirming ? (unpriced.length ? 'Send without prices' : 'Send PO') : 'Send PO'}</button>
      </div>
    </form>
  </dialog>
}
