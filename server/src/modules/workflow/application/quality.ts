import { randomUUID } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { defaultVendor, type AttachmentRecord, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'

/**
 * Quality inspection and assembly readiness. Every function here is pure: it takes records and
 * returns new ones, plus readable change rows for the audit trail. Callers persist the result
 * inside the workflow lock and write the audit event and notices.
 */

export const DEFECTS = ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'] as const
export type DefectCategory = (typeof DEFECTS)[number]
export const LOT_SOURCES = ['Delivery', 'Replacement', 'Rework return', 'Assembly issue'] as const
export type LotSource = (typeof LOT_SOURCES)[number]
export const RETURN_STATUSES = ['At vendor', 'In transit', 'Delayed', 'Delivered'] as const
export type ReturnStatus = (typeof RETURN_STATUSES)[number]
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
  reworkId?: string; issueId?: string
  deliveredAt: string; deliveredBy: string
  verdict?: Verdict
  /** PPC confirmed the follow-up; set automatically when nothing was returned. */
  finalizedAt?: string; finalizedBy?: string
  /** PPC withdrew the delivery before inspection. Voided lots count nowhere. */
  voidedAt?: string; voidedBy?: string; voidReason?: string
}
export interface ReworkBatch {
  id: string; lotId: string; qty: number; vendorCode?: string; poNumber?: string
  status: ReturnStatus; statusAt: string; returnLotId?: string; confirmedAt: string; confirmedBy: string
}
export interface AssemblyIssue { id: string; pieces: number; remark: string; raisedAt: string; raisedBy: string; lotId: string; resolvedAt?: string }
export interface PartQuality {
  /** Concurrency token for quality actions; part.revision stays the PPC sheet's token. */
  revision: number
  lots: InspectionLot[]; reworks: ReworkBatch[]; issues: AssemblyIssue[]
  /** Rejected pieces waiting for the current replacement order to finish. */
  reorderBacklog?: { qty: number; lotIds: string[] }
}
export interface PieceLedger {
  required: number; ok: number; awaiting: number; reworkToConfirm: number; rejectToConfirm: number
  atVendor: number; reordered: number; originalPending: number; shortfall: number
}
/** An order replaced by a re-order; kept on the part for history and the vendor profile. */
export interface ArchivedOrder { flow: VendorFlow; archivedAt: string; archivedBy: string; reason: 'Quality reject' | 'Shortfall' }
export interface AssemblyBuild {
  machineCode: string; assemblyCode: string; status: 'In build' | 'Completed'
  startedAt: string; startedBy: string; completedAt?: string; completedBy?: string; revision: number
}
export type QualityPartStatus = 'Locked' | 'To inspect' | 'Awaiting PPC' | 'In rework' | 'Re-ordered' | 'Approved' | 'Partial'
export interface QualityLock { kind: 'not-ordered' | 'awaiting-delivery' | 'in-house'; label: string }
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
export const liveLots = (part: PartRecord) => qualityOf(part).lots.filter((lot) => !lot.voidedAt)
export const hasLiveLots = (part: PartRecord) => liveLots(part).length > 0
export const orderRefOf = (flow: VendorFlow) => flow.poNumber ?? flow.orderSentAt
/** Pieces the current order asks the vendor for: a re-order covers only the replaced pieces. */
export const orderQuantity = (part: PartRecord) => vendorFlowOf(part)?.orderQty ?? part.quantity
/** Nothing went to a vendor yet on this order: no RFQ and no purchase order. */
const nothingSent = (flow: VendorFlow) => !flow.orderSentAt && !flow.rfqSentAt && !Object.keys(flow.rfqSentTo ?? {}).length
const nextRound = (quality: PartQuality) => Math.max(0, ...quality.lots.filter((lot) => !lot.voidedAt).map((lot) => lot.round)) + 1
export const lotLabel = (lot: Pick<InspectionLot, 'round' | 'source'>) => `Lot ${lot.round} (${lot.source})`
export const countsText = (counts: VerdictCounts) => `OK ${counts.ok} · Rework ${counts.rework} · Reject ${counts.reject}`
const findingText = (finding?: Finding) => finding ? `${finding.defects.join(', ')} · ${finding.remark}${finding.photos.length ? ` · ${finding.photos.length} photo${finding.photos.length === 1 ? '' : 's'}` : ''}` : ''

function lotOf(quality: PartQuality, lotId: string) {
  const lot = quality.lots.find((item) => item.id === lotId)
  if (!lot) throw new DomainError('not_found', 'Inspection lot not found.')
  if (lot.voidedAt) throw new DomainError('conflict', 'PPC withdrew this delivery. Refresh the board.')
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
 * is left over (positive when the Designer raised the quantity, negative when it was lowered).
 */
export function pieceLedger(part: PartRecord): PieceLedger {
  const quality = qualityOf(part)
  const live = quality.lots.filter((lot) => !lot.voidedAt)
  const required = part.quantity
  const ok = sum(live.map((lot) => lot.verdict?.counts.ok ?? 0)) - sum(quality.issues.map((issue) => issue.pieces))
  const awaiting = sum(live.filter((lot) => !lot.verdict).map((lot) => lot.qty))
  const open = live.filter((lot) => lot.verdict && !lot.finalizedAt)
  const reworkToConfirm = sum(open.map((lot) => lot.verdict!.counts.rework))
  const rejectToConfirm = sum(open.map((lot) => lot.verdict!.counts.reject))
  const atVendor = sum(quality.reworks.filter((batch) => batch.status !== 'Delivered').map((batch) => batch.qty))
  const flow = vendorFlowOf(part)
  const replacing = flow?.reorder && flow.deliveryStatus !== 'Delivered' ? flow.orderQty ?? 0 : 0
  const reordered = (quality.reorderBacklog?.qty ?? 0) + replacing
  const originalPending = flow
    ? (!flow.reorder && flow.deliveryStatus !== 'Delivered' ? required : 0)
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

/** Why a part without delivered pieces is locked; only meaningful when the status is 'Locked'. */
export function qualityLock(part: PartRecord): QualityLock {
  if (part.ppc.route === 'In-house') return { kind: 'in-house', label: 'In-house · awaiting machining' }
  const flow = vendorFlowOf(part)
  if (flow && ['Ordered', 'In transit', 'Delayed', 'Delivered'].includes(flow.deliveryStatus)) return { kind: 'awaiting-delivery', label: 'Awaiting delivery' }
  return { kind: 'not-ordered', label: 'Not ordered yet' }
}

/** Stamps open assembly issues resolved once every required piece is OK again. */
export function settleIssues(part: PartRecord, at: string): PartRecord {
  const quality = part.quality
  if (!quality?.issues.some((issue) => !issue.resolvedAt)) return part
  if (pieceLedger(part).ok < part.quantity) return part
  return withQuality(part, { ...quality, issues: quality.issues.map((issue) => issue.resolvedAt ? issue : { ...issue, resolvedAt: at }) })
}

// ---- deliveries from the PPC sheet ----

/**
 * A PPC sheet save that moves the vendor order to Delivered hands its pieces to Quality as a lot.
 * Moving it away from Delivered withdraws that lot, unless Quality already inspected it.
 */
export function applyDelivery(before: PartRecord, after: PartRecord, actor: Actor, at: string, reason = ''): { part: PartRecord; created?: InspectionLot; voided?: InspectionLot } {
  const was = vendorFlowOf(before), next = vendorFlowOf(after)
  if (!was || !next) return { part: after }
  const wasDelivered = was.deliveryStatus === 'Delivered', isDelivered = next.deliveryStatus === 'Delivered'
  if (wasDelivered === isDelivered) return { part: after }
  const quality = qualityOf(after)
  if (isDelivered) {
    const orderRef = orderRefOf(next)
    const lot: InspectionLot = {
      id: randomUUID(), round: nextRound(quality), source: next.reorder ? 'Replacement' : 'Delivery', qty: next.orderQty ?? after.quantity,
      ...(next.winningVendorCode ? { vendorCode: next.winningVendorCode } : {}), ...(next.poNumber ? { poNumber: next.poNumber } : {}), ...(orderRef ? { orderRef } : {}),
      deliveredAt: at, deliveredBy: actor.name,
    }
    return { part: withQuality(after, { ...quality, revision: quality.revision + 1, lots: [...quality.lots, lot] }), created: lot }
  }
  const orderRef = orderRefOf(was)
  const lot = [...quality.lots].reverse().find((item) => !item.voidedAt && (item.source === 'Delivery' || item.source === 'Replacement') && item.orderRef === orderRef)
  if (!lot) return { part: after }
  if (lot.verdict) throw new DomainError('conflict', `Quality already inspected these pieces of ${after.partNo}, so the delivery cannot be undone.`)
  const voided: InspectionLot = { ...lot, voidedAt: at, voidedBy: actor.name, ...(reason ? { voidReason: reason } : {}) }
  return { part: withQuality(after, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, voided) }), voided }
}

/** Parts marked Delivered before inspection tracking existed get their lot once, so Quality can inspect them. */
export function needsDeliveryBackfill(part: PartRecord) {
  return !part.quality && part.kind === 'MFG' && !!part.drawing && vendorFlowOf(part)?.deliveryStatus === 'Delivered'
}
export function backfillDelivery(part: PartRecord, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[] } {
  if (!needsDeliveryBackfill(part)) return { part, changes: [] }
  const flow = vendorFlowOf(part)!
  const { part: next, created } = applyDelivery({ ...part, ppc: { ...part.ppc, vendor: { ...flow, deliveryStatus: 'In transit' } } }, part, actor, at)
  return { part: next, changes: created ? [{ field: `Inspection · ${lotLabel(created)}`, before: '', after: `${pcs(created.qty)} delivered before inspection tracking` }] : [] }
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
export function recordVerdict(part: PartRecord, lotId: string, input: VerdictInput, photos: NewPhotos, actor: Actor, at: string, options: { shown?: (remark: string) => string } = {}): VerdictOutcome {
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
  const updated = settleIssues(withQuality(part, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, next) }), at)
  return { part: updated, changes, changed: true, okDelta: counts.ok - (previous?.counts.ok ?? 0), returned, lot: next }
}

// ---- PPC follow-up ----

export type ReorderOutcome = 'archived' | 'merged' | 'backlog'

/**
 * Orders `qty` rejected pieces again. A delivered order is archived and a fresh order cycle starts
 * for the pieces (plus any backlog); an unsent replacement grows; otherwise the pieces wait in the
 * backlog. The first two reset the vendor flow, so they bump part.revision (the PPC sheet token).
 * quality.revision is left to the calling action.
 */
export function applyReorder(part: PartRecord, qty: number, lotIds: string[], actor: Actor, at: string, reason: ArchivedOrder['reason'] = 'Quality reject'): { part: PartRecord; outcome: ReorderOutcome; changes: ChangeRow[] } {
  const quality = qualityOf(part)
  const backlog = quality.reorderBacklog ?? { qty: 0, lotIds: [] }
  const total = qty + backlog.qty
  const sources = [...new Set([...backlog.lotIds, ...lotIds])]
  const flow = vendorFlowOf(part)
  const { reorderBacklog: _cleared, ...withoutBacklog } = quality
  if (flow && flow.deliveryStatus === 'Delivered') {
    const archived: ArchivedOrder = { flow, archivedAt: at, archivedBy: actor.name, reason }
    const fresh: VendorFlow = { ...defaultVendor(), orderQty: total, reorder: { lotIds: sources, startedAt: at, startedBy: actor.name } }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: fresh, vendorHistory: [...vendorHistoryOf(part), archived] }, quality: withoutBacklog },
      outcome: 'archived',
      changes: [{ field: 'Re-order', before: `${flow.poNumber ?? 'Order'} · Delivered`, after: `New order cycle · ${pcs(total)}` }],
    }
  }
  if (flow?.reorder && nothingSent(flow)) {
    const grown: VendorFlow = { ...flow, orderQty: (flow.orderQty ?? 0) + total, reorder: { ...flow.reorder, lotIds: [...new Set([...flow.reorder.lotIds, ...sources])] } }
    return {
      part: { ...part, revision: (part.revision ?? 0) + 1, ppc: { ...part.ppc, vendor: grown }, quality: withoutBacklog },
      outcome: 'merged',
      changes: [{ field: 'Re-order', before: pcs(flow.orderQty ?? 0), after: pcs(grown.orderQty!) }],
    }
  }
  return {
    part: withQuality(part, { ...quality, reorderBacklog: { qty: total, lotIds: sources } }),
    outcome: 'backlog',
    changes: [{ field: 'Re-order backlog', before: backlog.qty ? pcs(backlog.qty) : '', after: pcs(total) }],
  }
}

/** PPC confirms Quality's returns on a lot: rework goes back to the same vendor and PO, rejects are re-ordered. */
export function confirmReturn(part: PartRecord, lotId: string, input: { qualityRevision: number }, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[]; rework?: ReworkBatch; reorder?: ReorderOutcome } {
  const quality = qualityOf(part)
  const lot = lotOf(quality, lotId)
  checkRevision(part, input.qualityRevision)
  if (!lot.verdict) throw new DomainError('conflict', 'Quality has not inspected this lot yet.')
  if (lot.finalizedAt) throw new DomainError('conflict', 'This inspection was already confirmed.')
  const { rework, reject } = lot.verdict.counts
  const finalized: InspectionLot = { ...lot, finalizedAt: at, finalizedBy: actor.name }
  const batch: ReworkBatch | undefined = rework > 0 ? {
    id: randomUUID(), lotId: lot.id, qty: rework, ...(lot.vendorCode ? { vendorCode: lot.vendorCode } : {}), ...(lot.poNumber ? { poNumber: lot.poNumber } : {}),
    status: 'At vendor', statusAt: at, confirmedAt: at, confirmedBy: actor.name,
  } : undefined
  let next = withQuality(part, { ...quality, revision: quality.revision + 1, lots: replaceLot(quality, finalized), reworks: batch ? [...quality.reworks, batch] : quality.reworks })
  const changes: ChangeRow[] = [{ field: `Quality return · ${lotLabel(lot)}`, before: countsText(lot.verdict.counts), after: [rework && `Rework ${pcs(rework)} at vendor`, reject && `Reject ${pcs(reject)} re-ordered`].filter(Boolean).join(' · ') || 'Confirmed' }]
  let reorder: ReorderOutcome | undefined
  if (reject > 0) {
    const result = applyReorder(next, reject, [lot.id], actor, at, 'Quality reject')
    next = result.part; reorder = result.outcome; changes.push(...result.changes)
  }
  return { part: settleIssues(next, at), changes, ...(batch ? { rework: batch } : {}), ...(reorder ? { reorder } : {}) }
}

const FORWARD: Record<ReturnStatus, ReturnStatus[]> = {
  'At vendor': ['In transit', 'Delayed', 'Delivered'],
  'In transit': ['Delayed', 'Delivered'],
  Delayed: ['In transit', 'Delivered'],
  Delivered: [],
}

/** PPC tracks reworked pieces at the vendor; Delivered hands them back to Quality as a new lot. */
export function setReworkStatus(part: PartRecord, reworkId: string, input: { qualityRevision: number; status: string; reason?: string }, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[]; created?: InspectionLot; voided?: InspectionLot } {
  const quality = qualityOf(part)
  const batch = quality.reworks.find((item) => item.id === reworkId)
  if (!batch) throw new DomainError('not_found', 'Rework not found.')
  checkRevision(part, input.qualityRevision)
  const status = input.status as ReturnStatus
  if (!RETURN_STATUSES.includes(status)) throw new DomainError('invalid', 'Choose At vendor, In transit, Delayed or Delivered.')
  if (status === batch.status) throw new DomainError('invalid', `The rework is already ${status}.`)
  const reason = input.reason?.trim() ?? ''
  if (!FORWARD[batch.status].includes(status) && !reason) throw new DomainError('invalid', 'Enter a reason before moving the rework back.')
  let lots = quality.lots
  let created: InspectionLot | undefined, voided: InspectionLot | undefined
  const { returnLotId: _previousLot, ...rest } = batch
  let next: ReworkBatch = { ...rest, status, statusAt: at }
  if (batch.status === 'Delivered' && batch.returnLotId) {
    const lot = lots.find((item) => item.id === batch.returnLotId)
    if (lot && !lot.voidedAt) {
      if (lot.verdict) throw new DomainError('conflict', 'Quality already inspected the returned pieces, so the delivery cannot be undone.')
      voided = { ...lot, voidedAt: at, voidedBy: actor.name, ...(reason ? { voidReason: reason } : {}) }
      lots = lots.map((item) => item.id === lot.id ? voided! : item)
    }
  }
  if (status === 'Delivered') {
    created = {
      id: randomUUID(), round: nextRound({ ...quality, lots }), source: 'Rework return', qty: batch.qty,
      ...(batch.vendorCode ? { vendorCode: batch.vendorCode } : {}), ...(batch.poNumber ? { poNumber: batch.poNumber, orderRef: batch.poNumber } : {}),
      reworkId: batch.id, deliveredAt: at, deliveredBy: actor.name,
    }
    lots = [...lots, created]
    next = { ...next, returnLotId: created.id }
  }
  const updated = withQuality(part, { ...quality, revision: quality.revision + 1, lots, reworks: quality.reworks.map((item) => item.id === batch.id ? next : item) })
  return { part: settleIssues(updated, at), changes: [{ field: `Rework · ${pcs(batch.qty)}`, before: batch.status, after: status }], ...(created ? { created } : {}), ...(voided ? { voided } : {}) }
}

/** PPC starts the waiting re-order: the backlog plus any pieces the quantity is now short. */
export function startReorder(part: PartRecord, input: { qualityRevision: number; revision: number }, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[]; outcome: ReorderOutcome } {
  const quality = qualityOf(part)
  checkRevision(part, input.qualityRevision)
  if (input.revision !== (part.revision ?? 0)) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh the list.`)
  const flow = vendorFlowOf(part)
  if (!flow) throw new DomainError('conflict', 'Only vendor parts can be re-ordered.')
  const backlog = quality.reorderBacklog?.qty ?? 0
  const short = Math.max(0, pieceLedger(part).shortfall)
  if (backlog + short <= 0) throw new DomainError('conflict', 'Nothing is waiting to be re-ordered.')
  if (flow.deliveryStatus !== 'Delivered' && !nothingSent(flow)) throw new DomainError('conflict', 'Wait until the current order is delivered before starting the re-order.')
  const result = applyReorder(part, short, [], actor, at, backlog > 0 ? 'Quality reject' : 'Shortfall')
  const after = qualityOf(result.part)
  return { part: withQuality(result.part, { ...after, revision: quality.revision + 1 }), changes: result.changes, outcome: result.outcome }
}

// ---- Assembly ----

export const assemblyCodeOf = (partNo: string) => partNo.split('-')[1] ?? ''
export const buildKey = (machineCode: string, assemblyCode: string) => `${machineCode}:${assemblyCode}`
export const openIssues = (part: PartRecord) => (part.quality?.issues ?? []).filter((issue) => !issue.resolvedAt)

/** Assembly sends approved pieces back: they leave OK and return to Quality as a new lot. */
export function raiseIssue(part: PartRecord, input: { qualityRevision: number; pieces: number; remark: string }, actor: Actor, at: string, options: { assemblyCompleted?: boolean } = {}): { part: PartRecord; changes: ChangeRow[]; issue: AssemblyIssue; lot: InspectionLot } {
  const quality = qualityOf(part)
  checkRevision(part, input.qualityRevision)
  if (options.assemblyCompleted) throw new DomainError('conflict', 'This assembly is completed, so issues can no longer be raised.')
  const { ok } = pieceLedger(part)
  if (ok < 1) throw new DomainError('conflict', `${part.partNo} has no approved pieces.`)
  if (!Number.isInteger(input.pieces) || input.pieces < 1 || input.pieces > ok) throw new DomainError('invalid', `Choose between 1 and ${ok} approved pieces.`)
  const remark = input.remark.trim()
  if (!remark || remark.length > 1000) throw new DomainError('invalid', 'Enter a remark of 1 to 1000 characters.')
  const source = quality.lots.filter((lot) => !lot.voidedAt && (lot.verdict?.counts.ok ?? 0) > 0).sort((a, b) => a.round - b.round).pop()
  const lotId = randomUUID()
  const issue: AssemblyIssue = { id: randomUUID(), pieces: input.pieces, remark, raisedAt: at, raisedBy: actor.name, lotId }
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

export interface AssemblySummary {
  machineCode: string; assemblyCode: string; assemblyName: string; status: AssemblyStatus
  /** Every piece of every MFG part is OK and no issue is open. */
  ready: boolean
  /** Red flag: an open issue, or an assembly in build that lost its readiness. */
  issue: boolean
  parts: number; partsOk: number; pieces: number; piecesOk: number
  /** Concurrency token for Start build / Complete. */
  revision: number
}

/** Every MFG part of the machine with that assembly code, with or without a drawing; STD parts are ignored. */
export const assemblyPartsOf = (state: WorkflowState, machineCode: string, assemblyCode: string) =>
  state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG' && assemblyCodeOf(part.partNo) === assemblyCode)

/** Collecting parts and Ready to build are derived, never stored. */
export function assemblySummary(state: WorkflowState, machineCode: string, assemblyCode: string): AssemblySummary {
  const parts = assemblyPartsOf(state, machineCode, assemblyCode)
  const build = state.assemblyBuilds?.[buildKey(machineCode, assemblyCode)]
  const ledgers = parts.map((part) => pieceLedger(part))
  const openIssue = parts.some((part) => openIssues(part).length > 0)
  const partsOk = ledgers.filter((ledger) => ledger.ok >= ledger.required).length
  const ready = parts.length > 0 && partsOk === parts.length && !openIssue
  const status: AssemblyStatus = build?.status === 'Completed' ? 'Completed' : build?.status === 'In build' ? 'In build' : ready ? 'Ready to build' : 'Collecting parts'
  return {
    machineCode, assemblyCode, assemblyName: parts[0]?.assemblyName ?? '', status, ready,
    issue: status === 'Completed' ? false : status === 'In build' ? openIssue || !ready : openIssue,
    parts: parts.length, partsOk,
    pieces: sum(ledgers.map((ledger) => ledger.required)), piecesOk: sum(ledgers.map((ledger) => Math.min(Math.max(ledger.ok, 0), ledger.required))),
    revision: build?.revision ?? 0,
  }
}

export function assemblySummaries(state: WorkflowState, machineCode: string): AssemblySummary[] {
  const codes = [...new Set(state.parts.filter((part) => part.machineCode === machineCode && part.kind === 'MFG').map((part) => assemblyCodeOf(part.partNo)))].sort()
  return codes.map((code) => assemblySummary(state, machineCode, code))
}

/** Start build: only a Ready assembly. Complete: In build, ready, no open issue. */
export function changeBuild(state: WorkflowState, machineCode: string, assemblyCode: string, input: { action: 'start' | 'complete'; revision: number }, actor: Actor, at: string): { assemblyBuilds: Record<string, AssemblyBuild>; build: AssemblyBuild; changes: ChangeRow[] } {
  const summary = assemblySummary(state, machineCode, assemblyCode)
  if (!summary.parts) throw new DomainError('not_found', 'Assembly not found.')
  if (input.revision !== summary.revision) throw new DomainError('conflict', `Assembly ${assemblyCode} changed after you opened it. Refresh the board.`)
  const key = buildKey(machineCode, assemblyCode)
  const stored = state.assemblyBuilds?.[key]
  let build: AssemblyBuild
  if (input.action === 'start') {
    if (summary.status !== 'Ready to build') throw new DomainError('conflict', 'Only an assembly with every part approved can start building.')
    build = { machineCode, assemblyCode, status: 'In build', startedAt: at, startedBy: actor.name, revision: summary.revision + 1 }
  } else {
    if (summary.status !== 'In build' || !stored) throw new DomainError('conflict', 'Only an assembly in build can be completed.')
    if (!summary.ready || summary.issue) throw new DomainError('conflict', 'Resolve the open part issues before completing the assembly.')
    build = { ...stored, status: 'Completed', completedAt: at, completedBy: actor.name, revision: summary.revision + 1 }
  }
  return { assemblyBuilds: { ...state.assemblyBuilds, [key]: build }, build, changes: [{ field: `Assembly ${assemblyCode} · ${summary.assemblyName}`, before: summary.status, after: build.status }] }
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
  if (!earlier.ready && current.ready && current.status !== 'Completed') notices.push(handoffs.assemblyReady(machine, { code, name: current.assemblyName }, day))
  return notices
}
