import { dayLabel } from '../../domain/days'
import type { Signal } from '../../shared/ui/Status'
import type { StdLine, StdQuote, StdShipment, StdView } from './std-api'
import { stdComplete, stdDay } from './std-flow'

/**
 * STD lead times, as the server keeps them. The vendor quotes its dispatch in days after our PO; we add our own
 * transit days (the vendor profile's, or typed for one quote). Once the PO is placed the dates follow: PO day +
 * dispatch days is the vendor's dispatch day, + transit days the arrival here. Older quotes carry a delivery day.
 */
export const MAX_DISPATCH_DAYS = 365
export const MAX_TRANSIT_DAYS = 90

export const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
export const daysText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`

type Lead = Pick<StdQuote, 'dispatchDays' | 'transitDays' | 'expectedAt'>
/** A quote has a lead time: its dispatch days, or an older quote's delivery day. */
export const quoteHasLead = (quote?: Lead) => !!quote && (quote.dispatchDays !== undefined || !!quote.expectedAt)
/** A quote's lead time in brief: "8 days" with "4 dispatch + 4 transit" under it, or an older quote's delivery day. */
export function leadSummary(quote?: Lead): { main: string; note?: string } | undefined {
  if (!quote) return undefined
  if (quote.dispatchDays !== undefined) {
    const transit = quote.transitDays ?? 0
    return { main: daysText(quote.dispatchDays + transit), note: `${quote.dispatchDays} dispatch + ${transit} transit` }
  }
  const day = stdDay(quote.expectedAt)
  return day ? { main: dayLabel(day), note: 'Delivery date' } : undefined
}
/** A quote's whole lead time in days, dispatch + transit; undefined for an older quote kept by its delivery day. */
export const leadDays = (quote?: Lead) => quote?.dispatchDays === undefined ? undefined : quote.dispatchDays + (quote.transitDays ?? 0)
export const leadLine = (quote?: Lead) => { const lead = leadSummary(quote); return lead ? `${lead.main}${lead.note ? ` (${lead.note})` : ''}` : '' }

/** The transit days a vendor's profile sets, if any. */
export const profileTransit = (vendors: StdView['vendors'], code?: string) => {
  const days = vendors.find((vendor) => vendor.code === code)?.transitDays
  return typeof days === 'number' ? days : undefined
}

/** Days typed in a field: blank is none; only whole numbers are taken. */
export const typedDays = (text: string) => text.trim() === '' ? undefined : Number(text)
export const daysTyping = (text: string) => /^\d{0,3}$/.test(text)
/** What is wrong with typed days, or nothing. */
export function daysIssue(text: string, label: string, max: number, required = false) {
  if (!text.trim()) return required ? `Enter the ${label.toLowerCase()}.` : undefined
  const days = Number(text)
  if (!Number.isInteger(days) || days < 0) return `${label} must be a whole number of days.`
  return days > max ? `${label} can be at most ${max}.` : undefined
}

/** The vendor's dispatch day as it now stands: a revised arrival moves it back by the same transit. */
export function dispatchDueDay(line: Pick<StdLine, 'dispatchDueAt' | 'transitDays' | 'revisedExpectedAt'>) {
  if (!line.dispatchDueAt) return undefined
  const revised = stdDay(line.revisedExpectedAt)
  return revised ? plusDays(revised, -(line.transitDays ?? 0)) : stdDay(line.dispatchDueAt)
}
export const shippedQty = (line: { shipments?: Pick<StdShipment, 'quantity'>[] }) => (line.shipments ?? []).reduce((sum, item) => sum + item.quantity, 0)
export const lastShipment = (line: { shipments?: Pick<StdShipment, 'dispatchedAt'>[] }) => (line.shipments ?? []).map((item) => item.dispatchedAt).sort().at(-1)

type Follow = Pick<StdLine, 'orderQty' | 'receivedQty' | 'poSentAt' | 'expectedAt' | 'revisedExpectedAt' | 'purchaseRoute' | 'dispatchDueAt' | 'transitDays'> & { shipments?: Pick<StdShipment, 'quantity'>[]; receipts?: Pick<NonNullable<StdLine['receipts']>[number], 'receivedAt'>[] }
export type DispatchState = 'In transit' | 'Dispatch overdue'
export const DISPATCH_SIGNAL: Record<DispatchState, Signal> = { 'In transit': 'active', 'Dispatch overdue': 'problem' }
/**
 * Where an open PO stands between our PO and the arrival: pieces on the road (dispatched, not yet received), or the
 * vendor's dispatch day gone by with pieces neither dispatched nor received. Nothing to say otherwise.
 */
export function dispatchState(line: Follow, today: string): DispatchState | undefined {
  if (!line.poSentAt || stdComplete(line)) return undefined
  const shipped = shippedQty(line)
  if (shipped > line.receivedQty) return 'In transit'
  const due = dispatchDueDay(line)
  return due && today > due && Math.max(shipped, line.receivedQty) < line.orderQty ? 'Dispatch overdue' : undefined
}
