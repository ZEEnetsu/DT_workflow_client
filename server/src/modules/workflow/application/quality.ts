import { randomUUID } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import { assemblyLabel } from '../../../shared/domain/orders.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { dayLabel, dayOf, isDay, istDay } from '../../notifications/domain/time.js'
import { dueDayIssue } from '../../../shared/domain/input-rules.js'
import { modelOf, serialLabel } from './models.js'
import { defaultVendor, openRfqRequests, type AttachmentRecord, type DeliveryStatus, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'

/**
 * Quality inspection and assembly readiness. Every function here is pure: it takes records and
 * returns new ones, plus readable change rows for the audit trail. Callers persist the result
 * inside the workflow lock and write the audit event and notices.
 */

export const DEFECTS = ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'] as const
export type DefectCategory = (typeof DEFECTS)[number]
export const LOT_SOURCES = ['Delivery', 'Replacement', 'In-house machining', 'Rework return', 'Assembly issue'] as const
export type LotSource = (typeof LOT_SOURCES)[number]
/** PPC marks reworked pieces Received; Delayed is worked out from the day they are due back (reworkStage). */
export const RETURN_STATUSES = ['At vendor', 'Received'] as const
export type ReturnStatus = (typeof RETURN_STATUSES)[number]
export type ReturnStage = ReturnStatus | 'Delayed'
/** Photos per finding, kept and new together. */
export const MAX_PHOTOS = 6
export const FINDING_KINDS = ['rework', 'reject'] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

export interface Finding { defects: DefectCategory[]; remark: string; photos: AttachmentRecord[] }
export interface VerdictCounts { ok: number; rework: number; reject: number }
export interface Verdict {
  /** ok + rework + reject === lot.qty */
  counts: VerdictCounts
  /** Present exactly when that count is above zero. */
  findings: { rework?: Finding; reject?: Finding }
  at: string; by: string; byId: string
  /** The drawing Quality inspected against; a newer drawing marks the verdict as revised. */
  drawingId?: string
}
export interface InspectionLot {
  id: string; round: number; source: LotSource; qty: number
  vendorCode?: string; poNumber?: string
  /** poNumber ?? orderSentAt of the delivering order; matches a delivery to its lot. */
  orderRef?: string
  /** Stable client request for a PPC arrival; absent on legacy and other Quality lots. */
  requestId?: string
  reworkId?: string; issueId?: string
  deliveredAt: string; deliveredBy: string
  verdict?: Verdict
  /** PPC confirmed the follow-up; set automatically when nothing was returned. */
  finalizedAt?: string; finalizedBy?: string
  /** PPC withdrew the delivery before inspection. Voided lots count nowhere. */
  voidedAt?: string; voidedBy?: string; voidReason?: string
  /** A later in-house operation replaced this handoff; retained only in inspection history. */
  supersededAt?: string; supersededBy?: string; supersededByStepId?: string
  /** The drawing revision that made these pieces obsolete. */
  supersededByRev?: number
}
export interface ReworkBatch {
  id: string; lotId: string; qty: number; vendorCode?: string; poNumber?: string
  status: ReturnStatus; statusAt: string; returnLotId?: string; confirmedAt: string; confirmedBy: string
  /** The day (YYYY-MM-DD) PPC expects the pieces back, entered on confirming; rework confirmed before return dates may lack it. */
  expectedDate?: string
  /** PPC's revised day after the vendor warned of a delay; the expected day stays as agreed. */
  revisedDate?: string
  /** The India day PPC marked the pieces Received; cleared when they move back. */
  receivedDate?: string
  /**
   * Reworked in-house, not at a vendor; `remake` marks rejected pieces machined again from new material.
   * 'At vendor' then reads as in machining.
   */
  inHouse?: true; remake?: true
}
export interface AssemblyIssue {
  id: string; pieces: number; remark: string; raisedAt: string; raisedBy: string; lotId: string; resolvedAt?: string
  /** The machine (model-level serial number) the pieces came out of; absent when raised on the kit pool. */
  serial?: number
}
export interface PartQuality {
  /** Concurrency token for quality actions; part.revision stays the PPC sheet's token. */
  revision: number
  lots: InspectionLot[]; reworks: ReworkBatch[]; issues: AssemblyIssue[]
  /** Rejected pieces waiting for the current replacement order to finish. */
  reorderBacklog?: { qty: number; lotIds: string[] }
  /** Rework, issues and backlog of the pieces a drawing revision made obsolete; history only. */
  obsolete?: { rev: number; at: string; by: string; reworks: ReworkBatch[]; issues: AssemblyIssue[]; reorderBacklog?: { qty: number; lotIds: string[] } }[]
  /** Projection only (PPC workspace): computed on read, never stored. */
  ledger?: PieceLedger
}
export interface PieceLedger {
  required: number; ok: number; awaiting: number; reworkToConfirm: number; rejectToConfirm: number
  atVendor: number; reordered: number; originalPending: number; shortfall: number
}
/** An order replaced by a re-order or cancelled by the Director; kept on the part for history and the vendor profile. */
export interface ArchivedOrder { flow: VendorFlow; archivedAt: string; archivedBy: string; reason: 'Quality reject' | 'Shortfall' | 'Cancelled' | 'Drawing revision'; cancellation?: Cancellation

  /** A drawing revision sent the part back for a new route after this order: it no longer locks the route. */
  closedByRev?: number }
/**
 * The Director's cancellation of a sent purchase order ('PO'), a chosen vendor before its order went out ('Winner')
 * or one vendor's open RFQ ('RFQ'). `reason` is internal; `note` was added to the vendor's email.
 */
export interface Cancellation { id: string; kind: 'PO' | 'Winner' | 'RFQ'; vendorCode: string; reason: string; note?: string; by: string; byId: string; pendingQty?: number; email?: { dispatchId: string; status: 'pending' | 'sent' | 'failed' | 'uncertain' } }
/** One machine's build of an assembly, keyed `${machineCode}:${assemblyCode}:${serial}`. */
export interface AssemblyBuild {
  machineCode: string; assemblyCode: string; serial: number; status: 'In build' | 'Completed'
  startedAt: string; startedBy: string; completedAt?: string; completedBy?: string; revision: number
}
export type QualityPartStatus = 'Locked' | 'To inspect' | 'Awaiting PPC' | 'In rework' | 'Re-ordered' | 'Approved' | 'Partial'
export interface QualityLock { kind: 'not-ordered' | 'awaiting-delivery' | 'in-house'; label: string }
/** Where the part's next pieces are before they reach Quality. */
export type IncomingStage = 'Not planned' | 'Needs vendor' | 'RFQ sent' | 'PO to send' | 'Ordered' | 'Delayed' | 'In-house'
/** `due` is the day the pieces are due (YYYY-MM-DD), known once the purchase order went out. */
export interface QualityIncoming { stage: IncomingStage; due?: string }
export type AssemblyStatus = 'Collecting parts' | 'Ready to build' | 'In build' | 'Completed'

export interface Actor { id: string; name: string }
/** Readable audit row, e.g. { field: 'Inspection · Lot 1 (Delivery)', before: '', after: 'OK 3 · Rework 1 · Reject 0' }. */
export interface ChangeRow { field: string; before: string; after: string }

// ---- helpers ----

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const canonical = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  : item)
const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null)
const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`

export const emptyQuality = (): PartQuality => ({ revision: 0, lots: [], reworks: [], issues: [] })
const qualityOf = (part: PartRecord): PartQuality => part.quality ?? emptyQuality()
export const vendorFlowOf = (part: PartRecord) => part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
export const vendorHistoryOf = (part: PartRecord) => Array.isArray(part.ppc.vendorHistory) ? part.ppc.vendorHistory as ArchivedOrder[] : []
export const liveLots = (part: PartRecord) => qualityOf(part).lots.filter((lot) => !lot.voidedAt && !lot.supersededAt)
export const hasLiveLots = (part: PartRecord) => liveLots(part).length > 0
export const orderRefOf = (flow: VendorFlow) => flow.poNumber ?? flow.orderSentAt
// ---- partial ordering: the part's orders ----

/** The most pieces one purchase order line may ask for. */
export const MAX_PO_QTY = 1_000_000
/** Purchase orders split off the live flow (partial ordering), oldest first; each is sent and received on its own. */
export const portionsOf = (part: PartRecord): VendorFlow[] => part.ppc.route === 'Vendor' && Array.isArray(part.ppc.portions) ? part.ppc.portions as VendorFlow[] : []
/** Every current order of the part: the split-off purchase orders, then the live flow (sent, or sourcing what is still to order). */
export const orderFlowsOf = (part: PartRecord): VendorFlow[] => { const live = vendorFlowOf(part); return [...portionsOf(part), ...(live ? [live] : [])] }
/** The part's purchase orders that went out, oldest first. */
export const sentFlowsOf = (part: PartRecord) => orderFlowsOf(part).filter((flow) => !!flow.orderSentAt)
/** Sent purchase orders whose pieces have not all arrived. */
export const openSentFlowsOf = (part: PartRecord) => sentFlowsOf(part).filter((flow) => flow.deliveryStatus !== 'Received')
/** Pieces one order asks for: its own quantity, else (an original order) every piece the part needs. */
export const flowQty = (part: PartRecord, flow: VendorFlow) => flow.orderQty ?? requiredPieces(part)
/** The sent order with this vendor, the one numbered `poRef` when given (its PO number or send time); open orders first. */
export function sentFlowOf(part: PartRecord, vendorCode: string, poRef?: string): VendorFlow | undefined {
  const matches = sentFlowsOf(part).filter((flow) => flow.winningVendorCode === vendorCode && (!poRef || orderRefOf(flow) === poRef || flow.poNumber === poRef))
  return matches.find((flow) => flow.deliveryStatus !== 'Received') ?? matches[0]
}
/** The part with one of its orders (the live flow or a portion, matched by identity) replaced. */
export function withOrderFlow(part: PartRecord, target: VendorFlow, next: VendorFlow): PartRecord {
  if (part.ppc.vendor === target) return { ...part, ppc: { ...part.ppc, vendor: next } }
  const portions = portionsOf(part)
  if (!portions.includes(target)) throw new DomainError('conflict', `${part.partNo}: this purchase order changed. Refresh and try again.`)
  return { ...part, ppc: { ...part.ppc, portions: portions.map((flow) => flow === target ? next : flow) } }
}
/** The RFQ record an order keeps once it is split off: only its own vendor and quotation; the RFQ stays with the live flow. */
export function asPortion(flow: VendorFlow): VendorFlow {
  const { rfqSentAt: _sentAt, rfqSentTo: _sentTo, rfqTermsByVendor: _terms, rfqCancelRequests: _requests, poQty: _poQty, winnerChosenAt: _chosen, ...rest } = flow
  const code = flow.winningVendorCode
  return { ...rest, selectedVendorCodes: code ? [code] : [], quotes: flow.quotes.filter((quote) => quote.vendorCode === code), ...(code && flow.rfqSentTo?.[code] ? { rfqSentAt: flow.rfqSentTo[code], rfqSentTo: { [code]: flow.rfqSentTo[code] } } : {}) }
}
/**
 * Pieces of the part still to order now: what the live flow sources while its order has not gone out, else what
 * every order leaves short (the parts list or the batch grew). Re-ordering rejected pieces is Quality's own count.
 */
export function toOrderQty(part: PartRecord): number {
  const live = vendorFlowOf(part)
  if (!live) return 0
  if (!live.orderSentAt) return flowQty(part, live)
  return part.quality || portionsOf(part).length ? Math.max(0, pieceLedger(part).shortfall) : Math.max(0, requiredPieces(part) - sum(sentFlowsOf(part).map((flow) => flowQty(part, flow))))
}
/**
 * Puts `qty` more pieces on the part's list to order: an unsent live flow grows; a sent one joins the portions
 * (it keeps receiving) and a fresh flow starts for the pieces. Bumps part.revision.
 */
/** Pieces the next purchase order of the live flow asks for: PPC's quantity for it, else everything still to order. */
export const nextPoQty = (part: PartRecord) => vendorFlowOf(part)?.poQty ?? orderQuantity(part)
/**
 * The live flow's purchase order went out (`sent`) for `qty` pieces. Ordering less than is still to order splits it
 * off as a portion, and the rest stays to order on a fresh live flow that keeps the RFQ and its quotations (a winner is
 * chosen again, the same vendor allowed). Ordering all of it, or more (spare), keeps it the live order.
 */
export function orderSent(part: PartRecord, sent: VendorFlow, qty: number): PartRecord['ppc'] {
  const before = vendorFlowOf(part)
  const toOrder = before ? flowQty(part, before) : qty
  const { poQty: _poQty, ...flow } = { ...sent, orderQty: qty }
  if (!before || qty >= toOrder) return { ...part.ppc, vendor: flow }
  const asked = before.rfqSentTo ?? {}
  const direct = before.sourcing === 'Direct'
  // A direct order's own price leaves with it; quotations of vendors who had the RFQ stay for the rest.
  const keep = (code: string) => !direct || !!asked[code]
  const requests = openRfqRequests({ ...before, winningVendorCode: undefined, orderSentAt: undefined, sourcing: undefined }, before.rfqCancelRequests)
  const rest: VendorFlow = {
    ...defaultVendor(), rfqSubject: before.rfqSubject, rfqBody: before.rfqBody,
    selectedVendorCodes: before.selectedVendorCodes.filter(keep), quotes: before.quotes.filter((quote) => keep(quote.vendorCode)),
    ...(Object.keys(asked).length ? { rfqSentAt: before.rfqSentAt ?? Object.values(asked).sort()[0], rfqSentTo: asked } : {}),
    ...(before.rfqTermsByVendor ? { rfqTermsByVendor: before.rfqTermsByVendor } : {}), ...(requests ? { rfqCancelRequests: requests } : {}),
    orderQty: toOrder - qty, ...(before.reorder ? { reorder: before.reorder } : {}),
  }
  return { ...part.ppc, portions: [...portionsOf(part), asPortion(flow)], vendor: rest }
}
/**
 * The part's latest split-off order becomes its live order again, taking back the RFQ record the live flow kept;
 * used once nothing is left to order.
 */
function rejoinLatest(part: PartRecord): PartRecord {
  const portions = portionsOf(part), live = vendorFlowOf(part)
  const last = portions[portions.length - 1]
  if (!last || !live) return part
  const merged: VendorFlow = {
    ...last, selectedVendorCodes: [...new Set([...live.selectedVendorCodes, ...last.selectedVendorCodes])],
    quotes: [...live.quotes.filter((quote) => quote.vendorCode !== last.winningVendorCode), ...last.quotes],
    ...(live.rfqSentTo || last.rfqSentTo ? { rfqSentAt: [live.rfqSentAt, last.rfqSentAt].filter(Boolean).sort()[0], rfqSentTo: { ...live.rfqSentTo, ...last.rfqSentTo } } : {}),
    ...(live.rfqTermsByVendor ? { rfqTermsByVendor: { ...live.rfqTermsByVendor, ...last.rfqTermsByVendor } } : {}),
  }
  const { portions: _portions, ...ppc } = part.ppc
  return { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...ppc, vendor: merged, ...(portions.length > 1 ? { portions: portions.slice(0, -1) } : {}) } }
}
/**
 * After the part's required pieces changed (the batch's machine count), its orders follow: more pieces go on the list
 * to order at once; fewer shrink only what is still to order with no vendor chosen. Sent orders never change; what they
 * bring beyond the need is spare. An unsent original order follows the part by itself.
 */
export function followRequired(after: PartRecord, before: PartRecord): PartRecord {
  const delta = requiredPieces(after) - requiredPieces(before)
  const live = vendorFlowOf(after)
  if (!delta || !live || (!portionsOf(after).length && !live.orderSentAt)) return after
  if (live.orderSentAt) return delta > 0 ? addToOrder(after, toOrderQty(after)) : after
  if (live.orderQty === undefined) return after
  if (delta > 0) return { ...after, revision: (after.revision ?? 0) + 1, ppc: { ...after.ppc, vendor: { ...live, orderQty: live.orderQty + delta } } }
  if (live.winningVendorCode) return after
  const left = live.orderQty + delta
  return left > 0 ? { ...after, revision: (after.revision ?? 0) + 1, ppc: { ...after.ppc, vendor: { ...live, orderQty: left } } } : rejoinLatest(after)
}
export function addToOrder(part: PartRecord, qty: number, fresh: Partial<VendorFlow> = {}): PartRecord {
  const live = vendorFlowOf(part)
  if (!live || qty <= 0) return part
  if (!live.orderSentAt) return { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: { ...live, orderQty: flowQty(part, live) + qty } } }
  return { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, portions: [...portionsOf(part), { ...live, orderQty: flowQty(part, live) }], vendor: { ...defaultVendor(), ...fresh, orderQty: qty } } }
}

export const arrivalLots = (part: PartRecord, flow = vendorFlowOf(part)) => flow ? liveLots(part).filter((lot) =>
  (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === orderRefOf(flow)) : []
export const receivedPieces = (part: PartRecord, flow = vendorFlowOf(part)) => {
  if (!flow) return 0
  const lots = arrivalLots(part, flow)
  if (lots.length) return lots.reduce((total, lot) => total + lot.qty, 0)
  const tracked = part.quality?.lots.some((lot) => (lot.source === 'Delivery' || lot.source === 'Replacement') && lot.orderRef === orderRefOf(flow))
  if (flow.deliveryStatus === 'Received' && !tracked) return flowQty(part, flow)
  return 0
}
export const pendingPieces = (part: PartRecord, flow = vendorFlowOf(part)) => flow ? flow.deliveryStatus === 'Received' ? 0 : Math.max(0, flowQty(part, flow) - receivedPieces(part, flow)) : 0
/** Where a vendor order stands: the stored status, with Delayed worked out from the due day. */
export type DeliveryStage = DeliveryStatus | 'Delayed'
type ReceiptFlow = Pick<VendorFlow, 'deliveryStatus' | 'revisedDate' | 'quotes' | 'winningVendorCode'>
/** The day the order is due: PPC's revised day once the vendor warned of a delay, else the winning quote's day. */
export const effectiveDue = (flow: { revisedDate?: string; winningVendorCode?: string; quotes?: { vendorCode: string; expectedDate?: string }[] }) =>
  dayOf(flow.revisedDate) ?? dayOf(flow.quotes?.find((quote) => quote.vendorCode === flow.winningVendorCode)?.expectedDate)
/** An order not received by the end of its due day is Delayed from the next India day (`today` is YYYY-MM-DD). */
export function deliveryStage(flow: ReceiptFlow, today: string): DeliveryStage {
  if (flow.deliveryStatus !== 'Ordered' && flow.deliveryStatus !== 'Partially received') return flow.deliveryStatus
  const due = effectiveDue(flow)
  return due && today > due ? 'Delayed' : flow.deliveryStatus
}
/** The day reworked pieces are due back: PPC's revised day once the vendor warned of a delay, else the expected day. */
export const reworkDue = (batch: Pick<ReworkBatch, 'expectedDate' | 'revisedDate'>) => dayOf(batch.revisedDate) ?? dayOf(batch.expectedDate)
/** Rework not back by the end of its due day is Delayed from the next India day, like a vendor order. */
export function reworkStage(batch: Pick<ReworkBatch, 'status' | 'expectedDate' | 'revisedDate'>, today: string): ReturnStage {
  if (batch.status === 'Received') return 'Received'
  const due = reworkDue(batch)
  return due && today > due ? 'Delayed' : 'At vendor'
}
/** Pieces every machine of the part's order needs: the parts list's quantity is per machine. */
export const requiredPieces = (part: PartRecord) => part.quantity * (part.units ?? 1)
/**
 * Pieces the current order asks the vendor for: a re-order covers only the replaced pieces, and a sent
 * purchase order keeps the quantity it was sent with.
 */
export const orderQuantity = (part: PartRecord) => vendorFlowOf(part)?.orderQty ?? requiredPieces(part)
/**
 * Pieces a received order asked the vendor for. An order sent before purchase orders kept their
 * quantity falls back to the lot its delivery handed to Quality.
 */
export function orderedQuantity(part: PartRecord, flow: VendorFlow) {
  if (flow.orderQty !== undefined) return flow.orderQty
  const orderRef = orderRefOf(flow)
  const lot = orderRef ? [...liveLots(part)].reverse().find((item) => (item.source === 'Delivery' || item.source === 'Replacement') && item.orderRef === orderRef) : undefined
  return lot ? arrivalLots(part, flow).reduce((total, item) => total + item.qty, 0) : requiredPieces(part)
}
/** Nothing went to a vendor yet on this order: no RFQ and no purchase order. */
const nothingSent = (flow: VendorFlow) => !flow.orderSentAt && !flow.rfqSentAt && !Object.keys(flow.rfqSentTo ?? {}).length
const nextRound = (quality: PartQuality) => Math.max(0, ...quality.lots.filter((lot) => !lot.voidedAt).map((lot) => lot.round)) + 1
export const lotLabel = (lot: Pick<InspectionLot, 'round' | 'source'>) => `Lot ${lot.round} (${lot.source})`
export const countsText = (counts: VerdictCounts) => `OK ${counts.ok} · Rework ${counts.rework} · Reject ${counts.reject}`
const findingText = (finding?: Finding) => finding ? `${finding.defects.join(', ')} · ${finding.remark}${finding.photos.length ? ` · ${finding.photos.length} photo${finding.photos.length === 1 ? '' : 's'}` : ''}` : ''

function lotOf(quality: PartQuality, lotId: string) {
  const lot = quality.lots.find((item) => item.id === lotId)
  if (!lot) throw new DomainError('not_found', 'Inspection lot not found.')
  if (lot.voidedAt || lot.supersededAt) throw new DomainError('conflict', 'This Quality lot is no longer current. Refresh the board.')
  return lot
}
function checkRevision(part: PartRecord, revision: number) {
  if (revision !== qualityOf(part).revision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh and try again.`)
}
const withQuality = (part: PartRecord, quality: PartQuality): PartRecord => ({ ...part, quality })
const replaceLot = (quality: PartQuality, lot: InspectionLot) => quality.lots.map((item) => item.id === lot.id ? lot : item)

// ---- ledger and status ----

/**
 * Where every required piece is right now. The buckets add up to `required`; `shortfall` is what
 * is left over: positive when the parts list or the order's machines grew after the purchase order went
 * out (shown at once, re-ordered after delivery), negative when they shrank.
 */
export function pieceLedger(part: PartRecord): PieceLedger {
  const quality = qualityOf(part)
  const live = liveLots(part)
  const required = requiredPieces(part)
  const ok = sum(live.map((lot) => lot.verdict?.counts.ok ?? 0)) - sum(quality.issues.map((issue) => issue.pieces))
  const awaiting = sum(live.filter((lot) => !lot.verdict).map((lot) => lot.qty))
  const open = live.filter((lot) => lot.verdict && !lot.finalizedAt)
  const reworkToConfirm = sum(open.map((lot) => lot.verdict!.counts.rework))
  const rejectToConfirm = sum(open.map((lot) => lot.verdict!.counts.reject))
  const atVendor = sum(quality.reworks.filter((batch) => batch.status !== 'Received').map((batch) => batch.qty))
  const flow = vendorFlowOf(part)
  const flows = orderFlowsOf(part)
  const replacing = sum(flows.filter((item) => item.reorder).map((item) => pendingPieces(part, item)))
  const reordered = (quality.reorderBacklog?.qty ?? 0) + replacing
  // The original orders bring what they asked for: pieces beyond the sent purchase orders are short, not pending.
  const originalPending = flow
    ? Math.min(sum(flows.filter((item) => !item.reorder).map((item) => pendingPieces(part, item))), required)
    : (live.length ? 0 : required)
  const shortfall = required - (ok + awaiting + reworkToConfirm + rejectToConfirm + atVendor + reordered + originalPending)
  return { required, ok, awaiting, reworkToConfirm, rejectToConfirm, atVendor, reordered, originalPending, shortfall }
}

/** First match wins. */
export function qualityStatus(part: PartRecord, ledger = pieceLedger(part)): QualityPartStatus {
  const live = liveLots(part)
  if (live.some((lot) => !lot.verdict)) return 'To inspect'
  if (ledger.reworkToConfirm + ledger.rejectToConfirm > 0) return 'Awaiting PPC'
  if (ledger.atVendor > 0) return 'In rework'
  if (ledger.reordered > 0) return 'Re-ordered'
  if (ledger.ok >= ledger.required) return 'Approved'
  if (!live.length) return 'Locked'
  return 'Partial'
}

/** Why a part without received pieces is locked; only meaningful when the status is 'Locked'. */
export function qualityLock(part: PartRecord): QualityLock {
  if (part.ppc.route === 'In-house') return { kind: 'in-house', label: 'In-house · awaiting machining' }
  if (orderFlowsOf(part).some((flow) => ['Ordered', 'Partially received', 'Received'].includes(flow.deliveryStatus))) return { kind: 'awaiting-delivery', label: 'Awaiting receipt' }
  return { kind: 'not-ordered', label: 'Not ordered yet' }
}

/**
 * How far the current order is from reaching Quality, for its arrival column: the same steps PPC takes,
 * plus the due day once the order is out (Delayed after it). Nothing once the order is received, and
 * nothing for an in-house part that already reached Quality.
 */
export function qualityIncoming(part: PartRecord, today = istDay(new Date())): QualityIncoming | undefined {
  if (part.ppc.route === 'In-house') return hasLiveLots(part) ? undefined : { stage: 'In-house' }
  const flow = vendorFlowOf(part)
  if (!flow) return hasLiveLots(part) ? undefined : { stage: 'Not planned' }
  // Any order still on its way comes first: the earliest due day, Delayed when one of them is late.
  const open = openSentFlowsOf(part)
  if (open.length) {
    const due = open.map((item) => effectiveDue(item)).filter((day): day is string => !!day).sort()[0]
    return { stage: open.some((item) => deliveryStage(item, today) === 'Delayed') ? 'Delayed' : 'Ordered', ...(due ? { due } : {}) }
  }
  if (flow.orderSentAt) return undefined
  if (flow.winningVendorCode) return { stage: 'PO to send' }
  if (flow.rfqSentAt || Object.keys(flow.rfqSentTo ?? {}).length) return { stage: 'RFQ sent' }
  return { stage: 'Needs vendor' }
}

/**
 * Stamps open assembly issues resolved, oldest first, once Quality inspected their pieces and the OK pieces
 * (with those still owed to other machines' issues) again cover a kit for every machine that `started`
 * building the assembly. An issue whose pieces Quality has not inspected yet stays open. Without
 * `started`, every machine of the order counts as building: with one machine, every required piece.
 */
export function settleIssues(part: PartRecord, at: string, started = part.units ?? 1): PartRecord {
  const quality = part.quality
  const inspected = (issue: AssemblyIssue) => quality!.lots.some((lot) => lot.id === issue.lotId && !!lot.verdict)
  if (!quality?.issues.some((issue) => !issue.resolvedAt && inspected(issue))) return part
  const { ok } = pieceLedger(part)
  const need = part.quantity * started
  let owed = sum(openIssues(part).filter((issue) => issue.serial !== undefined).map((issue) => issue.pieces))
  let changed = false
  const issues = quality.issues.map((issue) => {
    if (issue.resolvedAt || !inspected(issue)) return issue
    const rest = owed - (issue.serial !== undefined ? issue.pieces : 0)
    if (ok + rest < need) return issue
    owed = rest; changed = true
    return { ...issue, resolvedAt: at }
  })
  return changed ? withQuality(part, { ...quality, issues }) : part
}

/** A Designer change to the quantity can leave the OK pieces covering it, which settles inspected issues. */
export const settleQuantityChange = (before: PartRecord, after: PartRecord, at: string, started?: number) => after.quantity === before.quantity ? after : settleIssues(after, at, started)

// ---- receiving from the PPC sheet ----

/**
 * A PPC sheet save that moves the vendor order to Received hands its pieces to Quality as a lot.
 * Moving it away from Received withdraws that lot, unless Quality already inspected it.
 */
export function applyDelivery(before: PartRecord, after: PartRecord, actor: Actor, at: string, reason = ''): { part: PartRecord; created?: InspectionLot; voided?: InspectionLot } {
  const was = vendorFlowOf(before), next = vendorFlowOf(after)
  if (!was || !next) return { part: after }
  const wasDelivered = was.deliveryStatus === 'Received', isDelivered = next.deliveryStatus === 'Received'
  if (wasDelivered === isDelivered) return { part: after }
  const quality = qualityOf(after)
  if (isDelivered) {
    const orderRef = orderRefOf(next)
    const lot: InspectionLot = {
      id: randomUUID(), round: nextRound(quality), source: next.reorder ? 'Replacement' : 'Delivery', qty: orderQuantity(after),
      ...(next.winningVendorCode ? { vendorCode: next.winningVendorCode } : {}), ...(next.poNumber ? { poNumber: next.poNumber } : {}), ...(orderRef ? { orderRef } : {}),
      deliveredAt: at, deliveredBy: actor.name,
    }
    return { part: withQuality(after, { ...quality, revision: quality.revision + 1, lots: [...quality.lots, lot] }), created: lot }
  }
  const orderRef = orderRefOf(was)
  const lot = [...quality.lots].reverse().find((item) => !item.voidedAt && (item.source === 'Delivery' || item.source === 'Replacement') && item.orderRef === orderRef)
  if (!lot) return { part: after }
  if (lot.verdict) throw new DomainError('conflict', `Quality already inspected these pieces of ${after.partNo}, so the receipt cannot be undone.`)
  const voided: InspectionLot = { ...lot, voidedAt: at, voidedBy: actor.name, ...(reason ? { voidReason: reason } : {}) }
  return { part: withQuality(after, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, voided) }), voided }
}

/**
 * The sent purchase order an arrival or a date belongs to: the one with this PO reference (PO number or send time),
 * else the live flow's. With several orders out, the client names the order.
 */
export function receivingFlowOf(part: PartRecord, poRef?: string): VendorFlow | undefined {
  if (poRef) return sentFlowsOf(part).find((flow) => orderRefOf(flow) === poRef || flow.poNumber === poRef)
  const live = vendorFlowOf(part)
  if (live?.orderSentAt) return live
  const open = openSentFlowsOf(part)
  return open.length === 1 ? open[0] : undefined
}

/** Each PPC arrival creates one Quality lot; the PO status follows the sum of live arrivals. `poRef` picks the order. */
export function addArrival(part: PartRecord, qty: number, requestId: string, actor: Actor, at: string, returnedMaterialQty?: number, poRef?: string): PartRecord {
  const flow = receivingFlowOf(part, poRef)
  if (!flow?.orderSentAt) throw new DomainError('conflict', poRef ? 'This purchase order is not on the part any more. Refresh and try again.' : 'Send the purchase order before recording an arrival.')
  if (!Number.isInteger(qty) || qty < 1 || qty > pendingPieces(part, flow)) throw new DomainError('invalid', `Enter 1 to ${pendingPieces(part, flow)} received pieces.`)
  const material = flow.poTerms?.material
  if (returnedMaterialQty !== undefined && (material?.source !== 'house' || !Number.isFinite(returnedMaterialQty) || returnedMaterialQty < 0 || returnedMaterialQty > material.quantity)) throw new DomainError('invalid', 'Enter a returned material quantity between zero and the supplied quantity.')
  const returned = returnedMaterialQty ?? flow.returnedMaterialQty
  const total = receivedPieces(part, flow) + qty
  if (total === flowQty(part, flow) && material?.source === 'house' && (returned ?? 0) < (material.expectedReturn ?? 0)) throw new DomainError('invalid', 'Record the expected leftover material return before marking the parts Received.')
  const status = total === flowQty(part, flow) ? 'Received' : 'Partially received'
  const quality = qualityOf(part)
  const lot: InspectionLot = { id: randomUUID(), requestId, round: nextRound(quality), source: flow.reorder ? 'Replacement' : 'Delivery', qty,
    ...(flow.winningVendorCode ? { vendorCode: flow.winningVendorCode } : {}), ...(flow.poNumber ? { poNumber: flow.poNumber } : {}),
    orderRef: orderRefOf(flow), deliveredAt: at, deliveredBy: actor.name }
  const next = withOrderFlow(part, flow, { ...flow, deliveryStatus: status, ...(status === 'Received' ? { receivedDate: istDay(new Date(at)), cancelRequest: undefined } : {}), ...(returnedMaterialQty !== undefined ? { returnedMaterialQty } : {}) })
  return { ...next, revision: (part.revision ?? 0) + 1, quality: { ...quality, revision: quality.revision + 1, lots: [...quality.lots, lot] } }
}

/** PPC may correct one arrival while Quality has not inspected its lot. */
export function voidArrival(part: PartRecord, lotId: string, actor: Actor, at: string, reason: string): PartRecord {
  const flow = sentFlowsOf(part).find((item) => arrivalLots(part, item).some((lot) => lot.id === lotId))
  const lot = flow ? arrivalLots(part, flow).find((item) => item.id === lotId) : undefined
  if (!flow?.orderSentAt || !lot) throw new DomainError('not_found', 'Arrival not found on the current purchase order.')
  if (lot.verdict) throw new DomainError('conflict', 'Quality already inspected these pieces, so the arrival cannot be removed.')
  const quality = qualityOf(part)
  const lots = quality.lots.map((item) => item.id === lotId ? { ...item, voidedAt: at, voidedBy: actor.name, voidReason: reason } : item)
  const received = receivedPieces({ ...part, quality: { ...quality, lots } }, flow)
  const next = withOrderFlow(part, flow, { ...flow, deliveryStatus: received ? 'Partially received' : 'Ordered', receivedDate: undefined })
  return { ...next, revision: (part.revision ?? 0) + 1, quality: { ...quality, revision: quality.revision + 1, lots } }
}

/** Parts marked Received before inspection tracking existed get their lot once, so Quality can inspect them. */
export function needsDeliveryBackfill(part: PartRecord) {
  return !part.quality && part.kind === 'MFG' && !!part.drawing && vendorFlowOf(part)?.deliveryStatus === 'Received'
}
export function backfillDelivery(part: PartRecord, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[] } {
  if (!needsDeliveryBackfill(part)) return { part, changes: [] }
  const flow = vendorFlowOf(part)!
  const { part: next, created } = applyDelivery({ ...part, ppc: { ...part.ppc, vendor: { ...flow, deliveryStatus: 'Ordered' } } }, part, actor, at)
  return { part: next, changes: created ? [{ field: `Inspection · ${lotLabel(created)}`, before: '', after: `${pcs(created.qty)} received before inspection tracking` }] : [] }
}

// ---- Quality verdicts ----

export interface FindingInput { defects: readonly string[]; remark: string; keepPhotoIds?: readonly string[] }
export interface VerdictInput { qualityRevision: number; counts: VerdictCounts; findings: { rework?: FindingInput; reject?: FindingInput }; reason?: string }
export type NewPhotos = Partial<Record<FindingKind, AttachmentRecord[]>>

/** Validates a verdict before any photo is stored. `newPhotos` counts the uploads per finding. */
export function checkVerdict(part: PartRecord, lotId: string, input: VerdictInput, newPhotos: Partial<Record<FindingKind, number>> = {}) {
  const quality = qualityOf(part)
  const lot = lotOf(quality, lotId)
  checkRevision(part, input.qualityRevision)
  if (lot.finalizedAt) throw new DomainError('conflict', 'PPC already finalized this inspection, so it can no longer change.')
  const { counts } = input
  for (const key of ['ok', 'rework', 'reject'] as const) if (!Number.isInteger(counts[key]) || counts[key] < 0) throw new DomainError('invalid', 'Piece counts must be whole numbers of 0 or more.')
  if (counts.ok + counts.rework + counts.reject !== lot.qty) throw new DomainError('invalid', `OK, Rework and Reject must add up to the ${pcs(lot.qty)} in this lot.`)
  const previous = lot.verdict
  for (const kind of FINDING_KINDS) {
    const finding = input.findings[kind]
    const label = kind === 'rework' ? 'Rework' : 'Reject'
    if (counts[kind] > 0 && !finding) throw new DomainError('invalid', `${label} pieces need defect categories and a remark.`)
    if (counts[kind] === 0 && finding) throw new DomainError('invalid', `No pieces are marked ${label}, so remove its finding.`)
    if (!finding) { if (newPhotos[kind]) throw new DomainError('invalid', `${label} photos need a ${label} finding.`); continue }
    const defects = finding.defects
    if (!defects.length || defects.length > DEFECTS.length || new Set(defects).size !== defects.length || defects.some((defect) => !(DEFECTS as readonly string[]).includes(defect))) {
      throw new DomainError('invalid', `Choose 1 to ${DEFECTS.length} different defect categories for ${label}.`)
    }
    const remark = finding.remark.trim()
    if (!remark || remark.length > 1000) throw new DomainError('invalid', `Enter a ${label} remark of 1 to 1000 characters.`)
    const existing = previous?.findings[kind]?.photos ?? []
    const keep = finding.keepPhotoIds ?? []
    if (new Set(keep).size !== keep.length || keep.some((id) => !existing.some((photo) => photo.id === id))) throw new DomainError('invalid', `A kept ${label} photo is not on this inspection.`)
    if (keep.length + (newPhotos[kind] ?? 0) > MAX_PHOTOS) throw new DomainError('invalid', `Attach at most ${MAX_PHOTOS} photos per finding.`)
  }
  if (previous) {
    if (!input.reason?.trim()) throw new DomainError('invalid', 'Enter a reason before changing a saved inspection.')
    if (counts.ok < previous.counts.ok) throw new DomainError('conflict', `Approved pieces are locked: OK cannot go below ${previous.counts.ok}.`)
  }
  return { lot, previous }
}

export interface VerdictOutcome { part: PartRecord; changes: ChangeRow[]; changed: boolean; okDelta: number; returned: number; lot: InspectionLot }

/**
 * Records or edits Quality's verdict on one lot. Nothing returned (rework + reject = 0) finalizes it at once.
 * `shown` is how the inspector saw a stored remark (links withheld): a remark sent back exactly as shown keeps the stored text.
 */
export function recordVerdict(part: PartRecord, lotId: string, input: VerdictInput, photos: NewPhotos, actor: Actor, at: string, options: { shown?: (remark: string) => string; started?: number } = {}): VerdictOutcome {
  const { lot, previous } = checkVerdict(part, lotId, input, { rework: photos.rework?.length ?? 0, reject: photos.reject?.length ?? 0 })
  const { shown = (remark: string) => remark } = options
  const quality = qualityOf(part)
  const counts = { ok: input.counts.ok, rework: input.counts.rework, reject: input.counts.reject }
  const findings: Verdict['findings'] = {}
  for (const kind of FINDING_KINDS) {
    const finding = input.findings[kind]
    if (!finding) continue
    const earlier = previous?.findings[kind]
    const kept = (earlier?.photos ?? []).filter((photo) => finding.keepPhotoIds?.includes(photo.id))
    const remark = finding.remark.trim()
    findings[kind] = { defects: [...finding.defects] as DefectCategory[], remark: earlier && remark === shown(earlier.remark).trim() ? earlier.remark : remark, photos: [...kept, ...photos[kind] ?? []] }
  }
  if (previous && same(previous.counts, counts) && same(previous.findings, findings)) return { part, changes: [], changed: false, okDelta: 0, returned: 0, lot }
  const verdict: Verdict = { counts, findings, at, by: actor.name, byId: actor.id, ...(part.drawing ? { drawingId: part.drawing.id } : {}) }
  const returned = counts.rework + counts.reject
  const next: InspectionLot = { ...lot, verdict, ...(returned === 0 ? { finalizedAt: at, finalizedBy: actor.name } : {}) }
  const changes: ChangeRow[] = [{ field: `Inspection · ${lotLabel(lot)}`, before: previous ? countsText(previous.counts) : '', after: countsText(counts) }]
  for (const kind of FINDING_KINDS) {
    if (same(previous?.findings[kind], findings[kind])) continue
    const before = findingText(previous?.findings[kind]), after = findingText(findings[kind])
    changes.push({ field: `${lotLabel(lot)} · ${kind === 'rework' ? 'Rework' : 'Reject'} finding`, before, after: before === after ? `${after} · photos changed` : after })
  }
  const updated = settleIssues(withQuality(part, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, next) }), at, options.started)
  return { part: updated, changes, changed: true, okDelta: counts.ok - (previous?.counts.ok ?? 0), returned, lot: next }
}

// ---- PPC follow-up ----

export type ReorderOutcome = 'archived' | 'merged' | 'split' | 'backlog'

/**
 * Orders `qty` rejected pieces again. A received order is archived and a fresh order cycle starts
 * for the pieces (plus any backlog); an unsent replacement grows; otherwise the pieces wait in the
 * backlog. The first two reset the vendor flow, so they bump part.revision (the PPC sheet token).
 * quality.revision is left to the calling action.
 * `mailPending`: a combined email for the part may already have reached the vendor (its delivery is
 * uncertain until a mailbox review), so a replacement that looks unsent must not grow.
 */
export function applyReorder(part: PartRecord, qty: number, lotIds: string[], actor: Actor, at: string, reason: ArchivedOrder['reason'] = 'Quality reject', options: { mailPending?: boolean } = {}): { part: PartRecord; outcome: ReorderOutcome; changes: ChangeRow[]; archived?: ArchivedOrder } {
  const quality = qualityOf(part)
  const backlog = quality.reorderBacklog ?? { qty: 0, lotIds: [] }
  const total = qty + backlog.qty
  const sources = [...new Set([...backlog.lotIds, ...lotIds])]
  const flow = vendorFlowOf(part)
  const { reorderBacklog: _cleared, ...withoutBacklog } = quality
  if (flow && flow.deliveryStatus === 'Received') {
    // The archived order keeps the quantity the vendor was asked for, even after the Designer changed the part's quantity.
    const ordered = orderedQuantity(part, flow)
    const archived: ArchivedOrder = { flow: { ...flow, orderQty: ordered }, archivedAt: at, archivedBy: actor.name, reason }
    const fresh: VendorFlow = { ...defaultVendor(), orderQty: total, reorder: { lotIds: sources, startedAt: at, startedBy: actor.name } }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: fresh, vendorHistory: [...vendorHistoryOf(part), archived] }, quality: withoutBacklog },
      outcome: 'archived', archived,
      changes: [
        { field: 'Purchase order', before: `${flow.poNumber ?? 'Order'} · Received`, after: `Archived (${reason}) · new order cycle` },
        ...(ordered !== total ? [{ field: 'Order quantity', before: String(ordered), after: String(total) }] : []),
      ],
    }
  }
  if (flow?.reorder && nothingSent(flow) && !options.mailPending) {
    const grown: VendorFlow = { ...flow, orderQty: (flow.orderQty ?? 0) + total, reorder: { ...flow.reorder, lotIds: [...new Set([...flow.reorder.lotIds, ...sources])] } }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: grown }, quality: withoutBacklog },
      outcome: 'merged',
      changes: [{ field: 'Order quantity', before: String(flow.orderQty ?? 0), after: String(grown.orderQty) }],
    }
  }
  // Partial ordering: what is still to order takes the pieces too, before its order goes out.
  if (flow && !flow.orderSentAt && flow.orderQty !== undefined && portionsOf(part).length && !options.mailPending) {
    const grown: VendorFlow = { ...flow, orderQty: flow.orderQty + total }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: grown }, quality: withoutBacklog },
      outcome: 'merged',
      changes: [{ field: 'Still to order', before: String(flow.orderQty), after: String(grown.orderQty) }],
    }
  }
  // An order still on its way keeps coming as its own purchase order; a fresh order cycle starts for the pieces.
  if (flow?.orderSentAt && !options.mailPending) {
    const fresh: VendorFlow = { ...defaultVendor(), orderQty: total, reorder: { lotIds: sources, startedAt: at, startedBy: actor.name } }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, portions: [...portionsOf(part), { ...flow, orderQty: flowQty(part, flow) }], vendor: fresh }, quality: withoutBacklog },
      outcome: 'split',
      changes: [{ field: 'Purchase order', before: `${flow.poNumber ?? 'Order'} · ${flow.deliveryStatus}`, after: `Still coming · new order cycle for ${pcs(total)}` }],
    }
  }
  return {
    part: withQuality(part, { ...quality, reorderBacklog: { qty: total, lotIds: sources } }),
    outcome: 'backlog',
    changes: [{ field: 'Re-order backlog', before: backlog.qty ? pcs(backlog.qty) : '', after: pcs(total) }],
  }
}

/** Rework and reject pieces Quality returned that PPC has not confirmed yet. */
export const toConfirm = (part: PartRecord) => { const ledger = pieceLedger(part); return ledger.reworkToConfirm + ledger.rejectToConfirm }

/**
 * PPC confirms Quality's returns on a lot (it cannot overturn them): rework goes back to the same
 * vendor and PO, expected back on `expectedDate`; rejects are re-ordered. No email goes to the vendor.
 * An in-house part's rework and rejects go back to the shop floor instead, each as an in-house batch due on
 * `expectedDate`; PPC marks it Received when the pieces are machined, and they return to Quality as a new lot.
 * `mailPending` as in applyReorder. With `dueFrom` (the request's time) the return day may not be in the past.
 */
export function confirmReturn(part: PartRecord, lotId: string, input: { qualityRevision: number; expectedDate?: string }, actor: Actor, at: string, options: { mailPending?: boolean; started?: number; dueFrom?: Date } = {}): { part: PartRecord; changes: ChangeRow[]; rework?: ReworkBatch; reorder?: ReorderOutcome; archived?: ArchivedOrder } {
  const quality = qualityOf(part)
  const lot = lotOf(quality, lotId)
  checkRevision(part, input.qualityRevision)
  if (!lot.verdict) throw new DomainError('conflict', 'Quality has not inspected this lot yet.')
  const { rework, reject } = lot.verdict.counts
  if (rework + reject === 0) throw new DomainError('conflict', 'Quality approved every piece of this lot, so there is nothing to confirm.')
  if (lot.finalizedAt) throw new DomainError('conflict', 'This inspection was already confirmed.')
  const inHouse = part.ppc.route === 'In-house'
  if (!vendorFlowOf(part) && !inHouse) throw new DomainError('conflict', `${part.partNo} has no vendor or in-house route, so its returns have nowhere to go.`)
  const expectedDate = input.expectedDate?.trim() ?? ''
  const dated = rework > 0 || inHouse && reject > 0
  if (dated && !expectedDate) throw new DomainError('invalid', inHouse ? 'Enter the day the shop floor will have the pieces machined again.' : 'Enter the day the reworked pieces are expected back.')
  if (dated && !isDay(expectedDate)) throw new DomainError('invalid', 'Expected return date is invalid.')
  if (dated && options.dueFrom) dueCheck(expectedDate, 'Expected return date', options.dueFrom)
  const finalized: InspectionLot = { ...lot, finalizedAt: at, finalizedBy: actor.name }
  if (inHouse) {
    const batch = (qty: number, remake: boolean): ReworkBatch => ({ id: randomUUID(), lotId: lot.id, qty, inHouse: true, ...(remake ? { remake: true as const } : {}),
      status: 'At vendor', statusAt: at, expectedDate, confirmedAt: at, confirmedBy: actor.name })
    const batches = [...rework > 0 ? [batch(rework, false)] : [], ...reject > 0 ? [batch(reject, true)] : []]
    const next = withQuality(part, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, finalized), reworks: [...quality.reworks, ...batches] })
    const returned = [rework && `Rework ${rework}`, reject && `Reject ${reject}`].filter(Boolean).join(' · ')
    const outcome = [rework && `${rework} back to machining for rework`, reject && `${reject} to machine again`].filter(Boolean).join(' · ')
    return { part: settleIssues(next, at, options.started), changes: [{ field: 'Quality return', before: `${returned} (Round ${lot.round})`, after: `${outcome} · due ${dayLabel(expectedDate)}` }], ...(batches[0] ? { rework: batches[0] } : {}) }
  }
  const batch: ReworkBatch | undefined = rework > 0 ? {
    id: randomUUID(), lotId: lot.id, qty: rework, ...(lot.vendorCode ? { vendorCode: lot.vendorCode } : {}), ...(lot.poNumber ? { poNumber: lot.poNumber } : {}),
    status: 'At vendor', statusAt: at, expectedDate, confirmedAt: at, confirmedBy: actor.name,
  } : undefined
  let next = withQuality(part, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, finalized), reworks: batch ? [...quality.reworks, batch] : quality.reworks })
  let reorder: ReturnType<typeof applyReorder> | undefined
  if (reject > 0) { reorder = applyReorder(next, reject, [lot.id], actor, at, 'Quality reject', options); next = reorder.part }
  const returned = [rework && `Rework ${rework}`, reject && `Reject ${reject}`].filter(Boolean).join(' · ')
  const outcome = [rework && `${rework} at vendor for rework · expected back ${dayLabel(expectedDate)}`, reject && (reorder?.outcome === 'backlog' ? `${reject} waiting to re-order` : `${reject} re-ordered`)].filter(Boolean).join(' · ')
  const changes: ChangeRow[] = [{ field: 'Quality return', before: `${returned} (Round ${lot.round})`, after: outcome }, ...reorder?.changes ?? []]
  return { part: settleIssues(next, at, options.started), changes, ...(batch ? { rework: batch } : {}), ...(reorder ? { reorder: reorder.outcome } : {}), ...(reorder?.archived ? { archived: reorder.archived } : {}) }
}

const dueCheck = (day: string, label: string, now: Date) => { const problem = dueDayIssue(day, label, now); if (problem) throw new DomainError('invalid', problem) }

const reworkOf = (quality: PartQuality, reworkId: string) => {
  const batch = quality.reworks.find((item) => item.id === reworkId)
  if (!batch) throw new DomainError('not_found', 'Rework not found.')
  return batch
}

/**
 * PPC marks reworked pieces Received, dated with the India day: they go back to Quality as a new lot.
 * Moving them back to At vendor needs a reason, clears the day and withdraws that lot, unless Quality
 * already inspected it.
 */
export function setReworkStatus(part: PartRecord, reworkId: string, input: { qualityRevision: number; status: string; reason?: string }, actor: Actor, at: string, options: { started?: number } = {}): { part: PartRecord; changes: ChangeRow[]; created?: InspectionLot; voided?: InspectionLot } {
  const quality = qualityOf(part)
  const batch = reworkOf(quality, reworkId)
  checkRevision(part, input.qualityRevision)
  const status = input.status as ReturnStatus
  if (!RETURN_STATUSES.includes(status)) throw new DomainError('invalid', 'Choose At vendor or Received.')
  if (status === batch.status) throw new DomainError('invalid', `The rework is already ${status}.`)
  const reason = input.reason?.trim() ?? ''
  if (status === 'At vendor' && !reason) throw new DomainError('invalid', 'Enter a reason before moving the rework back.')
  let lots = quality.lots
  let created: InspectionLot | undefined, voided: InspectionLot | undefined
  const { returnLotId: _previousLot, receivedDate: _previousDay, ...rest } = batch
  let next: ReworkBatch = { ...rest, status, statusAt: at }
  if (batch.status === 'Received' && batch.returnLotId) {
    const lot = lots.find((item) => item.id === batch.returnLotId)
    if (lot && !lot.voidedAt) {
      if (lot.verdict) throw new DomainError('conflict', 'Quality already inspected the returned pieces, so the receipt cannot be undone.')
      voided = { ...lot, voidedAt: at, voidedBy: actor.name, ...(reason ? { voidReason: reason } : {}) }
      lots = lots.map((item) => item.id === lot.id ? voided! : item)
    }
  }
  if (status === 'Received') {
    created = {
      id: randomUUID(), round: nextRound({ ...quality, lots }), source: 'Rework return', qty: batch.qty,
      ...(batch.vendorCode ? { vendorCode: batch.vendorCode } : {}), ...(batch.poNumber ? { poNumber: batch.poNumber, orderRef: batch.poNumber } : {}),
      reworkId: batch.id, deliveredAt: at, deliveredBy: actor.name,
    }
    lots = [...lots, created]
    next = { ...next, returnLotId: created.id, receivedDate: istDay(new Date(at)) }
  }
  const updated = withQuality(part, { ...quality, revision: quality.revision + 1, lots, reworks: quality.reworks.map((item) => item.id === batch.id ? next : item) })
  return { part: settleIssues(updated, at, options.started), changes: [{ field: `Rework · ${pcs(batch.qty)}`, before: batch.status, after: status }], ...(created ? { created } : {}), ...(voided ? { voided } : {}) }
}

/**
 * PPC records when reworked pieces are due back: the expected day, and a revised day once the vendor
 * warns of a delay (the expected day stays as agreed). Rework confirmed before return dates may get its
 * first expected day without a reason; changing a recorded day needs one. Final once the pieces are back.
 * With `dueFrom` (the request's time) a day that is set or changed may not be in the past.
 */
export function setReworkDates(part: PartRecord, reworkId: string, input: { qualityRevision: number; expectedDate?: string; revisedDate?: string; reason?: string }, options: { dueFrom?: Date } = {}): { part: PartRecord; changes: ChangeRow[] } {
  const quality = qualityOf(part)
  const batch = reworkOf(quality, reworkId)
  checkRevision(part, input.qualityRevision)
  if (batch.status === 'Received') throw new DomainError('conflict', 'The reworked pieces are back, so their dates are final.')
  const expectedDate = input.expectedDate === undefined ? batch.expectedDate ?? '' : input.expectedDate.trim()
  const revisedDate = input.revisedDate === undefined ? batch.revisedDate ?? '' : input.revisedDate.trim()
  if (!expectedDate) throw new DomainError('invalid', 'Enter the day the reworked pieces are expected back.')
  if (!isDay(expectedDate)) throw new DomainError('invalid', 'Expected return date is invalid.')
  if (revisedDate && !isDay(revisedDate)) throw new DomainError('invalid', 'Revised date is invalid.')
  // A revised day equal to the expected one is no revision.
  const revised = revisedDate && revisedDate !== expectedDate ? revisedDate : undefined
  const label = `Rework · ${pcs(batch.qty)}`
  const changes: ChangeRow[] = []
  if (expectedDate !== batch.expectedDate) changes.push({ field: `${label} · Expected return`, before: batch.expectedDate ?? '', after: expectedDate })
  if (revised !== batch.revisedDate) changes.push({ field: `${label} · Revised date`, before: batch.revisedDate ?? '', after: revised ?? '' })
  if (!changes.length) return { part, changes }
  if (options.dueFrom && expectedDate !== batch.expectedDate) dueCheck(expectedDate, 'Expected return date', options.dueFrom)
  if (options.dueFrom && revised && revised !== batch.revisedDate) dueCheck(revised, 'Revised date', options.dueFrom)
  if (changes.some((change) => change.before) && !input.reason?.trim()) throw new DomainError('invalid', 'Enter a reason before changing a recorded return date.')
  const { revisedDate: _previous, ...rest } = batch
  const next: ReworkBatch = { ...rest, expectedDate, ...(revised ? { revisedDate: revised } : {}) }
  return { part: withQuality(part, { ...quality, revision: quality.revision + 1, reworks: quality.reworks.map((item) => item.id === batch.id ? next : item) }), changes }
}

/**
 * PPC starts the waiting re-order: the backlog plus any pieces the quantity is now short.
 * `mailPending`: a combined email for the part may already be with the vendor, so an order that looks
 * unsent waits for the mailbox review.
 */
export function startReorder(part: PartRecord, input: { qualityRevision: number; revision: number }, actor: Actor, at: string, options: { mailPending?: boolean } = {}): { part: PartRecord; changes: ChangeRow[]; outcome: ReorderOutcome; archived?: ArchivedOrder } {
  const quality = qualityOf(part)
  checkRevision(part, input.qualityRevision)
  if (input.revision !== (part.revision ?? 0)) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh the list.`)
  const flow = vendorFlowOf(part)
  if (!flow) throw new DomainError('conflict', 'Only vendor parts can be re-ordered.')
  const backlog = quality.reorderBacklog?.qty ?? 0
  // Without quality records nothing reached Quality yet (a legacy delivery gets its lot when the board
  // loads), so the ledger's shortfall there is not missing pieces.
  const short = part.quality ? Math.max(0, pieceLedger(part).shortfall) : 0
  if (backlog + short <= 0) throw new DomainError('conflict', 'Nothing is waiting to be re-ordered.')
  // Sourcing in progress for the whole part (an RFQ out, nothing ordered yet) already covers it.
  if (!flow.orderSentAt && !nothingSent(flow) && !portionsOf(part).length && !flow.reorder) throw new DomainError('conflict', 'Place or finish the current order before starting the re-order.')
  if (flow.deliveryStatus !== 'Received' && options.mailPending) throw new DomainError('conflict', 'An email for the current order may already have reached the vendor. Check the sending mailbox and record that delivery before starting the re-order.')
  const result = applyReorder(part, short, [], actor, at, backlog > 0 ? 'Quality reject' : 'Shortfall')
  // Only an original order that was never placed lands here; it already covers the part.
  if (result.outcome === 'backlog') throw new DomainError('conflict', 'Place or finish the current order before starting the re-order.')
  const after = qualityOf(result.part)
  return { part: withQuality(result.part, { ...after, revision: quality.revision + 1 }), changes: result.changes, outcome: result.outcome, ...(result.archived ? { archived: result.archived } : {}) }
}

/**
 * Keys of the machine's "Quality returns" notices (one per IST day) to close once PPC has nothing
 * left to confirm there: the days Quality returned pieces, and today.
 */
export function settledReturnKeys(state: WorkflowState, machineCode: string, now: Date): string[] {
  const parts = state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG')
  if (parts.some((part) => toConfirm(part) > 0)) return []
  const days = new Set([istDay(now)])
  for (const part of parts) for (const lot of liveLots(part)) {
    const day = lot.verdict && lot.verdict.counts.rework + lot.verdict.counts.reject > 0 ? dayOf(lot.verdict.at) : undefined
    if (day) days.add(day)
  }
  return [...days].sort().map((day) => handoffs.qualityReturn({ code: machineCode, name: '' }, [], day).dedupeKey!)
}

// ---- Assembly ----

export const assemblyCodeOf = (partNo: string) => partNo.split('-')[1] ?? ''
/** One machine's build: the order, the assembly and the machine's model-level serial number. */
export const buildKey = (machineCode: string, assemblyCode: string, serial: number) => `${machineCode}:${assemblyCode}:${serial}`
export const openIssues = (part: PartRecord) => (part.quality?.issues ?? []).filter((issue) => !issue.resolvedAt)
/** The machines an order builds, as model-level serial numbers. */
export const serialsOf = (state: WorkflowState, machineCode: string) => state.machines.find((order) => order.code === machineCode)?.serials ?? [1]
/** 1-BPM5069: the machine's name from its model's serial prefix and code. */
export function serialName(state: WorkflowState, machineCode: string, serial: number) {
  const order = state.machines.find((item) => item.code === machineCode)
  const prefix = order?.modelCode ? modelOf(state, order.modelCode)?.serialPrefix : undefined
  return prefix ? serialLabel(prefix, order!.modelCode!, serial) : `Machine ${serial}`
}
export const buildsOf = (state: WorkflowState, machineCode: string, assemblyCode: string) =>
  Object.values(state.assemblyBuilds ?? {}).filter((build) => build.machineCode === machineCode && build.assemblyCode === assemblyCode)
/** Machines of the order that started (or completed) building the assembly. */
export function startedSerials(state: WorkflowState, machineCode: string, assemblyCode: string) {
  const serials = new Set(serialsOf(state, machineCode))
  return buildsOf(state, machineCode, assemblyCode).filter((build) => serials.has(build.serial)).length
}
/** Pieces of open issues raised from that machine's build. */
const owedTo = (part: PartRecord, serial: number) => sum(openIssues(part).filter((issue) => issue.serial === serial).map((issue) => issue.pieces))

export interface AssemblyIssueOptions {
  /** Raised from this machine's build; its pieces stay owed to that machine. */
  serial?: number
  serialStatus?: 'Not started' | 'In build' | 'Completed'
  /** Every machine of the order completed this assembly. */
  allCompleted?: boolean
}

/**
 * Assembly sends approved pieces back: they leave OK and return to Quality as a new lot. Raised from a
 * machine in build, the issue is that machine's (up to the pieces it holds); raised on the kit pool it
 * takes pieces no build holds yet.
 */
export function raiseIssue(part: PartRecord, input: { qualityRevision: number; pieces: number; remark: string }, actor: Actor, at: string, options: AssemblyIssueOptions = {}): { part: PartRecord; changes: ChangeRow[]; issue: AssemblyIssue; lot: InspectionLot } {
  const quality = qualityOf(part)
  checkRevision(part, input.qualityRevision)
  const { serial } = options
  if (serial !== undefined && options.serialStatus === 'Completed') throw new DomainError('conflict', 'This machine has completed the assembly, so issues can no longer be raised on it.')
  if (serial !== undefined && options.serialStatus !== 'In build') throw new DomainError('conflict', 'Raise an issue on a machine only while it is building the assembly.')
  if (serial === undefined && options.allCompleted) throw new DomainError('conflict', 'This assembly is completed, so issues can no longer be raised.')
  const { ok } = pieceLedger(part)
  if (ok < 1) throw new DomainError('conflict', `${part.partNo} has no approved pieces.`)
  const max = serial === undefined ? ok : Math.min(ok, part.quantity - owedTo(part, serial))
  if (max < 1) throw new DomainError('conflict', `Every piece of ${part.partNo} this machine holds is already back with Quality.`)
  if (!Number.isInteger(input.pieces) || input.pieces < 1 || input.pieces > max) throw new DomainError('invalid', `Choose between 1 and ${max} approved pieces.`)
  const remark = input.remark.trim()
  if (!remark || remark.length > 1000) throw new DomainError('invalid', 'Enter a remark of 1 to 1000 characters.')
  const source = liveLots(part).filter((lot) => (lot.verdict?.counts.ok ?? 0) > 0).sort((a, b) => a.round - b.round).pop()
  const lotId = randomUUID()
  const issue: AssemblyIssue = { id: randomUUID(), pieces: input.pieces, remark, raisedAt: at, raisedBy: actor.name, lotId, ...(serial !== undefined ? { serial } : {}) }
  const lot: InspectionLot = {
    id: lotId, round: nextRound(quality), source: 'Assembly issue', qty: input.pieces,
    ...(source?.vendorCode ? { vendorCode: source.vendorCode } : {}), ...(source?.poNumber ? { poNumber: source.poNumber } : {}), ...(source?.orderRef ? { orderRef: source.orderRef } : {}),
    issueId: issue.id, deliveredAt: at, deliveredBy: actor.name,
  }
  return {
    part: withQuality(part, { ...quality, revision: quality.revision + 1, lots: [...quality.lots, lot], issues: [...quality.issues, issue] }),
    changes: [{ field: `Assembly issue · ${lotLabel(lot)}`, before: `OK ${ok}`, after: `${pcs(input.pieces)} back to Quality · ${remark}` }],
    issue, lot,
  }
}

/** One machine's cell of an assembly: its build status, red flag and whether it can complete now. */
export interface SerialCell {
  serial: number; status: AssemblyStatus
  /** In build with an open issue of its own, or with no complete kit left for it. */
  issue: boolean
  canComplete: boolean
  /** Concurrency token for Start build / Complete; 0 before the build starts. */
  revision: number
  build?: AssemblyBuild
}
export interface AssemblySummary {
  machineCode: string; assemblyCode: string; assemblyName: string
  /** The row: Completed once every machine completed it, else In build, Ready to build (a kit is free) or Collecting parts. */
  status: AssemblyStatus
  /** Red flag: an open issue, or machines building without enough kits. */
  issue: boolean
  parts: number; partsOk: number; pieces: number; piecesOk: number
  /** Machines of the order, complete kits in OK pieces, kits no build holds, builds started and completed. */
  units: number; kits: number; free: number; started: number; completed: number
  /** Builds started beyond the complete kits. */
  short: number
  serials: SerialCell[]
}

/** Every MFG part of the order with that assembly code, with or without a drawing; STD parts are ignored. */
export const assemblyPartsOf = (state: WorkflowState, machineCode: string, assemblyCode: string) =>
  state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && assemblyCodeOf(part.partNo) === assemblyCode)

/**
 * The machines of an order build an assembly in parallel from one pool of OK pieces, never tied to a
 * machine before its build starts. A kit is one machine's worth of every MFG part; pieces an open issue
 * owes to a building machine still count towards that machine's kit. Any machine not started may start
 * while a kit is free; a machine completes while a kit is left for it and none of its pieces are back with Quality.
 */
export function assemblySummary(state: WorkflowState, machineCode: string, assemblyCode: string): AssemblySummary {
  const parts = assemblyPartsOf(state, machineCode, assemblyCode)
  const ledgers = parts.map((part) => pieceLedger(part))
  const serials = serialsOf(state, machineCode)
  const builds = new Map(buildsOf(state, machineCode, assemblyCode).map((build) => [build.serial, build]))
  const owed = parts.map((part) => sum(openIssues(part).filter((issue) => issue.serial !== undefined).map((issue) => issue.pieces)))
  const kits = parts.length ? Math.min(...parts.map((part, index) => Math.floor((Math.max(0, ledgers[index].ok) + owed[index]) / Math.max(1, part.quantity)))) : 0
  const holding = new Set(parts.flatMap((part) => openIssues(part).filter((issue) => issue.serial !== undefined).map((issue) => issue.serial!)))
  const status = (serial: number) => builds.get(serial)?.status
  const started = serials.filter((serial) => builds.has(serial)).length
  const completed = serials.filter((serial) => status(serial) === 'Completed').length
  const held = serials.filter((serial) => status(serial) === 'In build' && holding.has(serial)).length
  const free = Math.max(0, Math.min(kits, serials.length) - started)
  const short = Math.max(0, started - kits)
  const available = kits - completed - held
  const cells: SerialCell[] = serials.map((serial) => {
    const build = builds.get(serial)
    const building = build?.status === 'In build'
    const own = holding.has(serial)
    return {
      serial, status: build?.status ?? (free > 0 ? 'Ready to build' : 'Collecting parts'),
      issue: building && (own || available < 1), canComplete: building && !own && available >= 1, revision: build?.revision ?? 0,
      ...(build ? { build } : {}),
    }
  })
  const row: AssemblyStatus = serials.length && completed === serials.length ? 'Completed' : cells.some((cell) => cell.status === 'In build') ? 'In build' : free > 0 ? 'Ready to build' : 'Collecting parts'
  const openIssue = parts.some((part) => openIssues(part).length > 0)
  return {
    machineCode, assemblyCode, assemblyName: parts[0]?.assemblyName ?? '', status: row,
    issue: row !== 'Completed' && (openIssue || cells.some((cell) => cell.issue)),
    parts: parts.length, partsOk: ledgers.filter((ledger) => ledger.ok >= ledger.required).length,
    pieces: sum(ledgers.map((ledger) => ledger.required)), piecesOk: sum(ledgers.map((ledger) => Math.min(Math.max(ledger.ok, 0), ledger.required))),
    units: serials.length, kits, free, started, completed, short, serials: cells,
  }
}

/**
 * Builds are stored by assembly code, so an MFG part keeps its assembly number once any machine of the
 * order started that assembly: renumbered, it would leave its builds behind or join builds it was never in.
 */
export function checkAssemblyMove(state: WorkflowState, before: PartRecord, after: PartRecord) {
  if (before.kind !== 'MFG') return
  const from = assemblyCodeOf(before.partNo), to = assemblyCodeOf(after.partNo)
  if (from === to) return
  for (const code of [from, to]) {
    const builds = buildsOf(state, before.machineCode, code)
    if (!builds.length) continue
    const stage = builds.some((build) => build.status === 'In build') ? 'is in build' : 'is completed'
    throw new DomainError('conflict', code === from
      ? `Assembly ${code} ${stage}, so ${before.partNo} cannot move to another assembly.`
      : `Assembly ${code} ${stage}, so ${before.partNo} cannot move into it.`)
  }
}

/** Codes of the order's assemblies that have MFG parts, in order. */
export const assemblyCodesOf = (state: WorkflowState, machineCode: string) =>
  [...new Set(state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG').map((part) => assemblyCodeOf(part.partNo)))].sort()

/** Start build: any machine not started, while a kit is free. Complete: that machine is building, holds no issue, and a kit is left for it. */
export function changeBuild(state: WorkflowState, machineCode: string, assemblyCode: string, serial: number, input: { action: 'start' | 'complete'; revision: number }, actor: Actor, at: string): { assemblyBuilds: Record<string, AssemblyBuild>; build: AssemblyBuild; changes: ChangeRow[] } {
  const summary = assemblySummary(state, machineCode, assemblyCode)
  if (!summary.parts) throw new DomainError('not_found', 'Assembly not found.')
  const cell = summary.serials.find((item) => item.serial === serial)
  if (!cell) throw new DomainError('not_found', 'This machine is not part of the order.')
  if (input.revision !== cell.revision) throw new DomainError('conflict', `Assembly ${assemblyCode} changed after you opened it. Refresh the board.`)
  let build: AssemblyBuild
  if (input.action === 'start') {
    if (cell.build || summary.free < 1) throw new DomainError('conflict', 'Only an assembly with every part approved can start building.')
    build = { machineCode, assemblyCode, serial, status: 'In build', startedAt: at, startedBy: actor.name, revision: cell.revision + 1 }
  } else {
    if (cell.build?.status !== 'In build') throw new DomainError('conflict', 'Only an assembly in build can be completed.')
    if (!cell.canComplete) throw new DomainError('conflict', 'Resolve the open part issues before completing the assembly.')
    build = { ...cell.build, status: 'Completed', completedAt: at, completedBy: actor.name, revision: cell.revision + 1 }
  }
  return {
    assemblyBuilds: { ...state.assemblyBuilds, [buildKey(machineCode, assemblyCode, serial)]: build }, build,
    changes: [{ field: `Build · ${serialName(state, machineCode, serial)} · ${assemblyLabel(machineCode, assemblyCode)} ${summary.assemblyName}`, before: cell.status, after: build.status }],
  }
}

/** Each machine of the order: Assembled once every assembly with MFG parts is completed on it. */
export function serialProgress(state: WorkflowState, machineCode: string) {
  const codes = assemblyCodesOf(state, machineCode)
  return serialsOf(state, machineCode).map((serial) => {
    const builds = codes.map((code) => state.assemblyBuilds?.[buildKey(machineCode, code, serial)])
    const assembled = builds.filter((build) => build?.status === 'Completed').length
    const status = codes.length && assembled === codes.length ? 'Assembled' as const : builds.some(Boolean) ? 'In build' as const : 'Not started' as const
    return { serial, name: serialName(state, machineCode, serial), status, assembled, assemblies: codes.length }
  })
}

// ---- notices ----

/** Hand-offs after a verdict: returns for PPC, approved pieces and newly ready assemblies for Assembly. */
export function verdictNotices(before: WorkflowState, after: WorkflowState, partId: string, outcome: Pick<VerdictOutcome, 'okDelta' | 'returned'>, now: Date): Notice[] {
  const part = after.parts.find((item) => item.id === partId)
  const machine = part && after.machines.find((item) => item.code === part.machineCode)
  if (!part || !machine || machine.status !== 'Active') return []
  const day = istDay(now)
  const machineParts = after.parts.filter((item) => item.machineCode === machine.code && item.kind === 'MFG')
  const notices: Notice[] = []
  if (outcome.returned > 0) {
    const waiting = machineParts.filter((item) => { const ledger = pieceLedger(item); return ledger.reworkToConfirm + ledger.rejectToConfirm > 0 })
    notices.push(handoffs.qualityReturn(machine, waiting.map((item) => item.partNo), day))
  }
  if (outcome.okDelta > 0) {
    const approved = machineParts.filter((item) => liveLots(item).some((lot) => (lot.verdict?.counts.ok ?? 0) > 0 && dayOf(lot.verdict!.at) === day))
    notices.push(handoffs.partsApproved(machine, approved.map((item) => item.partNo), day))
  }
  const code = assemblyCodeOf(part.partNo)
  const earlier = assemblySummary(before, machine.code, code), current = assemblySummary(after, machine.code, code)
  // Only a kit no build holds is news; a machine whose issue just cleared is already building.
  if (earlier.free === 0 && current.free > 0) notices.push(handoffs.assemblyReady(machine, { code, name: current.assemblyName }, current.free, current.units, day))
  return notices
}
