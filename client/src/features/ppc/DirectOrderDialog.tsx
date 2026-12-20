import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState } from 'react'
import { RotateCcw, Send } from 'lucide-react'
import type { Part, Vendor } from '../../domain/types'
import { cancelledEarlier, orderQuantity } from '../../domain/model'
import { dueDayIssue, emailIssue, LIMITS, moneyIssue, todayIst } from '../../domain/input-rules'
import { vendorPickerOrder } from '../../domain/vendor-fields'
import { fieldClass } from '../../shared/components/Dialog'
import { money } from '../../shared/components/ui'
import { OrderNotSent, type DirectOrder } from '../../state/store'
import { vendorDetailLine } from './quoteColumns'
import { ReorderBadge } from './ReorderBadge'
import { VendorInfoButton } from './VendorDetails'
import { VendorTermsFields, initialSendTerms, termsIssues, type SendTerms } from './VendorSendReview'
import { Select } from '../../shared/ui/Select'
import { DateInput } from '../../shared/ui/DateInput'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, FieldError, Affix } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'

const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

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

  return <Window id="direct-order" size="l" title={`Direct order · ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}`} line="One vendor, without quotations." closeLabel="Close direct order" busy={busy} onClose={onClose} onSubmit={submit}
    summary={<><b>{unpriced.length ? 'Quantities only' : money(total)}</b>{unpriced.length ? `${unpriced.length} of ${parts.length} without a price` : 'Order total'}</>}
    actions={<>
      <Button disabled={busy} onClick={saved || !confirming ? onClose : () => setConfirming(false)}>{saved ? 'Close' : confirming ? 'Back' : 'Cancel'}</Button>
      <Button type="submit" kind="main" icon={saved ? RotateCcw : Send} disabled={!!blocker} busy={busy} busyLabel="Sending…">{saved ? 'Retry sending' : confirming && unpriced.length ? 'Send without prices' : 'Send PO'}</Button>
    </>}>
    <fieldset disabled={busy || saved}>
      <Group columns={2}>
        <div>
          <Field label="Vendor" hint={vendor ? vendorDetailLine(vendor) : undefined} error={shown.vendor}><Select required value={vendorCode} onChange={(event) => { setVendorCode(event.target.value); changed() }}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code}){cancelled(item.code) ? ' · Cancelled earlier' : ''}</option>)}</Select></Field>
          {vendor && <div className="mt-1.5"><VendorInfoButton vendor={vendor} text="View details" /></div>}
        </div>
        <Field label="Delivery date" error={shown.date}><DateInput required min={today} max={plusDays(today, LIMITS.daysAhead)} value={deliveryDate} onChange={(event) => { setDeliveryDate(event.target.value); changed() }} /></Field>
      </Group>
      <div className="overflow-x-auto">
        <table className="ui-mini" data-stack="">
          <thead><tr><th scope="col">Part</th><th scope="col" className="n">Qty</th><th scope="col">Unit price</th><th scope="col" className="n">Amount</th></tr></thead>
          <tbody>{parts.map((part) => {
            const problem = shown.prices[part.id]
            return <tr key={part.id}>
              <th scope="row">{part.partNo}<span className="block text-small font-normal text-muted">{part.partName} <ReorderBadge part={part} /></span></th>
              <td className="n" data-unit="pcs">{orderQuantity(part)}</td>
              <td className="w-44"><Affix before="₹"><input className={fieldClass} type="text" inputMode="decimal" placeholder="Optional" aria-label={`Unit price for ${part.partNo}`} aria-invalid={!!problem} aria-describedby={problem ? `direct-order-price-${part.id}` : undefined} value={prices[part.id] ?? ''} onChange={(event) => { setPrices((current) => ({ ...current, [part.id]: event.target.value })); changed() }} /></Affix><FieldError id={`direct-order-price-${part.id}`}>{problem}</FieldError></td>
              <td className="n">{prices[part.id] && Number.isFinite(amount(part)) ? money(amount(part)) : '—'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </fieldset>
    {vendorCode && <VendorTermsFields groups={sendGroups} vendors={vendors} values={termsByVendor} onChange={(next) => { setMailTerms(next); changed() }} showErrors={checked} />}
    {checked && materialIssues.length > 0 && <Message>{materialIssues[0]}</Message>}
    {confirming && vendor && <div role="group" aria-label="Confirm the purchase order" className="grid gap-2">
      <Message signal="hold" live={false}>Sending locks <b>{vendor.name}</b> for {parts.length === 1 ? 'this part' : `these ${parts.length} parts`}; only the Director can cancel.</Message>
      <Message signal="idle" live={false}>In live vendor mail, anyone who receives a drawing link can open and download the file, including after forwarding.</Message>
      {unpriced.length > 0 && <Message signal="todo" live={false}>{unpriced.length} of {parts.length} {parts.length === 1 ? 'part' : 'parts'} {unpriced.length === 1 ? 'has' : 'have'} no price — this PO will be sent without any prices (quantities only).</Message>}
    </div>}
    <PersistentMessage scope="ppc-direct-order-error" text={error || blocker ? `${error || blocker}${saved && !busy ? ' It waits on the Purchase orders page; Retry sends it again.' : ''}` : ''} onDismiss={() => setError('')} />
  </Window>
}
