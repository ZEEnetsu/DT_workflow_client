import { useEffect, useRef } from 'react'
import { dayLabel } from '../../domain/days'
import { moneyIssue, QUOTATION_REF_MAX } from '../../domain/input-rules'
import { Button } from '../../shared/ui/Button'
import { DateInput } from '../../shared/ui/DateInput'
import { Facts } from '../../shared/ui/Details'
import { Field } from '../../shared/ui/Field'
import { I } from '../../shared/ui/icons'
import { PanelHead, SidePanel } from '../../shared/ui/SidePanel'
import { Note, Status } from '../../shared/ui/Status'
import { Changes } from '../../shared/ui/Window'
import type { StdLine, StdView } from './std-api'
import { stdDay } from './std-flow'
import { STAGE_SIGNAL, draftChanges, draftIssues, draftSlots, emailedCodes, stage, vendorNamer, type Draft } from './std-quotes'
import { todayIndia, type OfflineRfqSlot } from './StdOfflineEdit'
import { stdPartLines } from './StdPartCell'

const MAX_VENDORS = 5
const day = (value: string) => value ? dayLabel(value) : ''

/** Why this part's quotations can't be changed here, or null. */
function blockedBy(line: StdLine, data: StdView) {
  if (data.order.status !== 'Active') return `This order is ${data.order.status.toLowerCase()}; its quotations are read-only.`
  if (!line.approvedAt) return 'The part is waiting for approval.'
  if (line.cancelledAt) return 'This part was cancelled.'
  if (line.poSentAt && line.poSource !== 'manual') return 'The purchase order is sent; its quotation is final.'
  return null
}

/**
 * One STD part beside the quotation sheet: its facts, each emailed vendor's price and optional delivery date, and the
 * RFQs made off-system. What is typed here joins the sheet's edits and is saved with them, by Save at its foot.
 */
export function StdLineDrawer({ line, data, draft, start, onChange, onClose }: {
  line: StdLine; data: StdView
  /** The part's edits as they stand: the sheet's and these. */
  draft: Draft
  start?: 'quotes'
  onChange: (next: Draft) => void
  onClose: () => void
}) {
  const name = vendorNamer(data)
  const section = useRef<HTMLFormElement>(null)
  useEffect(() => { if (start === 'quotes') section.current?.scrollIntoView?.({ block: 'start' }) }, [start, line.id])

  const blocked = blockedBy(line, data)
  const direct = line.sourcing === 'Direct'
  const emailed = emailedCodes(line)
  const ordered = !!line.poSentAt
  const slots = draftSlots(line, draft, name)
  const priceOpen = (code: string) => !blocked && !direct && !ordered && !!line.rfqSentTo?.[code] && draft.codes.includes(code)
  const offOpen = !blocked && !direct
  const canAdd = offOpen && !ordered && emailed.length + slots.length < MAX_VENDORS
  const issues = draftIssues(line, draft, name)
  const changes = draftChanges(line, draft, name)
  const winner = draft.winner

  const quoteOf = (code: string) => draft.quotes.find((quote) => quote.vendorCode === code)
  const setQuote = (code: string, change: { price?: string; expectedAt?: string; reference?: string }) => onChange({
    ...draft,
    quotes: draft.quotes.some((quote) => quote.vendorCode === code)
      ? draft.quotes.map((quote) => quote.vendorCode === code ? { ...quote, ...change } : quote)
      : [...draft.quotes, { vendorCode: code, price: '', expectedAt: '', ...change }],
  })
  const setSlots = (next: OfflineRfqSlot[]) => onChange({ ...draft, slots: next })
  const setSlot = (index: number, change: Partial<OfflineRfqSlot>) => setSlots(slots.map((slot, at) => at === index ? { ...slot, ...change } : slot))

  const current = stage(line)
  const prices = [...emailed.map((code) => quoteOf(code)?.price ?? ''), ...slots.map((slot) => slot.price)].map((price) => price.trim()).filter((price) => price && !moneyIssue(price, { label: 'Unit price' })).map(Number)
  const lowest = prices.length > 1 ? Math.min(...prices) : undefined
  const flags = (code: string | undefined, price: string) => <>
    {!!code && code === winner && <span className="ui-flags"><span data-s="done">Winner</span></span>}
    {lowest !== undefined && price.trim() !== '' && Number(price) === lowest && <span className="ui-flags"><span data-s="done">Lowest</span></span>}
  </>
  const externalNames = data.vendors.filter((vendor) => vendor.external).map((vendor) => vendor.name)
  const count = emailed.length + slots.length
  const savedSlot = (code?: string) => code ? line.rfqVendorCodes?.includes(code) : false

  return <SidePanel label={`STD part ${line.part.partNo}`} onClose={onClose}>
    <div className="pn" data-row-editor>
      <PanelHead title={stdPartLines(line.part).main} line={stdPartLines(line.part).rest} closeLabel="Close part details" onClose={onClose} />
      <div className="pn-body">
        <section className="pn-sec" aria-label="Part">
          <Facts items={[
            ['Stage', <Status signal={STAGE_SIGNAL[current]}>{current}</Status>],
            ['Order qty', line.orderQty],
            ['Sourcing', direct ? 'Direct order' : 'RFQ'],
            ['Winner', winner ? name(winner) : ''],
            ['Delivery date', day(quoteOf(winner)?.expectedAt ?? '')],
            ['Category', line.part.category],
            ['Make', line.part.make],
            ['Label No.', line.part.shortForm],
            ['Assembly', line.part.assemblyName],
          ]} />
        </section>
        <form ref={section} className="pn-sec pn-quotes" aria-label="Quotations" noValidate onSubmit={(event) => event.preventDefault()}>
          <h3>Quotations{!direct && <small>{count} of {MAX_VENDORS} vendors</small>}</h3>
          {blocked && <Note signal="hold">{blocked}</Note>}
          {direct ? <p>A direct order has no quotations. Its vendor, price and delivery date are on Purchase orders.</p> : <>
            {!count && <p>Choose vendors in the Vendors cell of the sheet and send the RFQ, or record an RFQ made off-system below.</p>}
            {emailed.length > 0 && <div className="pn-quote-sub"><b>Emailed RFQs</b><small>A price opens once the vendor has the RFQ.</small></div>}
            {emailed.length > 0 && <ul className="pn-quote-list" aria-label="Emailed RFQs">{emailed.map((code) => {
              const quote = quoteOf(code), sentAt = stdDay(line.rfqSentTo?.[code]), problem = issues.quotes[code]
              return <li key={code} className="pn-quote" data-won={code === winner || undefined}>
                <div className="pn-quote-head"><b>{name(code)}</b>{flags(code, quote?.price ?? '')}<small>{!draft.codes.includes(code) ? 'Taken off the Vendors cell; not saved yet' : sentAt ? `RFQ emailed ${day(sentAt)}` : 'Send the RFQ first; prices come from replies'}</small></div>
                <div className="pn-quote-fields">
                  <Field label="Unit price ₹" error={problem?.price}>
                    <input inputMode="decimal" autoComplete="off" placeholder="e.g. 1250.50" disabled={!priceOpen(code)} value={quote?.price ?? ''} aria-label={`Unit price from ${name(code)}`} onChange={(event) => setQuote(code, { price: event.target.value })} />
                  </Field>
                  <Field label="Delivery date" optional error={problem?.date}>
                    <DateInput away={false} disabled={!priceOpen(code)} value={quote?.expectedAt ?? ''} aria-label={`Delivery date from ${name(code)}`} onChange={(event) => setQuote(code, { expectedAt: event.target.value })} />
                  </Field>
                  <Field className="ui-wide" label="Quotation ref." optional hint="The vendor's quotation number and date, printed on the PO." error={problem?.reference}>
                    <input autoComplete="off" placeholder="e.g. APX/Q/77, 18 Dec 2026" maxLength={QUOTATION_REF_MAX} disabled={!priceOpen(code)} value={quote?.reference ?? ''} aria-label={`Quotation ref. from ${name(code)}`} onChange={(event) => setQuote(code, { reference: event.target.value })} />
                  </Field>
                </div>
              </li>
            })}</ul>}
            {(slots.length > 0 || canAdd) && <div className="pn-quote-sub"><b>Off-system RFQs</b><small>Asked by phone, in person or another mailbox. No email is sent.</small></div>}
            {slots.length > 0 && <ul className="pn-quote-list" aria-label="Off-system RFQs">{slots.map((slot, index) => {
              const problem = issues.slots[index], label = slot.name.trim() || `off-system vendor ${index + 1}`
              return <li key={slot.vendorCode ?? `new-${index}`} className="pn-quote" data-won={(!!slot.vendorCode && slot.vendorCode === winner) || undefined}>
                <div className="pn-quote-head">
                  <b>{savedSlot(slot.vendorCode) ? name(slot.vendorCode!) : 'New off-system RFQ'}</b>{flags(slot.vendorCode, slot.price)}
                  {!savedSlot(slot.vendorCode) && offOpen && <Button kind="quiet" icon={I.x} className="ml-auto" aria-label={`Remove new off-system RFQ ${index + 1}`} onClick={() => setSlots(slots.filter((_, at) => at !== index))}>Remove</Button>}
                  <small>{savedSlot(slot.vendorCode) ? 'Recorded off-system · can be corrected, not removed' : 'Saved with the sheet'}</small>
                </div>
                <div className="pn-quote-fields">
                  <Field label="Vendor" className="ui-wide" error={problem?.name}>
                    <input list="std-external-vendors" autoComplete="off" maxLength={250} disabled={!offOpen} value={slot.name} aria-label={`Vendor of ${savedSlot(slot.vendorCode) ? label : `new off-system RFQ ${index + 1}`}`} onChange={(event) => setSlot(index, { name: event.target.value })} />
                  </Field>
                  <Field label="Request date" error={problem?.requestedDate}>
                    <DateInput away={false} max={todayIndia()} disabled={!offOpen} value={slot.requestedDate} aria-label={`Request date from ${label}`} onChange={(event) => setSlot(index, { requestedDate: event.target.value })} />
                  </Field>
                  <Field label="Unit price ₹" optional error={problem?.price}>
                    <input inputMode="decimal" autoComplete="off" placeholder="e.g. 1250.50" disabled={!offOpen} value={slot.price} aria-label={`Unit price from ${label}`} onChange={(event) => setSlot(index, { price: event.target.value })} />
                  </Field>
                  <Field label="Expected date" optional={!(line.poSource === 'manual' && !!slot.vendorCode && slot.vendorCode === line.chosenVendorCode)} error={problem?.expectedAt}>
                    <DateInput away={false} min={slot.requestedDate || undefined} disabled={!offOpen} value={slot.expectedAt} aria-label={`Expected date from ${label}`} onChange={(event) => setSlot(index, { expectedAt: event.target.value })} />
                  </Field>
                </div>
              </li>
            })}</ul>}
            {externalNames.length > 0 && <datalist id="std-external-vendors">{externalNames.map((item) => <option key={item} value={item} />)}</datalist>}
            {canAdd && <div><Button icon={I.plus} onClick={() => setSlots([...slots, { name: '', requestedDate: todayIndia(), price: '', expectedAt: '' }])}>Add off-system RFQ</Button></div>}
            {offOpen && ordered && <p className="text-small text-muted">An off-system PO is placed: its RFQs can be corrected, and no vendor can be added.</p>}
          </>}
          {!blocked && changes.length > 0 && <div className="pn-quote-save">
            <Changes count label="Unsaved changes to this part" items={changes} />
            <p className="text-small text-muted">Saved with the sheet's other changes: <b>Save</b> at the foot of the sheet.{issues.needsReason ? ' The save asks why the delivery date changes.' : ''}</p>
          </div>}
        </form>
      </div>
    </div>
  </SidePanel>
}
