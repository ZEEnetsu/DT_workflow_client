import { cleanLine, dayIssue, dueDayIssue, moneyIssue, quotationRefIssue } from '../../domain/input-rules'
import { dayLabel } from '../../domain/days'
import { money } from '../../shared/components/ui'
import type { Signal } from '../../shared/ui/Status'
import type { StdLine, StdQuote, StdView } from './std-api'
import { stdDay } from './std-flow'
import { actualDateIssue, type OfflineRfqSlot } from './StdOfflineEdit'

/**
 * A part's unsaved quotation edits: its RFQ vendors, quotes (prices and dates noted in its details; the winner's date
 * lives there too) and winner, from the sheet and the details. `slots` holds its off-system RFQs only once the details
 * changed them.
 */
export type Draft = { codes: string[]; quotes: StdQuote[]; winner: string; slots?: OfflineRfqSlot[] }
export const fromLine = (line: StdLine): Draft => ({ codes: [...line.rfqVendorCodes ?? []], quotes: (line.quotes ?? []).map((quote) => ({ ...quote, expectedAt: stdDay(quote.expectedAt) ?? '' })), winner: line.chosenVendorCode ?? '' })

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

export type Stage = 'Awaiting approval' | 'Needs vendors' | 'Ready for RFQ' | 'Awaiting quotation' | 'Delivery date needed' | 'Ready for PO' | 'Direct order' | 'Ordered'
export const STAGES: readonly Stage[] = ['Awaiting approval', 'Needs vendors', 'Ready for RFQ', 'Awaiting quotation', 'Delivery date needed', 'Ready for PO', 'Direct order', 'Ordered']
/** Purchase acts (todo), the part waits on a vendor or the PO page (active), or it is done. */
export const STAGE_SIGNAL: Record<Stage, Signal> = { 'Awaiting approval': 'idle', 'Needs vendors': 'todo', 'Ready for RFQ': 'todo', 'Awaiting quotation': 'active', 'Delivery date needed': 'todo', 'Ready for PO': 'active', 'Direct order': 'active', Ordered: 'done' }

export function stage(line: StdLine): Stage {
  if (line.poSentAt) return 'Ordered'
  if (!line.approvedAt) return 'Awaiting approval'
  if (line.sourcing === 'Direct') return 'Direct order'
  if (line.chosenVendorCode) return line.quotes?.find((quote) => quote.vendorCode === line.chosenVendorCode)?.expectedAt ? 'Ready for PO' : 'Delivery date needed'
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
    const quote = quoteOf(code), day = stdDay(quote?.expectedAt)
    return `${name(code)} ${pricedQuote(quote) ? money(quote!.price) : 'no price'}${day ? ` (${dayLabel(day)})` : ''}`
  }).join('; ')
  return { codes, priced, lowest, best: best ? name(best) : undefined, every }
}

/** The off-system RFQs of a part as saved: vendor name, request date, price and expected date. */
export const slotsOf = (line: StdLine, name: (code: string) => string): OfflineRfqSlot[] => manualCodes(line).map((code) => {
  const quote = line.quotes?.find((item) => item.vendorCode === code)
  return { vendorCode: code, name: name(code), requestedDate: stdDay(line.rfqSentTo?.[code]) ?? '', price: quote?.price ?? '', expectedAt: stdDay(quote?.expectedAt) ?? '' }
})
const cleanSlots = (slots: OfflineRfqSlot[]) => slots.map((slot) => ({ ...slot, name: slot.name.trim(), price: slot.price.trim() }))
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

/**
 * Everything wrong with a part's draft, where it shows: the Vendors cell, the winner's date, each emailed vendor's
 * price and date in the details, and each off-system RFQ. These are the server's checks.
 */
export function draftIssues(line: StdLine, draft: Draft, name: (code: string) => string) {
  const saved = fromLine(line)
  const emailed = emailedCodes(line)
  const quotes = Object.fromEntries(emailed.map((code) => {
    const now = quoteIn(draft, code), before = quoteIn(saved, code)
    const price = (now?.price ?? '').trim(), day = now?.expectedAt ?? '', reference = cleanLine(now?.reference ?? '')
    return [code, {
      price: price && price !== (before?.price ?? '').trim() ? moneyIssue(price, { label: 'Unit price' }) : undefined,
      date: day && day !== (before?.expectedAt ?? '') ? dueDayIssue(day, 'Delivery date') : undefined,
      reference: reference && reference !== (before?.reference ?? '') ? quotationRefIssue(reference) : undefined,
    }]
  })) as Record<string, { price?: string; date?: string; reference?: string }>
  const slots = draftSlots(line, draft, name)
  const taken = (index: number) => {
    const text = slots[index].name.trim().toLocaleLowerCase('en')
    return !!text && (slots.some((slot, other) => other !== index && slot.name.trim().toLocaleLowerCase('en') === text) || emailed.some((code) => name(code).toLocaleLowerCase('en') === text))
  }
  const winnerSlot = slots.findIndex((slot) => !!slot.vendorCode && slot.vendorCode === line.chosenVendorCode)
  const slotIssues = draft.slots ? slots.map((slot, index) => ({
    name: !slot.name.trim() ? 'Enter the vendor name.' : taken(index) ? 'This vendor is already on this part.' : undefined,
    requestedDate: !slot.requestedDate ? 'Enter the day the RFQ was made.' : actualDateIssue(slot.requestedDate, 'Request date'),
    price: slot.price.trim() ? moneyIssue(slot.price.trim(), { label: 'Unit price' }) : undefined,
    expectedAt: slot.expectedAt
      ? dayIssue(slot.expectedAt, 'Expected date') || (slot.requestedDate && slot.expectedAt < slot.requestedDate ? 'Expected date must be on or after the request date.' : undefined)
      : line.poSource === 'manual' && index === winnerSlot ? 'The placed PO needs its delivery date.' : undefined,
  })) : []
  const winnerDay = quoteIn(draft, draft.winner)?.expectedAt ?? ''
  const vendors = !draft.codes.length && !!(line.rfqVendorCodes ?? []).length ? 'Keep at least one vendor.' : undefined
  const date = draft.winner && winnerDay && winnerDay !== (quoteIn(saved, draft.winner)?.expectedAt ?? '') ? dueDayIssue(winnerDay, 'Delivery date') : undefined
  const count = [vendors, date, ...Object.values(quotes).flatMap((item) => [item.price, item.date, item.reference]), ...slotIssues.flatMap((item) => Object.values(item))].filter(Boolean).length
  // After an off-system PO, a new delivery day of its winner is a correction: the save asks why.
  const due = stdDay(line.revisedExpectedAt ?? line.expectedAt)
  const needsReason = !!draft.slots && line.poSource === 'manual' && winnerSlot >= 0 && !!slots[winnerSlot]?.expectedAt && slots[winnerSlot].expectedAt !== due
  return { vendors, date, quotes, slots: slotIssues, count, needsReason }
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
    if ((now?.expectedAt ?? '') !== (before?.expectedAt ?? '')) items.push({ name: `${name(code)} · Delivery date`, before: shownDay(before?.expectedAt), after: shownDay(now?.expectedAt) })
    if (cleanLine(now?.reference ?? '') !== (before?.reference ?? '')) items.push({ name: `${name(code)} · Quotation ref.`, before: before?.reference ?? '', after: cleanLine(now?.reference ?? '') })
  }
  if (draft.winner !== saved.winner) items.push({ name: 'Winner', before: saved.winner ? name(saved.winner) : '', after: draft.winner ? name(draft.winner) : '' })
  if (draft.slots) {
    const before = slotsOf(line, name)
    draft.slots.forEach((slot, index) => {
      const old = before.find((item) => item.vendorCode && item.vendorCode === slot.vendorCode)
      const who = slot.name.trim() || `Off-system vendor ${index + 1}`
      if (!old) { items.push({ name: `${who} · New off-system RFQ`, after: [slot.requestedDate && `Requested ${shownDay(slot.requestedDate)}`, shownPrice(slot.price.trim()), slot.expectedAt && `expected ${shownDay(slot.expectedAt)}`].filter(Boolean).join(' · ') }); return }
      if (slot.name.trim() !== old.name) items.push({ name: `${old.name} · Vendor`, before: old.name, after: slot.name.trim() })
      if (slot.requestedDate !== old.requestedDate) items.push({ name: `${who} · Request date`, before: shownDay(old.requestedDate), after: shownDay(slot.requestedDate) })
      if (slot.price.trim() !== old.price.trim()) items.push({ name: `${who} · Unit price`, before: shownPrice(old.price), after: shownPrice(slot.price.trim()) })
      if (slot.expectedAt !== old.expectedAt) items.push({ name: `${who} · Expected date`, before: shownDay(old.expectedAt), after: shownDay(slot.expectedAt) })
    })
  }
  return items
}

/** The row the sheet's save sends for a part: its vendors, quotes and winner, and its off-system RFQs when changed. */
export const draftRow = (line: StdLine, draft: Draft) => ({
  id: line.id, revision: line.revision, sourcing: 'RFQ' as const, rfqVendorCodes: draft.codes, chosenVendorCode: draft.winner || undefined,
  quotes: draft.quotes.filter((quote) => draft.codes.includes(quote.vendorCode)).map(({ reference, ...quote }) => ({ ...quote, price: quote.price.trim(), ...(cleanLine(reference ?? '') ? { reference: cleanLine(reference ?? '') } : {}) })),
  ...(draft.slots ? { offSystem: cleanSlots(draft.slots) } : {}),
})
