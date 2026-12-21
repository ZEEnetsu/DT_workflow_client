import { moneyIssue } from '../../domain/input-rules'
import { dayLabel } from '../../domain/days'
import { money } from '../../shared/components/ui'
import type { Signal } from '../../shared/ui/Status'
import type { StdLine, StdQuote, StdView } from './std-api'
import { stdDay } from './std-flow'

/** A part's unsaved sheet edits: its RFQ vendors, quotes (the winner's date lives there) and winner. */
export type Draft = { codes: string[]; quotes: StdQuote[]; winner: string }
export const fromLine = (line: StdLine): Draft => ({ codes: [...line.rfqVendorCodes ?? []], quotes: [...line.quotes ?? []], winner: line.chosenVendorCode ?? '' })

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
