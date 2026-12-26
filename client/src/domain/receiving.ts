import { dayLabel, daysBetween, istToday, validDay } from './days'
import type { DeliveryStatus, InspectionLot, Part, ReturnStatus, ReworkBatch, VendorFlow } from './types'

// Receiving a vendor order, as the server works it out: PPC records each arrival; any pending pieces past
// the due day make it Delayed from the next India day. Delayed is never stored.

/** Where a vendor order stands: the stored status, with Delayed worked out from the due day. */
export type DeliveryStage = DeliveryStatus | 'Delayed'

/** Arrivals on one sent order of the part (the live flow unless another is named), voided ones left out. */
export const arrivalLots = (part: Part, flow = part.ppc.vendor): InspectionLot[] => {
  const ref = flow?.poNumber ?? flow?.orderSentAt
  return ref ? (part.quality?.lots ?? []).filter((lot) => !lot.voidedAt && !lot.supersededAt && (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === ref) : []
}
export const orderPieces = (part: Part, flow = part.ppc.vendor) => flow?.orderQty ?? part.quantity * (part.units ?? 1)
export const receivedPieces = (part: Part, flow = part.ppc.vendor) => {
  const lots = arrivalLots(part, flow)
  if (lots.length) return lots.reduce((total, lot) => total + lot.qty, 0)
  const ref = flow?.poNumber ?? flow?.orderSentAt
  const tracked = part.quality?.lots.some((lot) => (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === ref)
  return flow?.deliveryStatus === 'Received' && !tracked ? orderPieces(part, flow) : 0
}
export const pendingPieces = (part: Part, flow = part.ppc.vendor) => flow?.deliveryStatus === 'Received' ? 0 : Math.max(0, orderPieces(part, flow) - receivedPieces(part, flow))

// ---- partial ordering: one row per sent purchase order ----

const views = new WeakMap<Part, Part>()
/**
 * The part as one of its split-off purchase orders sees it: the same part with that order as its vendor flow, so
 * every receiving rule reads it as it reads the live order. Its sheet cells stay read-only (the sheet saves the live
 * flow); `partOfView` gives the part itself back.
 */
export function orderView(part: Part, flow: VendorFlow): Part {
  if (part.ppc.vendor === flow) return part
  const view = { ...part, ppc: { ...part.ppc, vendor: flow } }
  views.set(view, part)
  return view
}
/** A split-off purchase order's row, not the part's live flow: edits go through its own actions. */
export const isOrderView = (row: Part) => views.has(row)
export const partOfView = (row: Part) => views.get(row) ?? row
/** The receiving rows of a vendor part: each split-off purchase order (partial ordering), then the live order once sent. */
export function orderRowsOf(part: Part): Part[] {
  if (part.ppc.route !== 'Vendor') return []
  const portions = (part.ppc.portions ?? []).filter((flow) => !!flow.orderSentAt).map((flow) => orderView(part, flow))
  return part.ppc.vendor?.orderSentAt ? [...portions, part] : portions
}
/** The row's key: the part, and its PO once the part has several. */
export const orderRowKey = (row: Part) => isOrderView(row) ? `${row.id}:${row.ppc.vendor?.poNumber ?? row.ppc.vendor?.orderSentAt}` : row.id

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
