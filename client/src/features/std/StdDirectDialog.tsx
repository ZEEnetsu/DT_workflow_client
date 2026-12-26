import { useState, type FormEvent } from 'react'
import { I } from '../../shared/ui/icons'
import { dayYearLabel } from '../../domain/days'
import { emailIssue, moneyIssue, todayIst } from '../../domain/input-rules'
import { fieldClass } from '../../shared/components/Dialog'
import { money } from '../../shared/components/ui'
import { sendStdMail, stdAction, type StdLine, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import type { PurchaseAction } from './StdPurchase'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import { NO_HARDWARE, hasHardware, poQtyIssue, poQtyRest, stdOnOrderElsewhere, stdPickable } from './std-quotes'
import { StdPartName, stdPartTitle } from './StdPartCell'
import type { StdPoTerms } from './std-api'
import { daysIssue, daysText, daysTyping, MAX_DISPATCH_DAYS, MAX_TRANSIT_DAYS, plusDays, profileTransit } from './std-lead'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, FieldError, Affix } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Select } from '../../shared/ui/Select'

type Vendor = StdView['vendors'][number]

function vendorIssue(vendor?: Vendor) {
  if (!vendor) return 'Choose a vendor.'
  if (!vendor.email?.trim() || emailIssue(vendor.email)) return vendor.external ? `${vendor.name} needs a valid email address before a PO can be sent. Edit the external vendor details on this order.` : `${vendor.name} needs a valid email address before a PO can be sent. Ask the Director to update the vendor directory.`
  return undefined
}

/**
 * One combined STD purchase order to one vendor, without quotations. Every part carries its own unit price and the
 * days the vendor agreed to dispatch it in after the PO; "Same dispatch days for every part" fills them in one go. Our
 * transit days, one for the vendor, come from its profile and can be changed. The existing save-then-email retry stays.
 * Each part's quantity starts at all of it: ordering fewer leaves the rest on a new line to order later, more is spare.
 */
export function StdDirectDialog({ lines, data, act, onClose }: { lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void }) {
  const { code } = useStdOrder()
  const [vendorCode, setVendorCode] = useState('')
  const [sameDays, setSameDays] = useState('')
  const [days, setDays] = useState<Record<string, string>>({})
  const [transit, setTransit] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((line) => [line.id, String(line.orderQty)])))
  const [poTerms, setPoTerms] = useState<StdPoTerms>({})
  const [touched, setTouched] = useState({ vendor: false, transit: false, days: {} as Record<string, boolean>, prices: {} as Record<string, boolean> })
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
  const priceOf = (line: StdLine) => prices[line.id]?.trim() ?? ''
  const daysOf = (line: StdLine) => days[line.id]?.trim() ?? ''
  const qtyText = (line: StdLine) => quantities[line.id]?.trim() ?? ''
  const qtyProblem = (line: StdLine) => qtyText(line) ? poQtyIssue(qtyText(line)) : 'Enter the quantity to order.'
  /** The pieces on this PO: the typed quantity, or all of the line while it is wrong. */
  const qtyOf = (line: StdLine) => qtyProblem(line) ? line.orderQty : Number(qtyText(line))
  const partial = lines.filter((line) => qtyOf(line) !== line.orderQty)
  const priceProblem = (line: StdLine) => priceOf(line) ? moneyIssue(priceOf(line), { label: 'Unit price' }) : 'Enter the unit price.'
  const daysProblem = (line: StdLine) => daysIssue(daysOf(line), 'Dispatch days', MAX_DISPATCH_DAYS, true)
  const transitProblem = daysIssue(transit, 'Transit days', MAX_TRANSIT_DAYS)
  const invalidPrice = lines.some((line) => !!priceOf(line) && !!priceProblem(line))
  const valid = !vendorProblem && !transitProblem && lines.every((line) => !priceProblem(line) && !daysProblem(line) && !qtyProblem(line)) && !poTermsInvalid(poTerms)
  // The dates if the PO goes today: dispatch after the vendor's days, arrival after our transit too.
  const transitDays = Number(transit) || 0
  const dispatchBy = (line: StdLine) => daysProblem(line) ? undefined : plusDays(today, Number(daysOf(line)))
  const arrival = (line: StdLine) => daysProblem(line) ? undefined : plusDays(today, Number(daysOf(line)) + transitDays)
  const lineAmount = (line: StdLine) => !priceProblem(line) ? Math.round(Number(priceOf(line)) * qtyOf(line) * 100) / 100 : null
  const totals = poTotals(lines.map((line) => ({ price: priceOf(line) || undefined, quantity: qtyOf(line) })))
  const orderedQty = lines.reduce((sum, line) => sum + qtyOf(line), 0)
  const shared = lines.every((line) => daysOf(line) && daysOf(line) === daysOf(lines[0])) ? daysOf(lines[0]) : ''
  const change = () => { setError(''); setConfirming(false) }
  const fillDays = (value: string) => {
    if (!daysTyping(value)) return
    setSameDays(value)
    if (value) setDays(Object.fromEntries(lines.map((line) => [line.id, value])))
    setTouched((before) => ({ ...before, days: Object.fromEntries(lines.map((line) => [line.id, true])) }))
    change()
  }
  // A chosen vendor brings its profile's transit days, until they are typed.
  const pickVendor = (next: string) => {
    setVendorCode(next)
    if (!touched.transit) { const profile = profileTransit(data.vendors, next); setTransit(profile === undefined ? '' : String(profile)) }
    setTouched((before) => ({ ...before, vendor: true }))
    change()
  }
  const profile = profileTransit(data.vendors, vendorCode)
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
        const result = await act(() => stdAction(`orders/${encodeURIComponent(code)}/direct-orders`, 'POST', { vendorCode, requestId: crypto.randomUUID(), ...(transit.trim() ? { transitDays: Number(transit) } : {}), rows: lines.map((line) => ({ id: line.id, revision: line.revision, price: priceOf(line), dispatchDays: Number(daysOf(line)), ...(qtyOf(line) !== line.orderQty ? { quantity: qtyOf(line) } : {}) })) }), 'Direct order terms saved.')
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
  const daysShown = (line: StdLine) => checked || touched.days[line.id] ? daysProblem(line) : undefined
  const transitShown = checked || touched.transit ? transitProblem : undefined
  // The controls alone: a Field around them adds the label and the error, a table cell adds the error itself.
  const priceControl = (line: StdLine, described?: string) => <Affix before="₹"><input type="text" inputMode="decimal" className={fieldClass} required aria-label={`Unit price for ${line.part.partNo}`} aria-invalid={!!priceShown(line)} aria-describedby={described} value={prices[line.id] ?? ''} onChange={(event) => { setPrices((before) => ({ ...before, [line.id]: event.target.value })); setTouched((before) => ({ ...before, prices: { ...before.prices, [line.id]: true } })); change() }} /></Affix>
  const daysControl = (line: StdLine, id?: string, described?: string) => <Affix after="days"><input id={id} type="text" inputMode="numeric" autoComplete="off" className={fieldClass} required placeholder="e.g. 4" aria-label={`Dispatch days for ${line.part.partNo}`} aria-invalid={!!daysShown(line)} aria-describedby={described} value={days[line.id] ?? ''}
    onChange={(event) => { const value = event.target.value; if (!daysTyping(value)) return; setDays((before) => ({ ...before, [line.id]: value })); setTouched((before) => ({ ...before, days: { ...before.days, [line.id]: true } })); change() }} /></Affix>
  // Quantity problems show at once: the field starts filled, so a wrong number is always one just typed.
  const qtyControl = (line: StdLine, id?: string, described?: string) => <Affix after="pcs"><input id={id} type="text" inputMode="numeric" autoComplete="off" className={fieldClass} required aria-label={`Quantity for ${line.part.partNo}`} aria-invalid={!!qtyProblem(line)} aria-describedby={described} value={quantities[line.id] ?? ''}
    onChange={(event) => { const value = event.target.value; if (!/^\d{0,7}$/.test(value)) return; setQuantities((before) => ({ ...before, [line.id]: value })); change() }} /></Affix>
  /** What the typed quantity leaves, and what is already on an earlier PO of this part. */
  const qtyNote = (line: StdLine) => {
    const rest = poQtyRest(line.orderQty, qtyText(line))
    const earlier = stdOnOrderElsewhere(line, data.lines)
    return [rest ? `Of ${line.orderQty.toLocaleString('en-IN')} · ${rest}` : `All ${line.orderQty.toLocaleString('en-IN')} still to order`, earlier && `${earlier} earlier`].filter(Boolean).join(' · ')
  }
  const qtyCell = (line: StdLine) => <>{qtyControl(line, undefined, `std-direct-qty-${line.id}`)}{qtyProblem(line) ? <FieldError id={`std-direct-qty-${line.id}`}>{qtyProblem(line)}</FieldError> : <span id={`std-direct-qty-${line.id}`} className="block text-small text-muted">{qtyNote(line)}</span>}</>
  /** When a part is due if the PO goes today. */
  const datesNote = (line: StdLine) => dispatchBy(line) ? <span className="block text-small text-muted">Dispatch by {dayYearLabel(dispatchBy(line)!)} · arrives {dayYearLabel(arrival(line)!)}</span> : null
  const priceCell = (line: StdLine) => <>{priceControl(line, priceShown(line) ? `std-direct-price-${line.id}` : undefined)}<FieldError id={`std-direct-price-${line.id}`}>{priceShown(line)}</FieldError></>
  const daysCell = (line: StdLine) => <>{daysControl(line, undefined, daysShown(line) ? `std-direct-days-${line.id}` : undefined)}<FieldError id={`std-direct-days-${line.id}`}>{daysShown(line)}</FieldError>{!daysShown(line) && datesNote(line)}</>
  const amountOf = (line: StdLine) => lineAmount(line) === null ? '—' : money(lineAmount(line)!)
  const one = lines.length === 1

  return <Window id="std-direct" size="l" title="Direct order" line={`${lines.length} ${one ? 'part' : 'parts'} · One purchase order to one vendor, without quotation`} closeLabel="Close direct order" busy={busy} onClose={onClose} onSubmit={submit}
    summary={savedRows ? 'Order terms saved · Email needs attention' : confirming ? 'Check the details above before sending.' : 'Nothing is sent until you confirm.'}
    actions={<>
      <Button disabled={busy} onClick={confirming && !savedRows ? () => setConfirming(false) : onClose}>{confirming && !savedRows ? 'Back' : 'Cancel'}</Button>
      <Button type="submit" kind="main" icon={savedRows ? I.back : I.send} busy={busy} busyLabel="Working…">{savedRows ? 'Retry sending' : confirming ? 'Send PO' : 'Review direct order'}</Button>
    </>}>
    <fieldset disabled={busy || !!savedRows}>
      <Group columns={2}>
        <Field label="Vendor" hint={vendor ? <>PO email: {vendor.email}</> : hasHardware(data.vendors) ? 'Hardware vendors' : NO_HARDWARE} error={(checked || touched.vendor) && vendorProblem}><Select id="std-direct-vendor" required value={vendorCode} onChange={(event) => pickVendor(event.target.value)}><option value="">Choose a vendor</option>{choices.map((item) => <option key={item.code} value={item.code} data-note={item.email || 'Email missing'}>{item.name} ({item.code})</option>)}</Select></Field>
        <Field label="Transit days" aside="Optional" hint={transitShown ? undefined : profile !== undefined && transit === String(profile) ? 'From the vendor profile. Ours, not sent to the vendor.' : 'Our days from the vendor to the plant; not sent to the vendor.'} error={transitShown}>
          <Affix after="days"><input id="std-direct-transit" type="text" inputMode="numeric" autoComplete="off" className={fieldClass} placeholder="e.g. 4" aria-invalid={!!transitShown} value={transit} onChange={(event) => { if (!daysTyping(event.target.value)) return; setTransit(event.target.value); setTouched((before) => ({ ...before, transit: true })); change() }} /></Affix>
        </Field>
        {!one && <Field label="Same dispatch days for every part" aside="Optional" hint="Fills every part's dispatch days; change any part below.">
          <Affix after="days"><input id="std-direct-same-days" type="text" inputMode="numeric" autoComplete="off" className={fieldClass} placeholder="e.g. 4" value={sameDays} onChange={(event) => fillDays(event.target.value)} /></Affix>
        </Field>}
      </Group>
      <Group title="Parts, prices and dispatch" aside={`${orderedQty.toLocaleString('en-IN')} units`} line="Each part needs its quantity, unit price and the days after the PO the vendor agreed to dispatch it in. Order fewer to leave the rest for later.">
        {one ? <article className="grid items-start gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,220px)]">
          <div className="min-w-0"><StdPartName part={lines[0].part} /><span className="block text-small text-muted">To order {lines[0].orderQty.toLocaleString('en-IN')}</span></div>
          <div className="grid gap-3">
            <Field label="Order now" hint={qtyNote(lines[0])} error={qtyProblem(lines[0])}>{qtyControl(lines[0], 'std-direct-qty')}</Field>
            <Field label="Unit price" error={priceShown(lines[0])}>{priceControl(lines[0])}</Field>
            <Field label="Dispatch in" hint={dispatchBy(lines[0]) ? `Dispatch by ${dayYearLabel(dispatchBy(lines[0])!)} · arrives ${dayYearLabel(arrival(lines[0])!)}` : 'Days after the PO, as the vendor agreed.'} error={daysShown(lines[0])}>{daysControl(lines[0], 'std-direct-days')}</Field>
            <p className="flex justify-between text-small text-muted">Line amount <b className="font-semibold text-ink tabular-nums">{amountOf(lines[0])}</b></p>
          </div>
        </article> : <div className="overflow-x-auto"><table className="ui-mini" data-stack="form">
          <thead><tr><th scope="col">Part</th><th scope="col">Order now</th><th scope="col">Unit price</th><th scope="col">Dispatch in</th><th scope="col" className="n">Amount</th></tr></thead>
          <tbody>{lines.map((line) => <tr key={line.id}><th scope="row"><StdPartName part={line.part} /></th><td className="w-40" data-label="Order now">{qtyCell(line)}</td><td className="w-40" data-label="Unit price">{priceCell(line)}</td><td className="w-56" data-label="Dispatch in">{daysCell(line)}</td><td className="n" data-label="Amount">{amountOf(line)}</td></tr>)}</tbody>
        </table></div>}
      </Group>
      <Group title="PO terms" aside="Optional" line="Wording for the vendor email, up to 50 words each. Each part's dispatch date is sent with it."><StdPoTermsFields id="std-direct-po" value={poTerms} onChange={(next) => { setPoTerms(next); change() }} disabled={busy || !!savedRows} /></Group>
    </fieldset>
    <section aria-label="Order summary" className="grid gap-3 border-t border-hair pt-4">
      {invalidPrice ? <p className="text-problem-ink">Check unit prices before reviewing this PO.</p> : <StdPoTotals totals={totals} />}
    </section>
    {confirming && vendor && <section role="group" aria-label="Confirm the purchase order" className="grid gap-3">
      <Message signal="hold" live={false} title="Review before sending">
        One PO for <b>{lines.length} {one ? 'part' : 'parts'}</b> will be emailed to <b>{vendor.name}</b> ({vendor.email}){shared ? <> for dispatch by <b>{dayYearLabel(dispatchBy(lines[0])!)}</b>, {daysText(Number(shared))} after the PO</> : ', with a dispatch date per part'}. {transitDays ? <>With {daysText(transitDays)} of transit, {shared ? <>it arrives by <b>{dayYearLabel(arrival(lines[0])!)}</b></> : 'each part arrives as listed'}. </> : null}Sending locks the vendor, prices and terms until the Director cancels the PO.
        {!shared && <ul className="mt-2 grid gap-1">{lines.map((line) => <li key={line.id} className="flex justify-between gap-3"><span>{stdPartTitle(line.part)} <small className="text-small text-muted">{line.part.partNo}</small></span><b className="tabular-nums">Dispatch {dayYearLabel(dispatchBy(line)!)}{transitDays ? ` · arrives ${dayYearLabel(arrival(line)!)}` : ''}</b></li>)}</ul>}
      </Message>
      {partial.length > 0 && <Message signal="hold" live={false} title="Part of the quantity">
        <ul className="grid gap-1">{partial.map((line) => <li key={line.id} className="flex justify-between gap-3"><span>{stdPartTitle(line.part)} <small className="text-small text-muted">{line.part.partNo}</small></span><b className="tabular-nums">{qtyOf(line)} of {line.orderQty} · {poQtyRest(line.orderQty, qtyText(line))}</b></li>)}</ul>
        {partial.some((line) => qtyOf(line) < line.orderQty) && <p className="mt-2">What stays to order moves to a new line of the same part, to order later from Get quotation or another direct order.</p>}
      </Message>}
      <StdPoTermsReview value={poTerms} />
    </section>}
    {error && <Message>{error}{savedRows ? ' The order is saved; check uncertain dispatches before retrying the email.' : ''}</Message>}
  </Window>
}
