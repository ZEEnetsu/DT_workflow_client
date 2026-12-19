import { dayLabel, daysBetween, istToday, validDay } from './days'
import type { DeliveryStatus, InspectionLot, Part, ReturnStatus, ReworkBatch, VendorFlow } from './types'

// Receiving a vendor order, as the server works it out: PPC records each arrival; any pending pieces past
// the due day make it Delayed from the next India day. Delayed is never stored.

/** Where a vendor order stands: the stored status, with Delayed worked out from the due day. */
export type DeliveryStage = DeliveryStatus | 'Delayed'

export const arrivalLots = (part: Part): InspectionLot[] => {
  const flow = part.ppc.vendor
  const ref = flow?.poNumber ?? flow?.orderSentAt
  return ref ? (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt && (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === ref) : []
}
export const orderPieces = (part: Part) => part.ppc.vendor?.orderQty ?? part.quantity * (part.units ?? 1)
export const receivedPieces = (part: Part) => {
  const lots = arrivalLots(part)
  if (lots.length) return lots.reduce((total, lot) => total + lot.qty, 0)
  const flow = part.ppc.vendor
  const ref = flow?.poNumber ?? flow?.orderSentAt
  const tracked = part.quality?.lots.some((lot) => (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === ref)
  return flow?.deliveryStatus === 'Received' && !tracked ? orderPieces(part) : 0
}
export const pendingPieces = (part: Part) => part.ppc.vendor?.deliveryStatus === 'Received' ? 0 : Math.max(0, orderPieces(part) - receivedPieces(part))

type ReceiptFlow = Pick<VendorFlow, 'deliveryStatus' | 'revisedDate' | 'quotes' | 'winningVendorCode'>

/** The day agreed with the vendor: the winning quote's delivery date. */
export const agreedDue = (flow: Pick<VendorFlow, 'quotes' | 'winningVendorCode'>) =>
  validDay(flow.quotes.find((quote) => quote.vendorCode === flow.winningVendorCode)?.expectedDate)

/** The day the order is due: PPC's revised day once the vendor warned of a delay, else the agreed day. */
export const effectiveDue = (flow: Omit<ReceiptFlow, 'deliveryStatus'>) => validDay(flow.revisedDate) ?? agreedDue(flow)

const withYear = (day: string) => `${dayLabel(day)} ${day.slice(0, 4)}`
/**
 * The days an order's lines are due, earliest to latest, and how they read: "12 Nov" for one day, "12–21 Nov"
 * within a month, "28 Oct – 3 Nov" across months, "28 Dec 2026 – 3 Jan 2027" across years. Undefined when no
 * line has a due day.
 */
export function dueRange(flows: Omit<ReceiptFlow, 'deliveryStatus'>[]) {
  const days = flows.map(effectiveDue).filter((day): day is string => !!day).sort()
  if (!days.length) return undefined
  const from = days[0], to = days[days.length - 1]
  const label = from === to ? dayLabel(from) : from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${dayLabel(to)}`
    : from.slice(0, 4) === to.slice(0, 4) ? `${dayLabel(from)} – ${dayLabel(to)}` : `${withYear(from)} – ${withYear(to)}`
  return { from, to, label }
}

export function deliveryStage(flow: ReceiptFlow, today = istToday()): DeliveryStage {
  if (flow.deliveryStatus !== 'Ordered' && flow.deliveryStatus !== 'Partially received') return flow.deliveryStatus
  const due = effectiveDue(flow)
  return due && today > due ? 'Delayed' : flow.deliveryStatus
}

/**
 * Days an order ran past its due day: up to the day it was received, or up to today while it is still out.
 * 0 is received on time; undefined before the order, without a due day, or while an open order is not late yet.
 */
export function deliveryDelay(flow: ReceiptFlow & Pick<VendorFlow, 'receivedDate'>, today = istToday()): number | undefined {
  const due = effectiveDue(flow)
  if (!due || flow.deliveryStatus === 'Not ordered') return undefined
  if (flow.deliveryStatus === 'Received') {
    const received = validDay(flow.receivedDate)
    return received ? Math.max(0, daysBetween(due, received)) : undefined
  }
  const late = daysBetween(due, today)
  return late > 0 ? late : undefined
}

// Rework at a vendor follows the same rules: PPC marks it Received, and it is Delayed from the India day
// after the day it is due back.

export type ReturnStage = ReturnStatus | 'Delayed'
type ReworkDates = Pick<ReworkBatch, 'expectedDate' | 'revisedDate'>

/** The day reworked pieces are due back: PPC's revised day once the vendor warned of a delay, else the expected day. */
export const reworkDue = (batch: ReworkDates) => validDay(batch.revisedDate) ?? validDay(batch.expectedDate)

export function reworkStage(batch: ReworkDates & Pick<ReworkBatch, 'status'>, today = istToday()): ReturnStage {
  if (batch.status === 'Received') return 'Received'
  const due = reworkDue(batch)
  return due && today > due ? 'Delayed' : 'At vendor'
}
