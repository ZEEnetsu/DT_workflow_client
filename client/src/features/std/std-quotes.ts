import { cleanLine, moneyIssue, quotationRefIssue } from '../../domain/input-rules'
import { dayLabel } from '../../domain/days'
import { money } from '../../shared/components/ui'
import type { Signal } from '../../shared/ui/Status'
import type { StdLine, StdQuote, StdView } from './std-api'
import { stdDay } from './std-flow'
import { daysIssue, leadLine, MAX_DISPATCH_DAYS, MAX_TRANSIT_DAYS, plusDays, quoteHasLead, typedDays } from './std-lead'
import { actualDateIssue, type OfflineRfqSlot } from './StdOfflineEdit'

/**
 * A part's unsaved quotation edits: its RFQ vendors, quotes (prices and lead times noted in its details; the winner's
 * lead time is set on the sheet too) and winner, from the sheet and the details. `slots` holds its off-system RFQs only
 * once the details changed them.
 */
export type Draft = { codes: string[]; quotes: StdQuote[]; winner: string; slots?: OfflineRfqSlot[]; /** Pieces for the next PO as typed (partial ordering); blank or absent orders all of the line. */ poQty?: string }
export const fromLine = (line: StdLine): Draft => ({ codes: [...line.rfqVendorCodes ?? []], quotes: (line.quotes ?? []).map((quote) => ({ ...quote, expectedAt: stdDay(quote.expectedAt) ?? '' })), winner: line.chosenVendorCode ?? '', ...(line.poQty !== undefined ? { poQty: String(line.poQty) } : {}) })

/** The most pieces one STD purchase order line may ask for, as on the server. */
export const MAX_STD_PO_QTY = 1_000_000
/** Why the typed PO quantity cannot be saved, or undefined. Blank orders all of the line. */
export function poQtyIssue(text?: string) {
  const value = text?.trim() ?? ''
  if (!value) return undefined
  const qty = Number(value)
  return /^\d+$/.test(value) && qty >= 1 && qty <= MAX_STD_PO_QTY ? undefined : `Order a whole number of pieces, 1 to ${MAX_STD_PO_QTY.toLocaleString('en-IN')}.`
}
/** What a typed PO quantity leaves: "2 stay to order", "2 spare", or '' for all of the line (or a wrong number). */
export function poQtyRest(orderQty: number, text?: string) {
  const value = text?.trim()
  if (!value || poQtyIssue(value)) return ''
  const qty = Number(value)
  return qty < orderQty ? `${orderQty - qty} stay to order` : qty > orderQty ? `${qty - orderQty} spare` : ''
}
/** "All 5", or "3 of 5 · 2 stay to order", or "7 · 2 spare". */
export function poQtyText(orderQty: number, text?: string) {
  const rest = poQtyRest(orderQty, text)
  if (!rest) return `All ${orderQty}`
  const qty = Number(text!.trim())
  return qty < orderQty ? `${qty} of ${orderQty} · ${rest}` : `${qty} · ${rest}`
}

/**
 * STD parts are bought from Hardware vendors. The vendors to offer: Hardware ones and this order's own external
 * vendors, plus any vendor the given parts already have (on every one of them), so an earlier choice can stay.
 */
export function stdPickable(vendors: StdView['vendors'], lines: readonly Pick<StdLine, 'rfqVendorCodes' | 'chosenVendorCode'>[] = []) {
  const kept = (code: string) => lines.length > 0 && lines.every((line) => !!line.rfqVendorCodes?.includes(code) || line.chosenVendorCode === code)
  return vendors.filter((vendor) => vendor.external === true || ('hardware' in vendor && vendor.hardware === true) || kept(vendor.code))
}
/** What a vendor picker says when no vendor in the directory is marked Hardware yet. */
export const NO_HARDWARE = 'No Hardware vendors yet. The Director marks a vendor\'s type as Hardware in the Vendors directory.'
export const hasHardware = (vendors: StdView['vendors']) => vendors.some((vendor) => 'hardware' in vendor && vendor.hardware === true)

export type Stage = 'Awaiting approval' | 'Needs vendors' | 'Ready for RFQ' | 'Awaiting quotation' | 'Lead time needed' | 'Ready for PO' | 'Direct order' | 'Ordered'
export const STAGES: readonly Stage[] = ['Awaiting approval', 'Needs vendors', 'Ready for RFQ', 'Awaiting quotation', 'Lead time needed', 'Ready for PO', 'Direct order', 'Ordered']
/** Purchase acts (todo), the part waits on a vendor or the PO page (active), or it is done. */
export const STAGE_SIGNAL: Record<Stage, Signal> = { 'Awaiting approval': 'idle', 'Needs vendors': 'todo', 'Ready for RFQ': 'todo', 'Awaiting quotation': 'active', 'Lead time needed': 'todo', 'Ready for PO': 'active', 'Direct order': 'active', Ordered: 'done' }

export function stage(line: StdLine): Stage {
  if (line.poSentAt) return 'Ordered'
  if (!line.approvedAt) return 'Awaiting approval'
  if (line.sourcing === 'Direct') return 'Direct order'
  if (line.chosenVendorCode) return quoteHasLead(line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)) ? 'Ready for PO' : 'Lead time needed'
  const codes = line.rfqVendorCodes ?? []
  if (!codes.length) return 'Needs vendors'
  return codes.some((code) => !line.rfqSentTo?.[code]) ? 'Ready for RFQ' : 'Awaiting quotation'
}

/** Vendors still waiting for the RFQ email. */
export const unsentCodes = (line: StdLine) => (line.rfqVendorCodes ?? []).filter((code) => !line.rfqSentTo?.[code])
export const pendingRfq = (line: StdLine) => !!line.approvedAt && !line.cancelledAt && !line.poSentAt && line.sourcing !== 'Direct' && unsentCodes(line).length > 0
/** Off-system RFQs were recorded without email; the rest are (or will be) emailed. */
export const manualCodes = (line: StdLine) => (line.rfqVendorCodes ?? []).filter((code) => line.rfqSource?.[code] === 'manual')
export const emailedCodes = (line: StdLine) => (line.rfqVendorCodes ?? []).filter((code) => line.rfqSource?.[code] !== 'manual')

export const vendorNamer = (data: StdView) => (code: string) => data.vendors.find((vendor) => vendor.code === code)?.name ?? code
export const pricedQuote = (quote?: StdQuote) => !!quote?.price && !moneyIssue(quote.price, { label: 'Unit price' })

/** The quotes of a part in brief: who is asked, who priced, the lowest, and every vendor for Excel. */
export function quoteSummary(line: Pick<StdLine, 'rfqVendorCodes' | 'quotes' | 'rfqSentTo'>, name: (code: string) => string) {
  const codes = line.rfqVendorCodes ?? []
  const quoteOf = (code: string) => line.quotes?.find((quote) => quote.vendorCode === code)
  const priced = codes.filter((code) => pricedQuote(quoteOf(code)))
  const lowest = priced.length ? Math.min(...priced.map((code) => Number(quoteOf(code)!.price))) : undefined
  const best = priced.find((code) => Number(quoteOf(code)!.price) === lowest)
  const every = codes.map((code) => {
    const quote = quoteOf(code), lead = leadLine(quote)
    return `${name(code)} ${pricedQuote(quote) ? money(quote!.price) : 'no price'}${lead ? ` · ${lead}` : ''}`
  }).join('; ')
  return { codes, priced, lowest, best: best ? name(best) : undefined, every }
}

/** The off-system RFQs of a part as saved: vendor name, request date, price and lead time. */
export const slotsOf = (line: StdLine, name: (code: string) => string): OfflineRfqSlot[] => manualCodes(line).map((code) => {
  const quote = line.quotes?.find((item) => item.vendorCode === code)
  return { vendorCode: code, name: name(code), requestedDate: stdDay(line.rfqSentTo?.[code]) ?? '', price: quote?.price ?? '', dispatchDays: quote?.dispatchDays === undefined ? '' : String(quote.dispatchDays), transitDays: quote?.dispatchDays === undefined || quote.transitDays === undefined ? '' : String(quote.transitDays) }
})
const cleanSlots = (slots: OfflineRfqSlot[]) => slots.map((slot) => ({ ...slot, name: slot.name.trim(), price: slot.price.trim(), dispatchDays: slot.dispatchDays.trim(), transitDays: slot.dispatchDays.trim() ? slot.transitDays.trim() : '' }))
/** An off-system RFQ as the server takes it: days as whole numbers, a blank left out (the profile's transit then). */
const slotPayload = ({ dispatchDays, transitDays, ...slot }: OfflineRfqSlot) => ({ ...slot, ...(typedDays(dispatchDays) !== undefined ? { dispatchDays: typedDays(dispatchDays), ...(typedDays(transitDays) !== undefined ? { transitDays: typedDays(transitDays) } : {}) } : {}) })
/** A slot's lead time in brief, for the review. */
const slotLead = (slot: OfflineRfqSlot) => slot.dispatchDays.trim() ? leadLine({ expectedAt: '', dispatchDays: Number(slot.dispatchDays), transitDays: typedDays(slot.transitDays) }) : ''
/** The draft's off-system RFQs, or the saved ones. */
export const draftSlots = (line: StdLine, draft: Draft, name: (code: string) => string) => draft.slots ?? slotsOf(line, name)
/** Leaves out off-system RFQs that are back as saved, so an undone change is no change. */
export function settle(line: StdLine, draft: Draft, name: (code: string) => string): Draft {
  if (!draft.slots || JSON.stringify(cleanSlots(draft.slots)) !== JSON.stringify(slotsOf(line, name))) return draft
  const { slots: _slots, ...rest } = draft
  return rest
}
export const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b)

const shownDay = (value?: string) => value ? dayLabel(value) : ''
/** A price as typed: rounded only when it is a valid amount. */
export const shownPrice = (value?: string) => !value ? '' : moneyIssue(value, { label: 'Unit price' }) ? `₹${value}` : money(value)
const quoteIn = (draft: Draft, code: string) => draft.quotes.find((quote) => quote.vendorCode === code)

/** What is wrong with a quote's typed dispatch and transit days, checked only where they changed. */
const leadIssues = (now?: StdQuote, before?: StdQuote) => ({
  dispatch: now?.dispatchDays !== undefined && now.dispatchDays !== before?.dispatchDays ? daysIssue(String(now.dispatchDays), 'Dispatch days', MAX_DISPATCH_DAYS) : undefined,
  transit: now?.dispatchDays !== undefined && now.transitDays !== undefined && now.transitDays !== before?.transitDays ? daysIssue(String(now.transitDays), 'Transit days', MAX_TRANSIT_DAYS) : undefined,
})

/** A quote with new dispatch days: the transit comes from the vendor profile until typed; no dispatch, no transit. */
export function withDays(quote: StdQuote, dispatchDays: number | undefined, transitDays: number | undefined): StdQuote {
  const { dispatchDays: _dispatch, transitDays: _transit, ...rest } = quote
  return dispatchDays === undefined ? rest : { ...rest, expectedAt: '', dispatchDays, ...(transitDays !== undefined ? { transitDays } : {}) }
}

/**
 * The winner's lead time as the draft has it: an off-system winner's from its RFQ in the details, any other from its
 * quote. `slot` is the off-system RFQ's index, when the winner is one.
 */
export function winnerLead(line: StdLine, draft: Draft, name: (code: string) => string): { quote?: StdQuote; slot?: number } {
  if (!draft.winner) return {}
  if (line.rfqSource?.[draft.winner] === 'manual') {
    const slots = draftSlots(line, draft, name), slot = slots.findIndex((item) => item.vendorCode === draft.winner)
    if (slot >= 0) {
      const item = slots[slot]
      return { slot, quote: { vendorCode: draft.winner, price: item.price, expectedAt: typedDays(item.dispatchDays) === undefined ? quoteIn(draft, draft.winner)?.expectedAt ?? '' : '', dispatchDays: typedDays(item.dispatchDays), transitDays: typedDays(item.transitDays) } }
    }
  }
  return { quote: quoteIn(draft, draft.winner) }
}

/**
 * Everything wrong with a part's draft, where it shows: the Vendors cell, the winner's lead time, each emailed vendor's
 * price and days in the details, and each off-system RFQ. These are the server's checks.
 */
export function draftIssues(line: StdLine, draft: Draft, name: (code: string) => string) {
  const saved = fromLine(line)
  const emailed = emailedCodes(line)
  const quotes = Object.fromEntries(emailed.map((code) => {
    const now = quoteIn(draft, code), before = quoteIn(saved, code)
    const price = (now?.price ?? '').trim(), reference = cleanLine(now?.reference ?? '')
    return [code, {
      price: price && price !== (before?.price ?? '').trim() ? moneyIssue(price, { label: 'Unit price' }) : undefined,
      ...leadIssues(now, before),
      reference: reference && reference !== (before?.reference ?? '') ? quotationRefIssue(reference) : undefined,
    }]
  })) as Record<string, { price?: string; dispatch?: string; transit?: string; reference?: string }>
  const slots = draftSlots(line, draft, name)
  const taken = (index: number) => {
    const text = slots[index].name.trim().toLocaleLowerCase('en')
    return !!text && (slots.some((slot, other) => other !== index && slot.name.trim().toLocaleLowerCase('en') === text) || emailed.some((code) => name(code).toLocaleLowerCase('en') === text))
  }
  const winnerSlot = slots.findIndex((slot) => !!slot.vendorCode && slot.vendorCode === line.chosenVendorCode)
  // A placed off-system PO needs its winner's days, unless it is an older one kept by its delivery day.
  const keptDay = (slot: OfflineRfqSlot) => !!slot.vendorCode && !!line.quotes?.find((quote) => quote.vendorCode === slot.vendorCode && quote.dispatchDays === undefined && quote.expectedAt)
  const slotIssues = draft.slots ? slots.map((slot, index) => ({
    name: !slot.name.trim() ? 'Enter the vendor name.' : taken(index) ? 'This vendor is already on this part.' : undefined,
    requestedDate: !slot.requestedDate ? 'Enter the day the RFQ was made.' : actualDateIssue(slot.requestedDate, 'Request date'),
    price: slot.price.trim() ? moneyIssue(slot.price.trim(), { label: 'Unit price' }) : undefined,
    dispatchDays: !slot.dispatchDays.trim() && line.poSource === 'manual' && index === winnerSlot && !keptDay(slot) ? 'The placed PO needs its dispatch days.' : daysIssue(slot.dispatchDays, 'Dispatch days', MAX_DISPATCH_DAYS),
    transitDays: slot.dispatchDays.trim() ? daysIssue(slot.transitDays, 'Transit days', MAX_TRANSIT_DAYS) : undefined,
  })) : []
  const vendors = !draft.codes.length && !!(line.rfqVendorCodes ?? []).length ? 'Keep at least one vendor.' : undefined
  // The winner's lead time on the sheet shows the issue of its quote or its off-system RFQ, counted there.
  const won = winnerLead(line, draft, name)
  const lead = won.slot !== undefined ? slotIssues[won.slot]?.dispatchDays || slotIssues[won.slot]?.transitDays
    : draft.winner ? quotes[draft.winner]?.dispatch || quotes[draft.winner]?.transit || (!emailed.includes(draft.winner) ? Object.values(leadIssues(quoteIn(draft, draft.winner), quoteIn(saved, draft.winner))).find(Boolean) : undefined) : undefined
  const own = !!lead && won.slot === undefined && !!draft.winner && !emailed.includes(draft.winner)
  const poQty = (draft.poQty ?? '') !== (saved.poQty ?? '') ? poQtyIssue(draft.poQty) : undefined
  const count = [vendors, poQty, own ? lead : undefined, ...Object.values(quotes).flatMap((item) => [item.price, item.dispatch, item.transit, item.reference]), ...slotIssues.flatMap((item) => Object.values(item))].filter(Boolean).length
  // After an off-system PO, new days for its winner move its dates: when the arrival may change, the save asks why.
  let needsReason = false
  if (draft.slots && line.poSource === 'manual' && winnerSlot >= 0) {
    const now = slots[winnerSlot], before = slotsOf(line, name).find((slot) => slot.vendorCode === now.vendorCode)
    const dispatch = typedDays(now.dispatchDays), transit = typedDays(now.transitDays)
    const moved = dispatch !== undefined && (now.dispatchDays.trim() !== before?.dispatchDays || now.transitDays.trim() !== before?.transitDays)
    const poDay = stdDay(line.poSentAt), due = stdDay(line.revisedExpectedAt ?? line.expectedAt)
    needsReason = moved && (transit === undefined || !poDay || plusDays(poDay, dispatch + transit) !== due)
  }
  return { vendors, poQty, lead, quotes, slots: slotIssues, count, needsReason }
}

/** What a part's draft changes, before → after, for the review of the save. */
export function draftChanges(line: StdLine, draft: Draft, name: (code: string) => string) {
  const saved = fromLine(line)
  const items: { name: string; before?: string; after: string }[] = []
  if (draft.codes.join() !== saved.codes.join()) items.push({ name: 'Vendors', before: saved.codes.map(name).join(', '), after: draft.codes.map(name).join(', ') })
  for (const code of draft.codes) {
    const now = quoteIn(draft, code), before = quoteIn(saved, code)
    if (line.rfqSource?.[code] === 'manual') continue
    if ((now?.price ?? '').trim() !== (before?.price ?? '').trim()) items.push({ name: `${name(code)} · Unit price`, before: shownPrice(before?.price), after: shownPrice(now?.price?.trim()) })
    if (leadLine(now) !== leadLine(before)) items.push({ name: `${name(code)} · Lead time`, before: leadLine(before), after: leadLine(now) })
    if (cleanLine(now?.reference ?? '') !== (before?.reference ?? '')) items.push({ name: `${name(code)} · Quotation ref.`, before: before?.reference ?? '', after: cleanLine(now?.reference ?? '') })
  }
  if (draft.winner !== saved.winner) items.push({ name: 'Winner', before: saved.winner ? name(saved.winner) : '', after: draft.winner ? name(draft.winner) : '' })
  if ((draft.poQty?.trim() ?? '') !== (saved.poQty ?? '')) items.push({ name: 'Order now', before: poQtyText(line.orderQty, saved.poQty), after: poQtyText(line.orderQty, draft.poQty) })
  if (draft.slots) {
    const before = slotsOf(line, name)
    cleanSlots(draft.slots).forEach((slot, index) => {
      const old = before.find((item) => item.vendorCode && item.vendorCode === slot.vendorCode)
      const who = slot.name || `Off-system vendor ${index + 1}`
      if (!old) { items.push({ name: `${who} · New off-system RFQ`, after: [slot.requestedDate && `Requested ${shownDay(slot.requestedDate)}`, shownPrice(slot.price), slotLead(slot)].filter(Boolean).join(' · ') }); return }
      if (slot.name !== old.name) items.push({ name: `${old.name} · Vendor`, before: old.name, after: slot.name })
      if (slot.requestedDate !== old.requestedDate) items.push({ name: `${who} · Request date`, before: shownDay(old.requestedDate), after: shownDay(slot.requestedDate) })
      if (slot.price !== old.price.trim()) items.push({ name: `${who} · Unit price`, before: shownPrice(old.price), after: shownPrice(slot.price) })
      const was = slotLead(old) || leadLine(line.quotes?.find((quote) => quote.vendorCode === old.vendorCode))
      if (slotLead(slot) !== slotLead(old)) items.push({ name: `${who} · Lead time`, before: was, after: slotLead(slot) || was })
    })
  }
  return items
}

/** The row the sheet's save sends for a part: its vendors, quotes and winner, and its off-system RFQs when changed. */
export const draftRow = (line: StdLine, draft: Draft) => ({
  id: line.id, revision: line.revision, sourcing: 'RFQ' as const, rfqVendorCodes: draft.codes, chosenVendorCode: draft.winner || undefined,
  quotes: draft.quotes.filter((quote) => draft.codes.includes(quote.vendorCode)).map(({ reference, dispatchDays, transitDays, ...quote }) => ({
    ...quote, price: quote.price.trim(),
    ...(dispatchDays !== undefined ? { expectedAt: '', dispatchDays, ...(transitDays !== undefined ? { transitDays } : {}) } : {}),
    ...(cleanLine(reference ?? '') ? { reference: cleanLine(reference ?? '') } : {}),
  })),
  ...(draft.slots ? { offSystem: cleanSlots(draft.slots).map(slotPayload) } : {}),
  // Partial ordering: a changed quantity for the next PO; blank (or all of it) orders the whole line.
  ...((draft.poQty?.trim() ?? '') !== (line.poQty === undefined ? '' : String(line.poQty)) ? { poQty: draft.poQty?.trim() && Number(draft.poQty) !== line.orderQty ? Number(draft.poQty) : null } : {}),
})

/** The pieces the line's next PO orders: its "Order now" quantity, else all of the line. */
export const stdPoQty = (line: Pick<StdLine, 'poQty' | 'orderQty'>) => line.poQty ?? line.orderQty

type SplitLine = Pick<StdLine, 'id' | 'catalogId' | 'orderCode' | 'poSentAt' | 'orderQty' | 'poNumber'>
/** The part's other lines on the same order: there are some once part of its quantity went on a PO. */
export const stdSiblings = <T extends SplitLine>(line: Pick<StdLine, 'id' | 'catalogId' | 'orderCode'>, lines: readonly T[]) =>
  lines.filter((item) => item.id !== line.id && item.catalogId === line.catalogId && item.orderCode === line.orderCode)

/**
 * Where the rest of a split part's quantity is, such as "3 on PO-26-00040 · 2 still to order"; undefined while the
 * part is on one line.
 */
export function stdSplitNote(line: Pick<StdLine, 'id' | 'catalogId' | 'orderCode'>, lines: readonly SplitLine[]) {
  const others = stdSiblings(line, lines)
  if (!others.length) return undefined
  const waiting = others.filter((item) => !item.poSentAt).reduce((total, item) => total + item.orderQty, 0)
  return [stdOnOrderElsewhere(line, lines), waiting ? `${waiting} still to order` : ''].filter(Boolean).join(' · ')
}

/**
 * A part ordered in portions: what the part's other lines on the order already have on purchase orders, such as
 * "3 on PO-26-00040"; undefined while the part is on one line.
 */
export function stdOnOrderElsewhere(line: Pick<StdLine, 'id' | 'catalogId' | 'orderCode'>, lines: readonly Pick<StdLine, 'id' | 'catalogId' | 'orderCode' | 'poSentAt' | 'orderQty' | 'poNumber'>[]) {
  const others = lines.filter((item) => item.id !== line.id && item.catalogId === line.catalogId && item.orderCode === line.orderCode && !!item.poSentAt)
  if (!others.length) return undefined
  return `${others.reduce((total, item) => total + item.orderQty, 0)} on ${others.map((item) => item.poNumber ?? 'an off-system PO').join(', ')}`
}
