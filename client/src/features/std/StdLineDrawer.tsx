import { useEffect, useRef, useState } from 'react'
import { dayLabel } from '../../domain/days'
import { dayIssue, dueDayIssue, moneyIssue } from '../../domain/input-rules'
import { money } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { Button } from '../../shared/ui/Button'
import { DateInput } from '../../shared/ui/DateInput'
import { Facts } from '../../shared/ui/Details'
import { Field } from '../../shared/ui/Field'
import { I } from '../../shared/ui/icons'
import { Message } from '../../shared/ui/Message'
import { PanelHead, SidePanel } from '../../shared/ui/SidePanel'
import { Note, Status } from '../../shared/ui/Status'
import { Changes } from '../../shared/ui/Window'
import { stdAction, type StdLine, type StdView } from './std-api'
import { stdDay } from './std-flow'
import { STAGE_SIGNAL, emailedCodes, manualCodes, stage, vendorNamer } from './std-quotes'
import { actualDateIssue, todayIndia, type OfflineRfqSlot } from './StdOfflineEdit'
import type { PurchaseAction } from './StdPurchase'

type Entry = { price: string; date: string }
const MAX_VENDORS = 5

const quoteOf = (line: StdLine, code: string) => line.quotes?.find((quote) => quote.vendorCode === code)
const entriesOf = (line: StdLine): Record<string, Entry> => Object.fromEntries(emailedCodes(line).map((code) => [code, { price: quoteOf(line, code)?.price ?? '', date: stdDay(quoteOf(line, code)?.expectedAt) ?? '' }]))
const slotsOf = (line: StdLine, name: (code: string) => string): OfflineRfqSlot[] => manualCodes(line).map((code) => ({
  vendorCode: code, name: name(code), requestedDate: stdDay(line.rfqSentTo?.[code]) ?? '', price: quoteOf(line, code)?.price ?? '', expectedAt: stdDay(quoteOf(line, code)?.expectedAt) ?? '',
}))
const day = (value: string) => value ? dayLabel(value) : ''
/** A price as typed: rounded only when it is a valid amount. */
const shownPrice = (value: string) => !value ? '' : moneyIssue(value, { label: 'Unit price' }) ? `₹${value}` : money(value)

/** Why this part's quotations can't be changed here, or null. */
function blockedBy(line: StdLine, data: StdView, unsaved: boolean) {
  if (data.order.status !== 'Active') return `This order is ${data.order.status.toLowerCase()}; its quotations are read-only.`
  if (!line.approvedAt) return 'The part is waiting for approval.'
  if (line.cancelledAt) return 'This part was cancelled.'
  if (line.poSentAt && line.poSource !== 'manual') return 'The purchase order is sent; its quotation is final.'
  if (unsaved) return 'Save or discard this part\'s changes on the sheet first.'
  return null
}

/**
 * One STD part beside the sheet: its facts, each emailed vendor's price and optional delivery date, and the RFQs made
 * off-system (vendor, request date, price, expected date). Everything is saved for this part in one step.
 */
export function StdLineDrawer({ line, data, busy, unsaved, start, act, onClose }: {
  line: StdLine; data: StdView; busy: boolean
  /** The part has edits on the sheet that are not saved yet. */
  unsaved: boolean
  start?: 'quotes'
  act: PurchaseAction
  onClose: () => void
}) {
  const name = vendorNamer(data)
  const section = useRef<HTMLFormElement>(null)
  const [entries, setEntries] = useState(() => entriesOf(line))
  const [slots, setSlots] = useState(() => slotsOf(line, name))
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [error, setError] = useState('')
  const reset = () => { setEntries(entriesOf(line)); setSlots(slotsOf(line, name)); setReason(''); setTried(false); setError('') }
  // A save here, on the sheet or by someone else starts the form again.
  useOnChange([line.id, line.revision], reset)
  useEffect(() => { if (start === 'quotes') section.current?.scrollIntoView?.({ block: 'start' }) }, [start, line.id])

  const blocked = blockedBy(line, data, unsaved)
  const direct = line.sourcing === 'Direct'
  const emailed = emailedCodes(line)
  const ordered = !!line.poSentAt
  const priceOpen = (code: string) => !blocked && !direct && !ordered && !!line.rfqSentTo?.[code]
  const offOpen = !blocked && !direct
  const canAdd = offOpen && !ordered && emailed.length + slots.length < MAX_VENDORS
  const savedEntries = entriesOf(line), savedSlots = slotsOf(line, name)
  const winnerSlot = slots.findIndex((slot) => !!slot.vendorCode && slot.vendorCode === line.chosenVendorCode)

  // The checks the server makes, shown at each field.
  const entryIssues = Object.fromEntries(emailed.map((code) => {
    const entry = entries[code], saved = savedEntries[code]
    return [code, {
      price: entry.price.trim() && entry.price.trim() !== saved.price.trim() ? moneyIssue(entry.price.trim(), { label: 'Unit price' }) : undefined,
      date: entry.date && entry.date !== saved.date ? dueDayIssue(entry.date, 'Delivery date') : undefined,
    }]
  }))
  const taken = (index: number) => {
    const text = slots[index].name.trim().toLocaleLowerCase('en')
    return !!text && (slots.some((slot, other) => other !== index && slot.name.trim().toLocaleLowerCase('en') === text) || emailed.some((code) => name(code).toLocaleLowerCase('en') === text))
  }
  const slotIssues = slots.map((slot, index) => ({
    name: !slot.name.trim() ? (tried ? 'Enter the vendor name.' : undefined) : taken(index) ? 'This vendor is already on this part.' : undefined,
    requestedDate: !slot.requestedDate ? (tried ? 'Enter the day the RFQ was made.' : undefined) : actualDateIssue(slot.requestedDate, 'Request date'),
    price: slot.price.trim() ? moneyIssue(slot.price.trim(), { label: 'Unit price' }) : undefined,
    expectedAt: slot.expectedAt
      ? dayIssue(slot.expectedAt, 'Expected date') || (slot.requestedDate && slot.expectedAt < slot.requestedDate ? 'Expected date must be on or after the request date.' : undefined)
      : line.poSource === 'manual' && index === winnerSlot ? 'The placed PO needs its delivery date.' : undefined,
  }))

  // What changes, for the review at the foot.
  const changes: { name: string; before?: string; after: string }[] = []
  for (const code of emailed) {
    const entry = entries[code], saved = savedEntries[code]
    if (entry.price.trim() !== saved.price.trim()) changes.push({ name: `${name(code)} · Unit price`, before: shownPrice(saved.price), after: shownPrice(entry.price.trim()) })
    if (entry.date !== saved.date) changes.push({ name: `${name(code)} · Delivery date`, before: day(saved.date), after: day(entry.date) })
  }
  slots.forEach((slot, index) => {
    const saved = savedSlots.find((item) => item.vendorCode && item.vendorCode === slot.vendorCode)
    const who = slot.name.trim() || `Off-system vendor ${index + 1}`
    if (!saved) { changes.push({ name: `${who} · New off-system RFQ`, after: [slot.requestedDate && `Requested ${day(slot.requestedDate)}`, shownPrice(slot.price.trim()), slot.expectedAt && `expected ${day(slot.expectedAt)}`].filter(Boolean).join(' · ') }); return }
    if (slot.name.trim() !== saved.name) changes.push({ name: `${saved.name} · Vendor`, before: saved.name, after: slot.name.trim() })
    if (slot.requestedDate !== saved.requestedDate) changes.push({ name: `${who} · Request date`, before: day(saved.requestedDate), after: day(slot.requestedDate) })
    if (slot.price.trim() !== saved.price.trim()) changes.push({ name: `${who} · Unit price`, before: shownPrice(saved.price), after: shownPrice(slot.price.trim()) })
    if (slot.expectedAt !== saved.expectedAt) changes.push({ name: `${who} · Expected date`, before: day(saved.expectedAt), after: day(slot.expectedAt) })
  })
  const offChanged = JSON.stringify(slots.map((slot) => ({ ...slot, name: slot.name.trim(), price: slot.price.trim() }))) !== JSON.stringify(savedSlots)
  // After an off-system PO, a new delivery day of its winner is a correction: the server asks why.
  const due = stdDay(line.revisedExpectedAt ?? line.expectedAt)
  const needsReason = line.poSource === 'manual' && winnerSlot >= 0 && !!slots[winnerSlot]?.expectedAt && slots[winnerSlot].expectedAt !== due
  const reasonProblem = needsReason && !reason.trim() ? 'Write why the delivery date changes.' : undefined
  const invalid = Object.values(entryIssues).some((item) => item.price || item.date) || slotIssues.some((item) => Object.values(item).some(Boolean))
    || slots.some((slot) => !slot.name.trim() || !slot.requestedDate) || !!reasonProblem

  const setEntry = (code: string, field: keyof Entry, value: string) => setEntries((before) => ({ ...before, [code]: { ...before[code], [field]: value } }))
  const setSlot = (index: number, change: Partial<OfflineRfqSlot>) => setSlots((before) => before.map((slot, at) => at === index ? { ...slot, ...change } : slot))
  const save = async () => {
    setTried(true); setError('')
    if (busy || blocked || !changes.length || invalid) return
    const body = {
      revision: line.revision,
      quotes: emailed.map((code) => ({ vendorCode: code, price: entries[code].price.trim(), expectedAt: entries[code].date })),
      ...(offChanged ? { offSystem: slots.map((slot) => ({ ...slot, name: slot.name.trim(), price: slot.price.trim() })) } : {}),
      reason: needsReason ? reason.trim() : '',
    }
    try { await act(() => stdAction(`orders/${encodeURIComponent(data.order.code)}/lines/${encodeURIComponent(line.id)}/quotations`, 'PUT', body), `Quotations saved for ${line.part.partNo}.`) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the quotations.') }
  }

  const current = stage(line)
  const winner = line.chosenVendorCode
  const prices = [...emailed.map((code) => entries[code].price), ...slots.map((slot) => slot.price)].map((price) => price.trim()).filter((price) => price && !moneyIssue(price, { label: 'Unit price' })).map(Number)
  const lowest = prices.length > 1 ? Math.min(...prices) : undefined
  const flags = (code: string | undefined, price: string) => <>
    {!!code && code === winner && <span className="ui-flags"><span data-s="done">Winner</span></span>}
    {lowest !== undefined && price.trim() !== '' && Number(price) === lowest && <span className="ui-flags"><span data-s="done">Lowest</span></span>}
  </>
  const externalNames = data.vendors.filter((vendor) => vendor.external).map((vendor) => vendor.name)
  const count = emailed.length + slots.length

  return <SidePanel label={`STD part ${line.part.partNo}`} onClose={onClose}>
    <div className="pn" data-row-editor>
      <PanelHead title={line.part.description || line.part.modelNo || line.part.partNo} line={[line.part.partNo, line.part.modelNo].filter(Boolean).join(' · ')} closeLabel="Close part details" onClose={onClose} />
      <div className="pn-body">
        <section className="pn-sec" aria-label="Part">
          <Facts items={[
            ['Stage', <Status signal={STAGE_SIGNAL[current]}>{current}</Status>],
            ['Order qty', line.orderQty],
            ['Sourcing', direct ? 'Direct order' : 'RFQ'],
            ['Winner', winner ? name(winner) : ''],
            ['Delivery date', day(stdDay(quoteOf(line, winner ?? '')?.expectedAt) ?? '')],
            ['Category', line.part.category],
            ['Make', line.part.make],
            ['Label No.', line.part.shortForm],
            ['Assembly', line.part.assemblyName],
          ]} />
        </section>
        <form ref={section} className="pn-sec pn-quotes" aria-label="Quotations" noValidate onSubmit={(event) => { event.preventDefault(); void save() }}>
          <h3>Quotations{!direct && <small>{count} of {MAX_VENDORS} vendors</small>}</h3>
          {blocked && <Note signal={unsaved ? 'todo' : 'hold'}>{blocked}</Note>}
          {direct ? <p>A direct order has no quotations. Its vendor, price and delivery date are on Purchase orders.</p> : <>
            {!count && <p>Choose vendors in the Vendors cell of the sheet and send the RFQ, or record an RFQ made off-system below.</p>}
            {emailed.length > 0 && <div className="pn-quote-sub"><b>Emailed RFQs</b><small>A price opens once the vendor has the RFQ.</small></div>}
            {emailed.length > 0 && <ul className="pn-quote-list" aria-label="Emailed RFQs">{emailed.map((code) => {
              const entry = entries[code], sentAt = stdDay(line.rfqSentTo?.[code])
              return <li key={code} className="pn-quote" data-won={code === winner || undefined}>
                <div className="pn-quote-head"><b>{name(code)}</b>{flags(code, entry.price)}<small>{sentAt ? `RFQ emailed ${day(sentAt)}` : 'Send the RFQ first; prices come from replies'}</small></div>
                <div className="pn-quote-fields">
                  <Field label="Unit price ₹" error={entryIssues[code].price}>
                    <input inputMode="decimal" autoComplete="off" placeholder="e.g. 1250.50" disabled={!priceOpen(code) || busy} value={entry.price} aria-label={`Unit price from ${name(code)}`} onChange={(event) => setEntry(code, 'price', event.target.value)} />
                  </Field>
                  <Field label="Delivery date" optional error={entryIssues[code].date}>
                    <DateInput away={false} disabled={!priceOpen(code) || busy} value={entry.date} aria-label={`Delivery date from ${name(code)}`} onChange={(event) => setEntry(code, 'date', event.target.value)} />
                  </Field>
                </div>
              </li>
            })}</ul>}
            {(slots.length > 0 || canAdd) && <div className="pn-quote-sub"><b>Off-system RFQs</b><small>Asked by phone, in person or another mailbox. No email is sent.</small></div>}
            {slots.length > 0 && <ul className="pn-quote-list" aria-label="Off-system RFQs">{slots.map((slot, index) => {
              const issues = slotIssues[index], label = slot.name.trim() || `off-system vendor ${index + 1}`
              return <li key={slot.vendorCode ?? `new-${index}`} className="pn-quote" data-won={(!!slot.vendorCode && slot.vendorCode === winner) || undefined}>
                <div className="pn-quote-head">
                  <b>{slot.vendorCode ? savedSlots.find((item) => item.vendorCode === slot.vendorCode)?.name : 'New off-system RFQ'}</b>{flags(slot.vendorCode, slot.price)}
                  {!slot.vendorCode && offOpen && <Button kind="quiet" icon={I.x} className="ml-auto" disabled={busy} aria-label={`Remove new off-system RFQ ${index + 1}`} onClick={() => setSlots((before) => before.filter((_, at) => at !== index))}>Remove</Button>}
                  <small>{slot.vendorCode ? `Recorded off-system · can be corrected, not removed` : 'Saved with this part'}</small>
                </div>
                <div className="pn-quote-fields">
                  <Field label="Vendor" className="ui-wide" error={issues.name}>
                    <input list="std-external-vendors" autoComplete="off" maxLength={250} disabled={!offOpen || busy} value={slot.name} aria-label={`Vendor of ${slot.vendorCode ? label : `new off-system RFQ ${index + 1}`}`} onChange={(event) => setSlot(index, { name: event.target.value })} />
                  </Field>
                  <Field label="Request date" error={issues.requestedDate}>
                    <DateInput away={false} max={todayIndia()} disabled={!offOpen || busy} value={slot.requestedDate} aria-label={`Request date from ${label}`} onChange={(event) => setSlot(index, { requestedDate: event.target.value })} />
                  </Field>
                  <Field label="Unit price ₹" optional error={issues.price}>
                    <input inputMode="decimal" autoComplete="off" placeholder="e.g. 1250.50" disabled={!offOpen || busy} value={slot.price} aria-label={`Unit price from ${label}`} onChange={(event) => setSlot(index, { price: event.target.value })} />
                  </Field>
                  <Field label="Expected date" optional={!(line.poSource === 'manual' && index === winnerSlot)} error={issues.expectedAt}>
                    <DateInput away={false} min={slot.requestedDate || undefined} disabled={!offOpen || busy} value={slot.expectedAt} aria-label={`Expected date from ${label}`} onChange={(event) => setSlot(index, { expectedAt: event.target.value })} />
                  </Field>
                </div>
              </li>
            })}</ul>}
            {externalNames.length > 0 && <datalist id="std-external-vendors">{externalNames.map((item) => <option key={item} value={item} />)}</datalist>}
            {canAdd && <div><Button icon={I.plus} disabled={busy} onClick={() => setSlots((before) => [...before, { name: '', requestedDate: todayIndia(), price: '', expectedAt: '' }])}>Add off-system RFQ</Button></div>}
            {offOpen && ordered && <p className="text-small text-muted">An off-system PO is placed: its RFQs can be corrected, and no vendor can be added.</p>}
          </>}
          {!blocked && changes.length > 0 && <div className="pn-quote-save">
            <Changes count label="Quotation changes" items={changes} />
            {needsReason && <Field label="Reason for the delivery-date correction" hint="Kept in the part's history." error={tried ? reasonProblem : undefined}>
              <textarea rows={2} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>}
            {error && <Message>{error}</Message>}
            <div className="pn-quote-acts">
              <Button disabled={busy} onClick={reset}>Reset</Button>
              <Button type="submit" kind="main" busy={busy} busyLabel="Saving…" disabled={tried && invalid}>Save quotations</Button>
            </div>
          </div>}
        </form>
      </div>
    </div>
  </SidePanel>
}
