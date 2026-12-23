import { useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import { dayYearLabel } from '../../domain/days'
import { dueDayIssue, emailIssue, LIMITS, moneyIssue, todayIst } from '../../domain/input-rules'
import { fieldClass } from '../../shared/components/Dialog'
import { money } from '../../shared/components/ui'
import { sendStdMail, stdAction, type StdLine, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import type { PurchaseAction } from './StdPurchase'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { NO_HARDWARE, hasHardware, stdPickable } from './std-quotes'
import { StdPartName, stdPartTitle } from './StdPartCell'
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

/**
 * One combined STD purchase order to one vendor, without quotations. Every part carries its own unit price and its
 * own delivery date; "Same date for every part" fills the dates in one go. The existing save-then-email retry stays.
 */
export function StdDirectDialog({ lines, data, act, onClose }: { lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void }) {
  const { code } = useStdOrder()
  const [vendorCode, setVendorCode] = useState('')
  const [sameDate, setSameDate] = useState('')
  const [dates, setDates] = useState<Record<string, string>>({})
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [poTerms, setPoTerms] = useState<StdPoTerms>({})
  const [touched, setTouched] = useState({ vendor: false, dates: {} as Record<string, boolean>, prices: {} as Record<string, boolean> })
  const [checked, setChecked] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [savedRows, setSavedRows] = useState<{ id: string; revision: number }[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const today = todayIst(), latest = plusDays(today, LIMITS.daysAhead)
  const vendor = data.vendors.find((item) => item.code === vendorCode)
  // Hardware vendors only, plus a vendor every chosen part already has.
  const choices = stdPickable(data.vendors, lines).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  const vendorProblem = vendorIssue(vendor)
  const priceOf = (line: StdLine) => prices[line.id]?.trim() ?? ''
  const dateOf = (line: StdLine) => dates[line.id] ?? ''
  const priceProblem = (line: StdLine) => priceOf(line) ? moneyIssue(priceOf(line), { label: 'Unit price' }) : 'Enter the unit price.'
  const dateProblem = (line: StdLine) => dateOf(line) ? dueDayIssue(dateOf(line)) : 'Choose a delivery date.'
  const invalidPrice = lines.some((line) => !!priceOf(line) && !!priceProblem(line))
  const valid = !vendorProblem && lines.every((line) => !priceProblem(line) && !dateProblem(line)) && !poTermsInvalid(poTerms)
  const lineAmount = (line: StdLine) => !priceProblem(line) ? Math.round(Number(priceOf(line)) * line.orderQty * 100) / 100 : null
  const totals = poTotals(lines.map((line) => ({ price: priceOf(line) || undefined, quantity: line.orderQty })))
  const orderedQty = lines.reduce((sum, line) => sum + line.orderQty, 0)
  const shared = lines.every((line) => dateOf(line) && dateOf(line) === dateOf(lines[0])) ? dateOf(lines[0]) : ''
  const change = () => { setError(''); setConfirming(false) }
  const fillDates = (value: string) => {
    setSameDate(value)
    if (value) setDates(Object.fromEntries(lines.map((line) => [line.id, value])))
    setTouched((before) => ({ ...before, dates: Object.fromEntries(lines.map((line) => [line.id, true])) }))
    change()
  }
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
        const result = await act(() => stdAction(`orders/${encodeURIComponent(code)}/direct-orders`, 'POST', { vendorCode, requestId: crypto.randomUUID(), rows: lines.map((line) => ({ id: line.id, revision: line.revision, price: priceOf(line), deliveryDate: dateOf(line) })) }), 'Direct order terms saved.')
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
  const priceShown = (line: StdLine) => checked || touched.prices[line.id] ? priceProblem(line) : undefined
  const dateShown = (line: StdLine) => checked || touched.dates[line.id] ? dateProblem(line) : undefined
  // The controls alone: a Field around them adds the label and the error, a table cell adds the error itself.
  const priceControl = (line: StdLine, described?: string) => <Affix before="₹"><input type="text" inputMode="decimal" className={fieldClass} required aria-label={`Unit price for ${line.part.partNo}`} aria-invalid={!!priceShown(line)} aria-describedby={described} value={prices[line.id] ?? ''} onChange={(event) => { setPrices((before) => ({ ...before, [line.id]: event.target.value })); setTouched((before) => ({ ...before, prices: { ...before.prices, [line.id]: true } })); change() }} /></Affix>
  const dateControl = (line: StdLine, id?: string, described?: string) => <DateInput id={id} required min={today} max={latest} aria-label={`Delivery date for ${line.part.partNo}`} aria-invalid={!!dateShown(line)} aria-describedby={described} value={dateOf(line)} onChange={(event) => { const value = event.target.value; setDates((before) => ({ ...before, [line.id]: value })); setTouched((before) => ({ ...before, dates: { ...before.dates, [line.id]: true } })); change() }} />
  const priceCell = (line: StdLine) => <>{priceControl(line, priceShown(line) ? `std-direct-price-${line.id}` : undefined)}<FieldError id={`std-direct-price-${line.id}`}>{priceShown(line)}</FieldError></>
  const dateCell = (line: StdLine) => <>{dateControl(line, undefined, dateShown(line) ? `std-direct-date-${line.id}` : undefined)}<FieldError id={`std-direct-date-${line.id}`}>{dateShown(line)}</FieldError></>
  const amountOf = (line: StdLine) => lineAmount(line) === null ? '—' : money(lineAmount(line)!)
  const one = lines.length === 1

  return <Window id="std-direct" size="l" title="Direct order" line={`${lines.length} ${one ? 'part' : 'parts'} · One purchase order to one vendor, without quotation`} closeLabel="Close direct order" busy={busy} onClose={onClose} onSubmit={submit}
    summary={savedRows ? 'Order terms saved · Email needs attention' : confirming ? 'Check the details above before sending.' : 'Nothing is sent until you confirm.'}
    actions={<>
      <Button disabled={busy} onClick={confirming && !savedRows ? () => setConfirming(false) : onClose}>{confirming && !savedRows ? 'Back' : 'Cancel'}</Button>
      <Button type="submit" kind="main" icon={savedRows ? I.back : I.send} busy={busy} busyLabel="Working…">{savedRows ? 'Retry sending' : confirming ? 'Send PO' : 'Review direct order'}</Button>
    </>}>
    <fieldset disabled={busy || !!savedRows}>
      <Group columns={one ? 1 : 2}>
        <Field label="Vendor" hint={vendor ? <>PO email: {vendor.email}</> : hasHardware(data.vendors) ? 'Hardware vendors' : NO_HARDWARE} error={(checked || touched.vendor) && vendorProblem}><Select id="std-direct-vendor" required value={vendorCode} onChange={(event) => { setVendorCode(event.target.value); setTouched((before) => ({ ...before, vendor: true })); change() }}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code} data-note={item.email || 'Email missing'}>{item.name} ({item.code})</option>)}</Select></Field>
        {!one && <Field label="Same date for every part" aside="Optional" hint="Fills every part's delivery date; change any part below."><DateInput id="std-direct-same-date" min={today} max={latest} value={sameDate} onChange={(event) => fillDates(event.target.value)} /></Field>}
      </Group>
      <Group title="Parts, prices and delivery" aside={`${orderedQty.toLocaleString('en-IN')} units`} line="Each part needs its unit price and the date the vendor agreed to deliver it.">
        {one ? <article className="grid items-start gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,220px)]">
          <div className="min-w-0"><StdPartName part={lines[0].part} /><span className="block text-small text-muted">Order quantity {lines[0].orderQty.toLocaleString('en-IN')}</span></div>
          <div className="grid gap-3">
            <Field label="Unit price" error={priceShown(lines[0])}>{priceControl(lines[0])}</Field>
            <Field label="Delivery date" hint="The agreed arrival date." error={dateShown(lines[0])}>{dateControl(lines[0], 'std-direct-date')}</Field>
            <p className="flex justify-between text-small text-muted">Line amount <b className="font-semibold text-ink tabular-nums">{amountOf(lines[0])}</b></p>
          </div>
        </article> : <div className="overflow-x-auto"><table className="ui-mini" data-stack="">
          <thead><tr><th scope="col">Part</th><th scope="col" className="n">Qty</th><th scope="col">Unit price</th><th scope="col">Delivery date</th><th scope="col" className="n">Amount</th></tr></thead>
          <tbody>{lines.map((line) => <tr key={line.id}><th scope="row"><StdPartName part={line.part} /></th><td className="n" data-unit="pcs">{line.orderQty.toLocaleString('en-IN')}</td><td className="w-40">{priceCell(line)}</td><td className="w-44">{dateCell(line)}</td><td className="n">{amountOf(line)}</td></tr>)}</tbody>
        </table></div>}
      </Group>
      <Group title="PO terms" aside="Optional" line="Wording for the vendor email, up to 50 words each. Each part's delivery date is sent with it."><StdPoTermsFields id="std-direct-po" value={poTerms} onChange={(next) => { setPoTerms(next); change() }} disabled={busy || !!savedRows} /></Group>
    </fieldset>
    <section aria-label="Order summary" className="grid gap-3 border-t border-hair pt-4">
      {invalidPrice ? <p className="text-problem-ink">Check unit prices before reviewing this PO.</p> : <StdPoTotals totals={totals} />}
    </section>
    {confirming && vendor && <section role="group" aria-label="Confirm the purchase order" className="grid gap-3">
      <Message signal="hold" live={false} title="Review before sending">
        One PO for <b>{lines.length} {one ? 'part' : 'parts'}</b> will be emailed to <b>{vendor.name}</b> ({vendor.email}){shared ? <> for delivery on <b>{dayYearLabel(shared)}</b></> : ', with a delivery date per part'}. Sending locks the vendor, prices and terms until the Director cancels the PO.
        {!shared && <ul className="mt-2 grid gap-1">{lines.map((line) => <li key={line.id} className="flex justify-between gap-3"><span>{stdPartTitle(line.part)} <small className="text-small text-muted">{line.part.partNo}</small></span><b className="tabular-nums">{dayYearLabel(dateOf(line))}</b></li>)}</ul>}
      </Message>
      <StdPoTermsReview value={poTerms} />
    </section>}
    {error && <Message>{error}{savedRows ? ' The order is saved; check uncertain dispatches before retrying the email.' : ''}</Message>}
  </Window>
}
