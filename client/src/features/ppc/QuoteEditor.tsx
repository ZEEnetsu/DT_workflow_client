import { useState } from 'react'
import { demoUsers } from '../../data/demo'
import { dayLabel, istToday } from '../../domain/days'
import { dueDayIssue, moneyIssue, reasonIssue } from '../../domain/input-rules'
import { changesBetween, isDirect, orderLock, requiresReason } from '../../domain/model'
import type { Part, Vendor, VendorFlow } from '../../domain/types'
import { shortDate } from '../../shared/components/ui'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { Button } from '../../shared/ui/Button'
import { DateInput } from '../../shared/ui/DateInput'
import { Field } from '../../shared/ui/Field'
import { Note } from '../../shared/ui/Status'
import { Changes } from '../../shared/ui/Window'
import { useAuth } from '../../state/auth'
import { useDemo } from '../../state/store'
import { VendorInfoButton } from './VendorDetails'

type Entry = { price: string; date: string }
const entriesOf = (flow: VendorFlow): Record<string, Entry> => Object.fromEntries(flow.selectedVendorCodes.filter(Boolean).map((code) => {
  const quote = flow.quotes.find((item) => item.vendorCode === code)
  return [code, { price: quote?.price ?? '', date: quote?.expectedDate ?? '' }]
}))

/** The part with the prices and dates typed here; quotes of other vendors stay as they are. */
function withQuotes(part: Part, entries: Record<string, Entry>): Part {
  const flow = part.ppc.vendor!
  const quotes = flow.quotes.map((quote) => entries[quote.vendorCode] ? { ...quote, price: entries[quote.vendorCode].price.trim(), expectedDate: entries[quote.vendorCode].date } : quote)
  for (const [code, entry] of Object.entries(entries)) {
    if (!quotes.some((quote) => quote.vendorCode === code) && (entry.price.trim() || entry.date)) quotes.push({ vendorCode: code, price: entry.price.trim(), expectedDate: entry.date })
  }
  return { ...part, ppc: { ...part.ppc, vendor: { ...flow, quotes } } }
}

/** Why the part's quotes can't be changed here, or null. */
function blockedBy(part: Part, unsaved: boolean, lock: string | null) {
  const flow = part.ppc.vendor!
  if (lock) return lock
  if (flow.orderSentAt && !isDirect(flow)) return 'The purchase order is sent; its quotation is final.'
  if (unsaved) return 'Save or discard this part\'s changes on the sheet first.'
  return null
}

/**
 * Each vendor's reply to the RFQ: a unit price and, if they gave one, a delivery date. Saved for this part alone, with
 * the same rules, reason and history as the sheet. A direct order has one vendor and its agreed price.
 */
export function QuoteEditor({ part, flow, vendors }: { part: Part; flow: VendorFlow; vendors: Vendor[] }) {
  const { state, drafts, savePart } = useDemo()
  const { has } = useAuth()
  const direct = isDirect(flow)
  const codes = flow.selectedVendorCodes.filter(Boolean)
  const [entries, setEntries] = useState(() => entriesOf(flow))
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  // What was saved meanwhile (here, on the sheet or by someone else) starts the form again.
  useOnChange([JSON.stringify(entriesOf(flow))], () => { setEntries(entriesOf(flow)); setReason(''); setTried(false) })

  const name = (code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
  const unsaved = Object.values(drafts).some((draft) => draft.patches[part.id])
  const blocked = blockedBy(part, unsaved, orderLock(state.machines, part.machineCode)?.reason ?? null)
  const sentAt = (code: string) => flow.rfqSentTo?.[code]
  // A direct order's price may still be filled in after its PO; its date and an RFQ's prices are final then.
  const open = (code: string) => !blocked && (direct || !!sentAt(code))
  const dateOpen = (code: string) => open(code) && !flow.orderSentAt

  const candidate = withQuotes(part, entries)
  const changes = changesBetween(part, candidate)
  const needsReason = changes.some(requiresReason)
  const issues = Object.fromEntries(codes.map((code) => {
    const saved = entriesOf(flow)[code] ?? { price: '', date: '' }, entry = entries[code] ?? { price: '', date: '' }
    return [code, {
      // A direct order's agreed price is required: every purchase order carries its unit price.
      price: direct && !entry.price.trim() ? (tried ? 'Enter the agreed unit price.' : undefined)
        : entry.price.trim() && entry.price.trim() !== saved.price.trim() ? moneyIssue(entry.price.trim(), { label: 'Unit price' }) : undefined,
      date: entry.date && entry.date !== saved.date ? dueDayIssue(entry.date, 'Delivery date') : undefined,
    }]
  }))
  const reasonProblem = needsReason ? reasonIssue(reason.trim()) : undefined
  const unpriced = direct && codes.some((code) => !entries[code]?.price.trim())
  const invalid = Object.values(issues).some((item) => item.price || item.date) || !!reasonProblem || unpriced
  const prices = codes.map((code) => entries[code]?.price.trim() ?? '').filter((price) => price && !moneyIssue(price, { label: 'Unit price' })).map(Number)
  const lowest = prices.length > 1 ? Math.min(...prices) : undefined

  if (!has('quotations:write')) return null
  const set = (code: string, field: keyof Entry, value: string) => setEntries((before) => ({ ...before, [code]: { ...(before[code] ?? { price: '', date: '' }), [field]: value } }))
  const save = async () => {
    setTried(true)
    if (busy || blocked || !changes.length || invalid) return
    setBusy(true)
    try { if (await savePart(candidate, needsReason ? reason.trim() : '', demoUsers.ppc)) { setReason(''); setTried(false) } } finally { setBusy(false) }
  }
  const label = (change: { field: string }) => {
    const [, code, kind] = /^Quote (.+) (price|delivery)$/.exec(change.field) ?? []
    return code ? `${name(code)} · ${kind === 'price' ? 'Unit price' : 'Delivery date'}` : change.field
  }
  // Prices already read "₹500"; dates are days.
  const shown = (change: { field: string }, value: string) => value === '—' || !value ? '' : change.field.endsWith(' price') ? value : shortDate(value)

  return <form className="pn-quotes" aria-label={direct ? 'Agreed price' : 'Record quotations'} onSubmit={(event) => { event.preventDefault(); void save() }}>
    {blocked && <Note signal={unsaved ? 'todo' : 'hold'}>{blocked}</Note>}
    <ul className="pn-quote-list">{codes.map((code) => {
      const entry = entries[code] ?? { price: '', date: '' }
      const vendor = vendors.find((item) => item.code === code)
      const won = flow.winningVendorCode === code && !direct
      const best = lowest !== undefined && !!entry.price.trim() && !moneyIssue(entry.price.trim(), { label: 'Unit price' }) && Number(entry.price) === lowest
      return <li key={code} className="pn-quote" data-won={won || undefined}>
        <div className="pn-quote-head">
          <b>{name(code)}</b>{vendor && <VendorInfoButton vendor={vendor} />}
          {won && <span className="ui-flags"><span data-s="done">Winner</span></span>}
          {best && <span className="ui-flags"><span data-s="done">Lowest</span></span>}
          <small>{direct ? 'Direct order' : sentAt(code) ? `RFQ sent ${dayLabel(istToday(new Date(sentAt(code)!)))}` : 'Send the RFQ first; prices come from replies'}</small>
        </div>
        <div className="pn-quote-fields">
          <Field label={direct ? 'Agreed price ₹' : 'Unit price ₹'} error={issues[code]?.price}>
            <input inputMode="decimal" autoComplete="off" placeholder="e.g. 1250.50" disabled={!open(code) || busy} value={entry.price} aria-label={`${direct ? 'Agreed' : 'Unit'} price from ${name(code)}`} onChange={(event) => set(code, 'price', event.target.value)} />
          </Field>
          <Field label="Delivery date" optional error={issues[code]?.date}>
            <DateInput away={false} disabled={!dateOpen(code) || busy} value={entry.date} aria-label={`Delivery date from ${name(code)}`} onChange={(event) => set(code, 'date', event.target.value)} />
          </Field>
        </div>
      </li>
    })}</ul>
    {!blocked && changes.length > 0 && <div className="pn-quote-save">
      <Changes count label="Quotation changes" items={changes.map((change) => ({ name: label(change), before: shown(change, change.before), after: shown(change, change.after) }))} />
      {needsReason && <Field label="Reason for the correction" hint="Kept in the part's history." error={tried ? reasonProblem : undefined}>
        <textarea rows={2} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>}
      <div className="pn-quote-acts">
        <Button disabled={busy} onClick={() => { setEntries(entriesOf(flow)); setReason(''); setTried(false) }}>Reset</Button>
        <Button type="submit" kind="main" busy={busy} busyLabel="Saving…" disabled={tried && invalid}>Save quotes</Button>
      </div>
    </div>}
  </form>
}
