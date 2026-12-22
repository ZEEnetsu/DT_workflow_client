import { useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import { dueDayIssue, emailIssue, LIMITS, moneyIssue, todayIst } from '../../domain/input-rules'
import { fieldClass } from '../../shared/components/Dialog'
import { money } from '../../shared/components/ui'
import { sendStdMail, stdAction, type StdLine, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import type { PurchaseAction } from './StdPurchase'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { NO_HARDWARE, hasHardware, stdPickable } from './std-quotes'
import type { StdPoTerms } from './std-api'
import { DateInput } from '../../shared/ui/DateInput'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, FieldError, Affix } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Select } from '../../shared/ui/Select'

type Vendor = StdView['vendors'][number]
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

function vendorIssue(vendor?: Vendor) {
  if (!vendor) return 'Choose a vendor.'
  if (!vendor.email?.trim() || emailIssue(vendor.email)) return vendor.external ? `${vendor.name} needs a valid email address before a PO can be sent. Edit the external vendor details on this order.` : `${vendor.name} needs a valid email address before a PO can be sent. Ask the Director to update the vendor directory.`
  return undefined
}

/** One combined STD purchase order, with the existing save-then-email retry path. */
export function StdDirectDialog({ lines, data, act, onClose }: { lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void }) {
  const { code } = useStdOrder()
  const [vendorCode, setVendorCode] = useState('')
  const [deliveryDate, setDeliveryDate] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [poTerms, setPoTerms] = useState<StdPoTerms>({})
  const [touched, setTouched] = useState({ vendor: false, date: false, prices: {} as Record<string, boolean> })
  const [checked, setChecked] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [savedRows, setSavedRows] = useState<{ id: string; revision: number }[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const today = todayIst()
  const vendor = data.vendors.find((item) => item.code === vendorCode)
  // Hardware vendors only, plus a vendor every chosen part already has.
  const choices = stdPickable(data.vendors, lines).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  const vendorProblem = vendorIssue(vendor)
  const dateProblem = deliveryDate ? dueDayIssue(deliveryDate) : 'Choose a delivery date.'
  const priceProblem = (line: StdLine) => prices[line.id]?.trim() ? moneyIssue(prices[line.id], { label: 'Unit price' }) : undefined
  const invalidPrice = lines.some((line) => !!priceProblem(line))
  const valid = !vendorProblem && !dateProblem && !invalidPrice && !poTermsInvalid(poTerms)
  const unpriced = lines.filter((line) => !prices[line.id]?.trim())
  const lineAmount = (line: StdLine) => !priceProblem(line) && prices[line.id]?.trim() ? Math.round(Number(prices[line.id]) * line.orderQty * 100) / 100 : null
  const totals = poTotals(lines.map((line) => ({ price: prices[line.id], quantity: line.orderQty })))
  const orderedQty = lines.reduce((sum, line) => sum + line.orderQty, 0)
  const change = () => { setError(''); setConfirming(false) }
  const send = async (rows: { id: string; revision: number }[]) => {
    await act(async () => {
      const result = await sendStdMail(code, 'ORDER', rows, { [vendorCode]: cleanPoTerms(poTerms) })
      const failed = result.results.filter((item) => item.status !== 'sent')
      if (failed.length) throw new Error(failed.map((item) => `${item.vendorCode}: ${item.error ?? item.status}`).join(' · '))
    }, 'Direct purchase order sent.')
    onClose()
  }
  const place = async () => {
    setBusy(true); setError('')
    try {
      let rows = savedRows
      if (!rows) {
        const result = await act(() => stdAction(`orders/${encodeURIComponent(code)}/direct-orders`, 'POST', { vendorCode, deliveryDate, requestId: crypto.randomUUID(), rows: lines.map((line) => ({ id: line.id, revision: line.revision, price: prices[line.id] ?? '' })) }), 'Direct order terms saved.')
        rows = result.rows
        setSavedRows(rows)
      }
      await send(rows!)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send direct order.'); setConfirming(false) }
    finally { setBusy(false) }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (savedRows) { void place(); return }
    setChecked(true)
    if (!valid) { setConfirming(false); return }
    if (confirming) void place()
    else setConfirming(true)
  }
  const priceInput = (line: StdLine) => {
    const problem = checked || touched.prices[line.id] ? priceProblem(line) : undefined
    return <div>
      <Affix before="₹"><input type="text" inputMode="decimal" className={fieldClass} placeholder="Optional" aria-label={`Unit price for ${line.part.partNo}`} aria-invalid={!!problem} aria-describedby={problem ? `std-direct-price-${line.id}` : undefined} value={prices[line.id] ?? ''} onChange={(event) => { setPrices((before) => ({ ...before, [line.id]: event.target.value })); setTouched((before) => ({ ...before, prices: { ...before.prices, [line.id]: true } })); change() }} /></Affix>
      <FieldError id={`std-direct-price-${line.id}`}>{problem}</FieldError>
    </div>
  }
  const amountOf = (line: StdLine) => lineAmount(line) === null ? '—' : money(lineAmount(line)!)

  return <Window id="std-direct" size="l" title="Direct order" line={`${lines.length} ${lines.length === 1 ? 'part' : 'parts'} · One purchase order to one vendor, without quotation`} closeLabel="Close direct order" busy={busy} onClose={onClose} onSubmit={submit}
    summary={savedRows ? 'Order terms saved · Email needs attention' : confirming ? 'Check the details above before sending.' : 'Nothing is sent until you confirm.'}
    actions={<>
      <Button disabled={busy} onClick={confirming && !savedRows ? () => setConfirming(false) : onClose}>{confirming && !savedRows ? 'Back' : 'Cancel'}</Button>
      <Button type="submit" kind="main" icon={savedRows ? I.back : I.send} busy={busy} busyLabel="Working…">{savedRows ? 'Retry sending' : confirming ? 'Send PO' : 'Review direct order'}</Button>
    </>}>
    <fieldset disabled={busy || !!savedRows}>
      <Group columns={2}>
        <Field label="Vendor" hint={vendor ? <>PO email: {vendor.email}</> : hasHardware(data.vendors) ? 'Hardware vendors' : NO_HARDWARE} error={(checked || touched.vendor) && vendorProblem}><Select id="std-direct-vendor" required value={vendorCode} onChange={(event) => { setVendorCode(event.target.value); setTouched((before) => ({ ...before, vendor: true })); change() }}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code} data-note={item.email || 'Email missing'}>{item.name} ({item.code})</option>)}</Select></Field>
        <Field label="Delivery date" hint="The agreed arrival date." error={(checked || touched.date) && dateProblem}><DateInput id="std-direct-date" required min={today} max={plusDays(today, LIMITS.daysAhead)} value={deliveryDate} onChange={(event) => { setDeliveryDate(event.target.value); setTouched((before) => ({ ...before, date: true })); change() }} /></Field>
      </Group>
      <Group title="Parts and pricing" aside={`${orderedQty.toLocaleString('en-IN')} units`} line="Unit prices are optional. Leave blank for a quantities-only PO.">
        {lines.length === 1 ? <article className="grid items-start gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_200px]">
          <div className="min-w-0"><b className="font-semibold text-ink">{lines[0].part.partNo}</b><span className="block break-words">{lines[0].part.description}</span><span className="block text-small text-muted">Order quantity {lines[0].orderQty.toLocaleString('en-IN')}</span></div>
          <div>{priceInput(lines[0])}<p className="mt-1.5 flex justify-between text-small text-muted">Line amount <b className="font-semibold text-ink tabular-nums">{amountOf(lines[0])}</b></p></div>
        </article> : <div className="overflow-x-auto"><table className="ui-mini" data-stack="">
          <thead><tr><th scope="col">Part</th><th scope="col" className="n">Qty</th><th scope="col">Unit price</th><th scope="col" className="n">Amount</th></tr></thead>
          <tbody>{lines.map((line) => <tr key={line.id}><th scope="row">{line.part.partNo}<span className="block break-words text-small font-normal text-muted">{line.part.description}</span></th><td className="n" data-unit="pcs">{line.orderQty.toLocaleString('en-IN')}</td><td className="w-44">{priceInput(line)}</td><td className="n">{amountOf(line)}</td></tr>)}</tbody>
        </table></div>}
      </Group>
      <Group title="PO terms" aside="Optional" line="Wording for the vendor email, up to 50 words each. Delivery is separate from the required delivery date."><StdPoTermsFields id="std-direct-po" value={poTerms} onChange={(next) => { setPoTerms(next); change() }} disabled={busy || !!savedRows} /></Group>
    </fieldset>
    <section aria-label="Order summary" className="grid gap-3 border-t border-hair pt-4">
      {invalidPrice ? <p className="text-problem-ink">Check unit prices before reviewing this PO.</p> : <StdPoTotals totals={totals} />}
      {unpriced.length > 0 && <Message signal="todo" live={false}>{unpriced.length} {unpriced.length === 1 ? 'part has' : 'parts have'} no price. The sent PO will show quantities only, including for priced parts.</Message>}
    </section>
    {confirming && vendor && <section role="group" aria-label="Confirm the purchase order" className="grid gap-3">
      <Message signal="hold" live={false} title="Review before sending">One PO for <b>{lines.length} {lines.length === 1 ? 'part' : 'parts'}</b> will be emailed to <b>{vendor.name}</b> ({vendor.email}) for delivery on <b>{deliveryDate}</b>{unpriced.length > 0 && ', with quantities only'}. Sending locks the vendor and terms until the Director cancels the PO.</Message>
      <StdPoTermsReview value={poTerms} />
    </section>}
    {error && <Message>{error}{savedRows ? ' The order is saved; check uncertain dispatches before retrying the email.' : ''}</Message>}
  </Window>
}
