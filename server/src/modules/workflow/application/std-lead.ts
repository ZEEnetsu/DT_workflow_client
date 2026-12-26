import { istDay } from '../../notifications/domain/time.js'
import type { StdOrderLine, StdQuote, WorkflowState } from './state.js'

/**
 * STD lead times. A vendor quotes its dispatch as days after our PO; we add our own transit allowance (from the vendor
 * profile, or changed for one quote). The dates follow once the PO is placed: PO day + dispatch days is the vendor's
 * dispatch day, + transit days the arrival day here. Older quotes carry a delivery day instead, used as it is.
 */
export const MAX_DISPATCH_DAYS = 365
export const MAX_TRANSIT_DAYS = 90

export const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
/** The India day of a stored day or timestamp. */
export const leadDay = (value?: string) => !value ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : istDay(new Date(value))
const dayOf = leadDay

/** A quote has a lead time: its dispatch days, or an older quote's delivery day. */
export const quoteHasLead = (quote?: Pick<StdQuote, 'dispatchDays' | 'expectedAt'>) => !!quote && (quote.dispatchDays !== undefined || !!quote.expectedAt)

/** The transit days the vendor profile sets for its parts, if any. */
export function profileTransit(state: WorkflowState, vendorCode: string): number | undefined {
  const vendor = state.vendors.find((item) => item.code === vendorCode) ?? state.stdExternalVendors?.find((item) => item.code === vendorCode)
  const days = vendor?.transitDays
  return typeof days === 'number' && Number.isInteger(days) && days >= 0 ? days : undefined
}

/** A quote with days keeps its own transit; one without takes the vendor profile's (0 when the profile has none). */
export const withTransit = (state: WorkflowState, quote: StdQuote): StdQuote => quote.dispatchDays === undefined || quote.transitDays !== undefined
  ? quote : { ...quote, transitDays: profileTransit(state, quote.vendorCode) ?? 0 }

/** The dates a PO placed on `poDay` fixes for this quote. */
export function poDates(quote: StdQuote, poDay: string): Pick<StdOrderLine, 'dispatchDueAt' | 'transitDays' | 'expectedAt'> {
  if (quote.dispatchDays === undefined) return { dispatchDueAt: undefined, transitDays: undefined, expectedAt: quote.expectedAt || undefined }
  const dispatchDueAt = plusDays(poDay, quote.dispatchDays), transitDays = quote.transitDays ?? 0
  return { dispatchDueAt, transitDays, expectedAt: plusDays(dispatchDueAt, transitDays) }
}

/** The vendor's dispatch day as it now stands: a revised arrival moves it back by the same transit. */
export function dispatchDueDay(line: Pick<StdOrderLine, 'dispatchDueAt' | 'transitDays' | 'revisedExpectedAt'>) {
  if (!line.dispatchDueAt) return undefined
  const revised = dayOf(line.revisedExpectedAt)
  return revised ? plusDays(revised, -(line.transitDays ?? 0)) : line.dispatchDueAt
}

export const shippedQty = (line: Pick<StdOrderLine, 'shipments'>) => (line.shipments ?? []).reduce((sum, item) => sum + item.quantity, 0)
