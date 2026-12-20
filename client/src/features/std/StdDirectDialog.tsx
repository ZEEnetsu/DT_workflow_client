import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AlertCircle, Check, ChevronDown, LockKeyhole, PackageOpen, RotateCcw, Search, Send, X, Zap } from 'lucide-react'
import { dueDayIssue, emailIssue, LIMITS, moneyIssue, todayIst } from '../../domain/input-rules'
import { dialogClass, fieldClass, useModal } from '../../shared/components/Dialog'
import { BusyIcon, money } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { sendStdMail, stdAction, type StdLine, type StdView } from './std-api'
import { useStdOrder } from './StdOrderScope'
import type { PurchaseAction } from './StdPurchase'
import { cleanPoTerms, poTermsInvalid, poTotals, StdPoTermsFields, StdPoTermsReview, StdPoTotals } from './StdPoTerms'
import type { StdPoTerms } from './std-api'

type Vendor = StdView['vendors'][number]
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const fieldError = 'aria-invalid:outline-danger'

function vendorIssue(vendor?: Vendor) {
  if (!vendor) return 'Choose a vendor.'
  if (!vendor.email?.trim() || emailIssue(vendor.email)) return vendor.external ? `${vendor.name} needs a valid email address before a PO can be sent. Edit the external vendor details on this order.` : `${vendor.name} needs a valid email address before a PO can be sent. Ask the Director to update the vendor directory.`
  return undefined
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id} className="mt-1.5 flex items-start gap-1.5 text-small text-danger-ink"><AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{message}</p> : null
}

/** One combined STD purchase order, with the existing save-then-email retry path. */
export function StdDirectDialog({ lines, data, act, onClose }: { lines: StdLine[]; data: StdView; act: PurchaseAction; onClose: () => void }) {
  const { code } = useStdOrder()
  const listId = useId()
  const [vendorCode, setVendorCode] = useState('')
  const [vendorQuery, setVendorQuery] = useState('')
  const [vendorOpen, setVendorOpen] = useState(false)
  const [vendorIndex, setVendorIndex] = useState(0)
  const [deliveryDate, setDeliveryDate] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [poTerms, setPoTerms] = useState<StdPoTerms>({})
  const [touched, setTouched] = useState({ vendor: false, date: false, prices: {} as Record<string, boolean> })
  const [checked, setChecked] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [savedRows, setSavedRows] = useState<{ id: string; revision: number }[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const modal = useModal(onClose, busy)
  const today = todayIst()
  const vendor = data.vendors.find((item) => item.code === vendorCode)
  const choices = [...data.vendors].sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  const filtered = choices.filter((item) => `${item.name} ${item.code}`.toLowerCase().includes(vendorQuery.trim().toLowerCase()))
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
  const chooseVendor = (item: Vendor) => {
    setVendorCode(item.code); setVendorQuery(item.name); setVendorOpen(false); setTouched((before) => ({ ...before, vendor: true })); change()
  }
  const vendorKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); setVendorOpen(true)
      setVendorIndex((index) => Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), Math.max(filtered.length - 1, 0)))
    } else if (event.key === 'Enter' && vendorOpen && filtered[vendorIndex]) {
      event.preventDefault(); chooseVendor(filtered[vendorIndex])
    } else if (event.key === 'Escape') {
      event.stopPropagation(); setVendorOpen(false)
    } else if (event.key === 'Tab') setVendorOpen(false)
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
      <div className="relative"><span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body font-semibold text-muted" aria-hidden="true">₹</span><input id={`std-direct-price-${line.id}-input`} type="text" inputMode="decimal" className={`${fieldClass} ${fieldError} !pl-7`} placeholder="Optional" aria-label={`Unit price for ${line.part.partNo}`} aria-invalid={!!problem} aria-describedby={problem ? `std-direct-price-${line.id}` : undefined} value={prices[line.id] ?? ''} disabled={busy || !!savedRows} onChange={(event) => { setPrices((before) => ({ ...before, [line.id]: event.target.value })); setTouched((before) => ({ ...before, prices: { ...before.prices, [line.id]: true } })); change() }} /></div>
      <FieldError id={`std-direct-price-${line.id}`} message={problem} />
    </div>
  }

  return <dialog {...modal} aria-labelledby="std-direct-title" className={`${dialogClass} max-w-[840px] !p-0`}>
    <header className="flex items-start justify-between gap-4 border-b border-line-soft bg-surface-soft px-5 py-5 sm:px-7 sm:py-6">
      <div className="flex items-start gap-3.5"><span className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-ink"><Zap size={21} aria-hidden="true" /></span><div><p className="m-0 text-small font-bold text-accent-ink">Without quotation</p><h2 id="std-direct-title" className="mt-1 text-head font-bold tracking-tight sm:text-title">Direct order</h2><p className="mt-1 text-body text-muted">{lines.length} {lines.length === 1 ? 'part' : 'parts'} · One purchase order to one vendor</p></div></div>
      <button type="button" className={tw('icon-button')} aria-label="Close direct order" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <form onSubmit={submit} noValidate>
      <div className="space-y-6 px-5 py-6 sm:px-7 sm:py-7">
        <section aria-labelledby="std-direct-terms-title"><div className="mb-3"><h3 id="std-direct-terms-title" className="text-body font-bold text-ink">Order details</h3><p className="mt-0.5 text-small text-muted">Choose who receives the PO and when the parts should arrive.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0"><label htmlFor="std-direct-vendor" className="mb-1.5 block text-small font-bold text-ink-soft">Vendor <span className="text-danger-ink">*</span></label><div className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { setVendorOpen(false); setTouched((before) => ({ ...before, vendor: true })) } }}>
              <Search size={16} className="pointer-events-none absolute left-3 top-3.5 z-10 text-muted" aria-hidden="true" />
              <input id="std-direct-vendor" type="text" role="combobox" aria-autocomplete="list" aria-expanded={vendorOpen} aria-controls={listId} aria-activedescendant={vendorOpen && filtered[vendorIndex] ? `${listId}-${vendorIndex}` : undefined} aria-invalid={!!((checked || touched.vendor) && vendorProblem)} aria-describedby={checked || touched.vendor ? 'std-direct-vendor-error' : undefined} className={`${fieldClass} ${fieldError} !pl-10 !pr-9`} placeholder="Search vendor name or code" value={vendorQuery} disabled={busy || !!savedRows} onFocus={(event) => { setVendorOpen(true); event.currentTarget.select() }} onChange={(event) => { setVendorQuery(event.target.value); setVendorCode(''); setVendorOpen(true); setVendorIndex(0); setTouched((before) => ({ ...before, vendor: true })); change() }} onKeyDown={vendorKeys} />
              <ChevronDown size={15} className="pointer-events-none absolute right-3 top-3.5 text-muted" aria-hidden="true" />
              {vendorOpen && !busy && !savedRows && <div id={listId} role="listbox" aria-label="Vendors" className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-xl">{filtered.length ? filtered.map((item, index) => <button key={item.code} id={`${listId}-${index}`} type="button" role="option" aria-selected={item.code === vendorCode} className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-body hover:bg-surface-hover ${index === vendorIndex ? 'bg-accent-soft' : ''}`} onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setVendorIndex(index)} onClick={() => chooseVendor(item)}><span className="min-w-0"><span className="block truncate font-semibold text-ink">{item.name}</span><span className="block truncate text-small text-muted">{item.code} · {item.email || 'Email missing'}</span></span>{item.code === vendorCode && <Check size={15} className="shrink-0 text-accent-ink" aria-hidden="true" />}</button>) : <p className="px-3 py-3 text-body text-muted">No matching vendors.</p>}</div>}
            </div><FieldError id="std-direct-vendor-error" message={checked || touched.vendor ? vendorProblem : undefined} />{vendor && !vendorProblem && <p className="mt-1.5 text-small text-muted">PO email: <span className="font-medium text-ink-soft">{vendor.email}</span></p>}</div>
            <div><label htmlFor="std-direct-date" className="mb-1.5 block text-small font-bold text-ink-soft">Delivery date <span className="text-danger-ink">*</span></label><input id="std-direct-date" type="date" required min={today} max={plusDays(today, LIMITS.daysAhead)} className={`${fieldClass} ${fieldError}`} value={deliveryDate} disabled={busy || !!savedRows} aria-invalid={!!((checked || touched.date) && dateProblem)} aria-describedby={checked || touched.date ? 'std-direct-date-error' : undefined} onChange={(event) => { setDeliveryDate(event.target.value); setTouched((before) => ({ ...before, date: true })); change() }} onBlur={() => setTouched((before) => ({ ...before, date: true }))} /><FieldError id="std-direct-date-error" message={checked || touched.date ? dateProblem : undefined} /><p className="mt-1.5 text-small text-muted">Select the agreed arrival date.</p></div>
          </div>
        </section>
        <section aria-labelledby="std-direct-parts-title"><div className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><h3 id="std-direct-parts-title" className="text-body font-bold text-ink">Parts and pricing</h3><p className="mt-0.5 text-small text-muted">Unit prices are optional. Leave blank for a quantities-only PO.</p></div><span className="rounded-full bg-surface-soft px-3 py-1 text-small font-semibold text-ink-soft">{orderedQty.toLocaleString('en-IN')} units</span></div>
          {lines.length === 1 ? <article className="grid gap-4 rounded-2xl border border-line bg-surface-soft p-4 sm:grid-cols-[minmax(0,1fr)_minmax(170px,210px)] sm:p-5"><div className="min-w-0"><p className="m-0 text-small font-bold text-accent-ink">{lines[0].part.partNo}</p><p className="mt-1.5 break-words text-head font-semibold leading-snug text-ink">{lines[0].part.description}</p><p className="mt-2 text-small text-muted">Order quantity <strong className="text-ink">{lines[0].orderQty.toLocaleString('en-IN')}</strong></p></div><div><label className="mb-1.5 block text-small font-bold text-ink-soft" htmlFor={`std-direct-price-${lines[0].id}-input`}>Unit price <span className="font-normal text-muted">(optional)</span></label>{priceInput(lines[0])}<p className="mt-2 text-right text-small text-muted">Line amount <strong className="ml-1 text-body text-ink">{lineAmount(lines[0]) === null ? '—' : money(lineAmount(lines[0])!)}</strong></p></div></article>
            : <div className="relative isolate max-h-72 overflow-auto rounded-2xl border border-line scroll-pt-12"><table className="w-full min-w-[620px] text-left text-body"><thead className="sticky top-0 z-20 bg-surface-soft text-small text-muted"><tr><th className="bg-surface-soft px-4 py-3 font-bold">Part</th><th className="bg-surface-soft px-4 py-3 text-right font-bold">Qty</th><th className="w-44 bg-surface-soft px-4 py-3 font-bold">Unit price</th><th className="bg-surface-soft px-4 py-3 text-right font-bold">Amount</th></tr></thead><tbody>{lines.map((line) => <tr key={line.id} className="border-t border-line-soft align-top"><td className="px-4 py-3"><span className="block font-bold text-accent-ink">{line.part.partNo}</span><span className="mt-0.5 block max-w-72 break-words text-ink-soft">{line.part.description}</span></td><td className="px-4 py-3 text-right font-semibold">{line.orderQty.toLocaleString('en-IN')}</td><td className="px-4 py-2">{priceInput(line)}</td><td className="px-4 py-3 text-right font-semibold">{lineAmount(line) === null ? '—' : money(lineAmount(line)!)}</td></tr>)}</tbody></table></div>}
        </section>
        <section aria-labelledby="std-direct-po-terms-title"><div className="mb-3"><h3 id="std-direct-po-terms-title" className="text-body font-bold text-ink">PO terms</h3><p className="mt-0.5 text-small text-muted">Optional wording for the vendor email. Each field allows up to 50 words; Delivery is separate from the required delivery date.</p></div><StdPoTermsFields id="std-direct-po" value={poTerms} onChange={(next) => { setPoTerms(next); change() }} disabled={busy || !!savedRows} /></section>
        <section aria-label="Order summary" className="rounded-2xl border border-line bg-surface-soft px-4 py-4 sm:px-5"><p className="m-0 text-small font-bold text-muted">Order summary</p><p className="mt-1 text-body text-ink-soft">{lines.length} {lines.length === 1 ? 'part' : 'parts'} · {orderedQty.toLocaleString('en-IN')} units</p><div className="mt-3 max-w-sm">{invalidPrice ? <p className="text-body font-semibold text-danger-ink">Check unit prices before reviewing this PO.</p> : <StdPoTotals totals={totals} />}</div>{unpriced.length > 0 && <p className="mt-3 flex items-start gap-2 border-t border-line-soft pt-3 text-small leading-relaxed text-warning-ink"><PackageOpen size={15} className="shrink-0" aria-hidden="true" />{unpriced.length} {unpriced.length === 1 ? 'part has' : 'parts have'} no price. The sent PO will show quantities only, including for priced parts.</p>}</section>
        {confirming && vendor && <section role="group" aria-label="Confirm the purchase order" className="rounded-2xl border border-accent-ink bg-accent-soft p-4 sm:p-5"><p className="m-0 text-small font-bold text-accent-ink">Review before sending</p><p className="mt-2 text-body text-ink">One PO for <strong>{lines.length} {lines.length === 1 ? 'part' : 'parts'}</strong> will be emailed to <strong>{vendor.name}</strong> ({vendor.email}) for delivery on <strong>{deliveryDate}</strong>.</p><div className="mt-3 border-t border-accent-ink/20 pt-3"><p className="mb-2 text-small font-bold text-accent-ink">Optional terms in the email</p><StdPoTermsReview value={poTerms} /></div><p className="mt-3 flex items-start gap-2 text-small leading-relaxed text-ink-soft"><LockKeyhole size={15} className="shrink-0" aria-hidden="true" />Sending locks the vendor and terms until the Director cancels the PO.</p>{unpriced.length > 0 && <p className="mt-2 text-small font-semibold text-warning-ink">This PO will include quantities only; no prices or calculated tax will appear.</p>}</section>}
        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-body text-danger-ink">{error}{savedRows ? ' The order is saved; check uncertain dispatches before retrying the email.' : ''}</p>}
      </div>
      <footer className="sticky bottom-0 z-10 flex flex-col-reverse gap-2 border-t border-line-soft bg-surface-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7"><p className="m-0 text-small text-muted">{savedRows ? 'Order terms saved · Email needs attention' : confirming ? 'Check the details above before sending.' : 'Nothing is sent until you confirm.'}</p><div className="flex justify-end gap-2"><button type="button" className={tw('button button-secondary')} disabled={busy} onClick={confirming && !savedRows ? () => setConfirming(false) : onClose}>{confirming && !savedRows ? 'Back' : 'Cancel'}</button><button type="submit" className={tw('button button-primary')} disabled={busy}><BusyIcon busy={busy} icon={savedRows ? RotateCcw : Send} />{busy ? 'Working…' : savedRows ? 'Retry sending' : confirming ? 'Send PO' : 'Review direct order'}</button></div></footer>
    </form>
  </dialog>
}
