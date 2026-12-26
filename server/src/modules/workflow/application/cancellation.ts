import { DomainError } from '../../../shared/domain/errors.js'
import { istDay } from '../../notifications/domain/time.js'
import { addToOrder, deliveryStage, effectiveDue, flowQty, orderQuantity, pendingPieces, portionsOf, requiredPieces, sentFlowOf, vendorFlowOf, vendorHistoryOf, type Actor, type ArchivedOrder, type Cancellation } from './quality.js'
import { defaultVendor, openRfqRequests, type MachineRecord, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'
import { onBoard } from './order-status.js'

/**
 * The Director's cancellations: (a) 'PO' a sent purchase order not yet received, (b) 'Winner' a chosen vendor
 * before its order went out, (c) 'RFQ' one vendor's open quotation request. Pure: callers persist the result
 * inside the workflow lock, write the audit events and send the vendor's email.
 */

export const CANCEL_KINDS = ['PO', 'Winner', 'RFQ'] as const
export type CancelKind = Cancellation['kind']
/** `poRef` (a PO number or send time) names the purchase order when the part has several with the vendor. */
export interface CancelInput { kind: CancelKind; vendorCode: string; poRef?: string; reason?: string; note?: string; id: string; dispatchId?: string }
/** Where one vendor's work on a part stands, as the Director sees it. */
export type VendorOrderStage = 'RFQ sent' | 'Winner chosen' | 'Ordered' | 'Partially received' | 'Delayed' | 'Received'

export interface VendorOrderLine {
  partId: string; partNo: string; partName: string; assemblyName: string; quantity: number; revision: number
  stage: VendorOrderStage; due?: string
  /** What the Director may cancel on this line now; absent once Received or when the order is not Active. */
  action?: CancelKind
  cancelRequest?: VendorFlow['cancelRequest']
}
export interface VendorOrderGroup { kind: CancelKind; vendorCode: string; vendorName: string; poNumber?: string; orderDate?: string; lines: VendorOrderLine[] }
export interface CancelledOrder {
  id: string; kind: CancelKind; vendorCode: string; vendorName: string; poNumber?: string; reason: string; note?: string; by: string; at: string
  email?: Cancellation['email']; lines: { partId: string; partNo: string; partName: string; quantity: number }[]
}
export interface VendorOrdersView {
  machineCode: string; status: MachineRecord['status']
  /** Purchase orders, then vendors chosen but not ordered yet, then open RFQs; each by vendor. */
  orders: VendorOrderGroup[]; chosen: VendorOrderGroup[]; rfqs: VendorOrderGroup[]
  /** Newest first. */
  cancelled: CancelledOrder[]
}

export const CANCEL_TEXT: Record<CancelKind, string> = { PO: 'the purchase order', Winner: 'the chosen vendor', RFQ: 'the RFQ' }

/** What the Director may cancel on the part with this vendor right now, if anything. */
export function cancelKindOf(flow: VendorFlow | undefined, vendorCode: string): CancelKind | undefined {
  if (!flow || !vendorCode) return undefined
  if (flow.orderSentAt) return flow.winningVendorCode === vendorCode && flow.deliveryStatus !== 'Received' ? 'PO' : undefined
  if (flow.winningVendorCode === vendorCode) return 'Winner'
  return flow.rfqSentTo?.[vendorCode] ? 'RFQ' : undefined
}

/**
 * Only an Active order's vendor work can be cancelled, or one on hold (the Director may stop vendors while it waits);
 * a Draft has none, and Completed and Deleted orders are closed.
 */
export function activeOrder(state: WorkflowState, machineCode: string): MachineRecord {
  const order = state.machines.find((item) => item.code === machineCode)
  if (!order) throw new DomainError('not_found', 'Project not found.')
  if (!onBoard(order)) throw new DomainError('conflict', `Vendor orders of a ${order.status.toLowerCase()} order cannot be cancelled.`)
  return order
}

const withoutRequest = ({ cancelRequest: _request, rfqCancelRequests: _requests, ...flow }: VendorFlow): VendorFlow => flow
/** The flow without PPC's request to withdraw this vendor's RFQ; other requests stay. */
function withoutRfqRequest(flow: VendorFlow, code: string): VendorFlow {
  const { rfqCancelRequests, ...rest } = flow
  const left = Object.fromEntries(Object.entries(rfqCancelRequests ?? {}).filter(([vendor]) => vendor !== code))
  return Object.keys(left).length ? { ...rest, rfqCancelRequests: left } : rest
}

/**
 * The part's vendor flow when `kind` with this vendor is still open; a received order is final. A purchase order
 * may be one split off the live flow (partial ordering): `poRef` picks it among the vendor's orders.
 */
export function cancellableFlow(part: PartRecord, kind: CancelKind, vendorCode: string, poRef?: string): VendorFlow {
  const flow = kind === 'PO' ? sentFlowOf(part, vendorCode, poRef) ?? vendorFlowOf(part) : vendorFlowOf(part)
  if (!flow) throw new DomainError('conflict', `${part.partNo} has no vendor order to cancel.`)
  if (flow.orderSentAt && flow.deliveryStatus === 'Received' && flow.winningVendorCode === vendorCode) throw new DomainError('conflict', `${part.partNo} was received, so its order can no longer be cancelled.`)
  if (cancelKindOf(flow, vendorCode) !== kind) throw new DomainError('conflict', `${part.partNo} changed: ${CANCEL_TEXT[kind]} is no longer open. Reload the vendor orders.`)
  return flow
}

/**
 * Cancels the part's work with one vendor and archives it on the part with reason 'Cancelled'. (a) and (b)
 * archive the whole flow and start completely fresh; a cancelled replacement order keeps the pieces it was
 * for. (c) archives only that vendor's slice: the other vendors and their quotes carry on and its slot frees.
 * Every kind bumps part.revision (the PPC sheet token); (a) and (b) drop every open cancellation request,
 * (c) only the request to withdraw that vendor's RFQ.
 */
export function applyCancellation(part: PartRecord, input: CancelInput, actor: Actor, at: string): { part: PartRecord; archived: ArchivedOrder } {
  const flow = cancellableFlow(part, input.kind, input.vendorCode, input.poRef)
  const portions = portionsOf(part)
  // The internal reason is optional: none is kept as ''.
  const reason = input.reason?.trim() ?? ''
  const note = input.kind === 'Winner' ? undefined : input.note?.trim()
  const cancellation: Cancellation = {
    id: input.id, kind: input.kind, vendorCode: input.vendorCode, reason, ...(note ? { note } : {}), by: actor.name, byId: actor.id,
    ...(input.kind === 'PO' && pendingPieces(part, flow) < flowQty(part, flow) ? { pendingQty: pendingPieces(part, flow) } : {}),
    ...(input.dispatchId ? { email: { dispatchId: input.dispatchId, status: 'pending' } } : {}),
  }
  const live = input.kind === 'RFQ' ? withoutRfqRequest(flow, input.vendorCode) : withoutRequest(flow)
  // A split-off purchase order: it alone is archived, and its pieces not yet received go back on the list to order.
  if (portions.includes(flow)) {
    const archived: ArchivedOrder = { flow: { ...live, orderQty: flowQty(part, flow) }, archivedAt: at, archivedBy: actor.name, reason: 'Cancelled', cancellation }
    const left = portions.filter((item) => item !== flow)
    const { portions: _portions, ...ppc } = part.ppc
    const without: PartRecord = { ...part, ppc: { ...ppc, ...(left.length ? { portions: left } : {}), vendorHistory: [...vendorHistoryOf(part), archived] } }
    const back = pendingPieces(part, flow)
    return { part: { ...addToOrder(without, back), revision: (part.revision ?? 0) + 1 }, archived }
  }
  let archivedFlow: VendorFlow
  let next: VendorFlow
  if (input.kind === 'RFQ') {
    const code = input.vendorCode
    const sentAt = flow.rfqSentTo![code]
    const { winningVendorCode: _winner, winnerChosenAt: _chosen, rfqSentAt: _sentAt, rfqSentTo: _sentTo, rfqTermsByVendor: _archivedTerms, ...rest } = withoutRequest(live)
    archivedFlow = { ...rest, selectedVendorCodes: [code], rfqSentAt: sentAt, rfqSentTo: { [code]: sentAt }, quotes: flow.quotes.filter((quote) => quote.vendorCode === code), ...(flow.rfqTermsByVendor?.[code] ? { rfqTermsByVendor: { [code]: flow.rfqTermsByVendor[code] } } : {}) }
    const rfqSentTo = Object.fromEntries(Object.entries(flow.rfqSentTo ?? {}).filter(([vendor]) => vendor !== code))
    // ISO timestamps sort as text; with no RFQ left the part reads as never asked.
    const earliest = Object.values(rfqSentTo).sort()[0]
    const { rfqSentAt: _first, rfqSentTo: _all, rfqTermsByVendor: _terms, ...kept } = live
    const rfqTermsByVendor = Object.fromEntries(Object.entries(flow.rfqTermsByVendor ?? {}).filter(([vendor]) => vendor !== code))
    next = { ...kept, selectedVendorCodes: flow.selectedVendorCodes.filter((vendor) => vendor !== code), quotes: flow.quotes.filter((quote) => quote.vendorCode !== code), ...(Object.keys(rfqTermsByVendor).length ? { rfqTermsByVendor } : {}), ...(earliest ? { rfqSentAt: earliest, rfqSentTo } : {}) }
  } else {
    // A cancelled purchase order keeps the quantity it asked the vendor for.
    archivedFlow = input.kind === 'PO' ? { ...live, orderQty: orderQuantity(part) } : live
    // With other orders of the part out (partial ordering), the fresh flow keeps exactly what is left to order.
    const kept = input.kind === 'PO' ? pendingPieces(part, flow) : flowQty(part, flow)
    next = { ...defaultVendor(), ...(flow.reorder ? { reorder: flow.reorder, ...(flow.orderQty !== undefined ? { orderQty: kept } : {}) } : portions.length || (input.kind === 'PO' && pendingPieces(part, flow) < orderQuantity(part)) ? { orderQty: kept } : {}) }
  }
  const archived: ArchivedOrder = { flow: archivedFlow, archivedAt: at, archivedBy: actor.name, reason: 'Cancelled', cancellation }
  return { part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: next, vendorHistory: [...vendorHistoryOf(part), archived] } }, archived }
}

/** Sets the email status on every archived entry of one cancellation email; parts keep their revision. */
export function withEmailStatus(part: PartRecord, dispatchId: string, status: NonNullable<Cancellation['email']>['status']): PartRecord {
  const history = vendorHistoryOf(part)
  if (!history.some((order) => order.cancellation?.email?.dispatchId === dispatchId)) return part
  return { ...part, ppc: { ...part.ppc, vendorHistory: history.map((order) => order.cancellation?.email?.dispatchId === dispatchId ? { ...order, cancellation: { ...order.cancellation, email: { dispatchId, status } } } : order) } }
}

/**
 * The order's vendor work for the Director, per part: the vendor, where it stands, the PO number, due day and
 * what may be cancelled, grouped by purchase order, then chosen vendors not ordered yet, then open RFQs.
 * A part chosen from one vendor can also wait on another vendor's RFQ; an ordered part's other RFQs are closed.
 */
export function vendorOrdersView(state: WorkflowState, machineCode: string, now = new Date()): VendorOrdersView {
  const order = state.machines.find((item) => item.code === machineCode)
  if (!order) throw new DomainError('not_found', 'Project not found.')
  const today = istDay(now)
  const open = onBoard(order)
  const vendorName = (code: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)
  const groups = { orders: new Map<string, VendorOrderGroup>(), chosen: new Map<string, VendorOrderGroup>(), rfqs: new Map<string, VendorOrderGroup>() }
  const add = (section: keyof typeof groups, key: string, group: Omit<VendorOrderGroup, 'lines' | 'vendorName'>, line: VendorOrderLine) => {
    const existing = groups[section].get(key)
    if (existing) existing.lines.push(line)
    else groups[section].set(key, { ...group, vendorName: vendorName(group.vendorCode), lines: [line] })
  }
  const cancelled = new Map<string, CancelledOrder>()
  const parts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG').sort((a, b) => a.partNo.localeCompare(b.partNo))
  for (const part of parts) {
    const base = { partId: part.id, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, revision: part.revision ?? 0 }
    for (const archived of vendorHistoryOf(part)) {
      const cancellation = archived.cancellation
      if (!cancellation) continue
      const entry = cancelled.get(cancellation.id) ?? {
        id: cancellation.id, kind: cancellation.kind, vendorCode: cancellation.vendorCode, vendorName: vendorName(cancellation.vendorCode),
        ...(cancellation.kind === 'PO' && archived.flow.poNumber ? { poNumber: archived.flow.poNumber } : {}),
        reason: cancellation.reason, ...(cancellation.note ? { note: cancellation.note } : {}), by: cancellation.by, at: archived.archivedAt,
        ...(cancellation.email ? { email: cancellation.email } : {}), lines: [],
      }
      entry.lines.push({ partId: part.id, partNo: part.partNo, partName: part.partName, quantity: cancellation.pendingQty ?? archived.flow.orderQty ?? requiredPieces(part) })
      cancelled.set(cancellation.id, entry)
    }
    // Purchase orders split off the live flow (partial ordering) are orders of their own.
    for (const portion of portionsOf(part)) {
      if (!portion.winningVendorCode) continue
      const stage = deliveryStage(portion, today) as VendorOrderStage
      const due = effectiveDue(portion)
      add('orders', `${portion.winningVendorCode}:${portion.poNumber ?? portion.orderSentAt}`, { kind: 'PO', vendorCode: portion.winningVendorCode, ...(portion.poNumber ? { poNumber: portion.poNumber } : {}), ...(portion.orderDate ? { orderDate: portion.orderDate } : {}) },
        { ...base, quantity: flowQty(part, portion), stage, ...(due ? { due } : {}), ...(open && stage !== 'Received' ? { action: 'PO' as const } : {}), ...(portion.cancelRequest ? { cancelRequest: portion.cancelRequest } : {}) })
    }
    const flow = vendorFlowOf(part)
    if (!flow) continue
    const request = flow.cancelRequest ? { cancelRequest: flow.cancelRequest } : {}
    const quantity = orderQuantity(part)
    const due = effectiveDue(flow)
    if (flow.orderSentAt && flow.winningVendorCode) {
      const stage = deliveryStage(flow, today) as VendorOrderStage
      add('orders', `${flow.winningVendorCode}:${flow.poNumber ?? flow.orderSentAt}`, { kind: 'PO', vendorCode: flow.winningVendorCode, ...(flow.poNumber ? { poNumber: flow.poNumber } : {}), ...(flow.orderDate ? { orderDate: flow.orderDate } : {}) },
        { ...base, quantity, stage, ...(due ? { due } : {}), ...(open && stage !== 'Received' ? { action: 'PO' as const } : {}), ...request })
      continue
    }
    if (flow.winningVendorCode) add('chosen', flow.winningVendorCode, { kind: 'Winner', vendorCode: flow.winningVendorCode }, { ...base, quantity, stage: 'Winner chosen', ...(due ? { due } : {}), ...(open ? { action: 'Winner' as const } : {}), ...request })
    for (const code of Object.keys(flow.rfqSentTo ?? {})) {
      const rfqRequest = openRfqRequests(flow, flow.rfqCancelRequests)?.[code]
      if (code !== flow.winningVendorCode) add('rfqs', code, { kind: 'RFQ', vendorCode: code }, { ...base, quantity, stage: 'RFQ sent', ...(open ? { action: 'RFQ' as const } : {}), ...(rfqRequest ? { cancelRequest: rfqRequest } : {}) })
    }
  }
  const byVendor = (a: VendorOrderGroup, b: VendorOrderGroup) => a.vendorName.localeCompare(b.vendorName)
  return {
    machineCode, status: order.status,
    orders: [...groups.orders.values()].sort((a, b) => String(a.poNumber ?? '').localeCompare(String(b.poNumber ?? '')) || byVendor(a, b)),
    chosen: [...groups.chosen.values()].sort(byVendor),
    rfqs: [...groups.rfqs.values()].sort(byVendor),
    cancelled: [...cancelled.values()].sort((a, b) => b.at.localeCompare(a.at)),
  }
}
