import { randomUUID } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import { partFileNameIssue } from '../../../shared/domain/file-checks.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import { istDay } from '../../notifications/domain/time.js'
import { applyCancellation } from './cancellation.js'
import { applyDesignChanges } from './design.js'
import { missingCadTypes } from './late-cad-upload.js'
import { openOrdersOf } from './models.js'
import { onBoard } from './order-status.js'
import { stopPartWork } from './part-work.js'
import { assemblyCodeOf, buildsOf, deliveryStage, flowQty, hasLiveLots, liveLots, openSentFlowsOf, orderedQuantity, orderQuantity, orderRefOf, receivedPieces, requiredPieces, sentFlowOf, sentFlowsOf, vendorFlowOf, vendorHistoryOf, type Actor, type ArchivedOrder, type ChangeRow } from './quality.js'
import type { AttachmentRecord, DesignPart, DrawingVersion, MachineRecord, PartRecord, VendorFlow, WorkflowState } from './state.js'

/**
 * Drawing revisions. Once work on a part started its drawing files are locked; the Designer then requests a revision
 * with the new files, and the Director approves or rejects it. Until then the current drawing stays in use. On
 * approval the Director picks, for each order the part already moved on:
 *  - 'record': only the drawing changes; the vendor order, machine work and pieces stay as they are;
 *  - 'reorder': the part goes back to PPC for a new route. Open vendor work is cancelled, machine work removed, and
 *    pieces received or made to the old drawing become obsolete.
 * Orders where nothing was sent or made yet simply take the new drawing. Pure: callers persist the result inside the
 * workflow lock, write the history and send the vendors' emails.
 */

export type RevisionStage = 'RFQ sent' | 'Vendor chosen' | 'PO sent' | 'Partially received' | 'Received' | 'Pieces received' | 'In machining' | 'Machined'
export type RevisionOutcome = 'record' | 'reorder'
export interface DrawingRevision {
  id: string; designId: string; modelCode: string; partNo: string; partName: string
  /** The number the drawing takes once approved. */
  rev: number
  /** The files in use when the revision was requested; approval is refused once the drawing is another one. */
  base: { drawing: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord }
  drawing: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord
  reason: string; requestedAt: string; requestedBy: string; requestedById: string
  status: 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn'
  decidedAt?: string; decidedBy?: string
  /** Why the Director rejected it. */
  decisionReason?: string
  /** What happened on each open order of the model; `auto` orders had nothing sent or made yet. */
  outcomes?: { orderCode: string; stage?: RevisionStage; outcome: RevisionOutcome | 'auto'; emails?: { dispatchId: string; kind: 'CANCEL' | 'WITHDRAW' | 'REVISION'; vendorName: string }[] }[]
}

const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`
export const revOf = (design: Pick<DesignPart, 'revisions'>) => design.revisions?.length ?? 0
export const pendingRevisionOf = (state: WorkflowState, designId: string | undefined) =>
  designId ? (state.drawingRevisions ?? []).find((item) => item.designId === designId && item.status === 'Pending') : undefined

/** Machine work on the part that started, even if it is paused, stopped or finished now. */
const machiningStarted = (state: WorkflowState, part: PartRecord) =>
  Object.entries(state.machineJobs ?? {}).some(([key, work]) => key.startsWith(`${part.id}/`) && work.status !== 'Queued')
const rfqVendors = (flow: VendorFlow) => Object.keys(flow.rfqSentTo ?? {})

/** How far this order's copy went, or undefined while nothing was sent or made, so its drawing may still change freely. */
export function stageOf(state: WorkflowState, part: PartRecord): RevisionStage | undefined {
  const flow = vendorFlowOf(part)
  // Every purchase order of the part counts, the split-off ones (partial ordering) too.
  const sent = sentFlowsOf(part)
  if (sent.length) {
    if (sent.every((item) => item.deliveryStatus === 'Received')) return 'Received'
    return sent.some((item) => item.deliveryStatus !== 'Ordered') ? 'Partially received' : 'PO sent'
  }
  if (flow && (flow.rfqSentAt || rfqVendors(flow).length)) return flow.winningVendorCode ? 'Vendor chosen' : 'RFQ sent'
  if (hasLiveLots(part)) return part.ppc.route === 'In-house' ? 'Machined' : 'Pieces received'
  return machiningStarted(state, part) ? 'In machining' : undefined
}

const vendorName = (state: WorkflowState, code: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)

/** A vendor still working to the old drawing: an open purchase order (`quantity` its pieces), or an open RFQ. */
export interface OpenVendorWork { kind: 'ORDER' | 'RFQ'; vendorCode: string; vendorName: string; poNumber?: string; quantity?: number }
export function openVendorWork(state: WorkflowState, part: PartRecord): OpenVendorWork[] {
  const flow = vendorFlowOf(part)
  if (!flow) return []
  // Every open purchase order of the part: those split off the live flow (partial ordering), then the live one.
  const orders = openSentFlowsOf(part).filter((item) => item.winningVendorCode).map((item): OpenVendorWork => ({ kind: 'ORDER', vendorCode: item.winningVendorCode!, vendorName: vendorName(state, item.winningVendorCode!), ...(item.poNumber ? { poNumber: item.poNumber } : {}), quantity: flowQty(part, item) }))
  if (flow.orderSentAt) return orders
  // Once a vendor is chosen, only its quotation still matters.
  return [...orders, ...rfqVendors(flow).filter((code) => !flow.winningVendorCode || code === flow.winningVendorCode).map((code): OpenVendorWork => ({ kind: 'RFQ', vendorCode: code, vendorName: vendorName(state, code) }))]
}

/** What a Reorder cancels with vendors, in order; a chosen vendor whose PO never went out gets no email, as in Vendor orders. */
export function cancellationsFor(part: PartRecord): { kind: 'PO' | 'Winner' | 'RFQ'; vendorCode: string; poRef?: string }[] {
  const flow = vendorFlowOf(part)
  if (!flow) return []
  const winner = flow.winningVendorCode
  const orders = openSentFlowsOf(part).filter((item) => item.winningVendorCode).map((item) => ({ kind: 'PO' as const, vendorCode: item.winningVendorCode!, poRef: orderRefOf(item) }))
  if (flow.orderSentAt) return orders
  return [...orders, ...rfqVendors(flow).filter((code) => code !== winner).map((vendorCode) => ({ kind: 'RFQ' as const, vendorCode })), ...(winner ? [{ kind: 'Winner' as const, vendorCode: winner }] : [])]
}

export interface RevisionRow {
  order: MachineRecord; orderCode: string; part: PartRecord; stage?: RevisionStage
  /** e.g. "4 pcs · Apex · PO-26-00012". */
  detail: string
  /** The Director must choose; otherwise the order takes the new drawing by itself. */
  choice: boolean
  /** Why Reorder is not available. */
  reorderBlocked?: string
}

function detailOf(state: WorkflowState, part: PartRecord, stage: RevisionStage | undefined): string {
  const sent = sentFlowsOf(part)
  // Several purchase orders (partial ordering): one short line each.
  if (sent.length > 1 && (stage === 'PO sent' || stage === 'Received' || stage === 'Partially received')) {
    const today = istDay(new Date())
    return sent.map((item) => [item.deliveryStatus === 'Partially received' ? `${receivedPieces(part, item)} of ${pcs(flowQty(part, item))}` : pcs(flowQty(part, item)), item.winningVendorCode ? vendorName(state, item.winningVendorCode) : undefined, item.poNumber, item.deliveryStatus === 'Received' ? 'received' : deliveryStage(item, today) === 'Delayed' ? 'delayed' : undefined].filter(Boolean).join(' · ')).join('; ')
  }
  const flow = sent[0] ?? vendorFlowOf(part)
  const vendor = flow?.winningVendorCode ? vendorName(state, flow.winningVendorCode) : undefined
  const made = liveLots(part).reduce((total, lot) => total + lot.qty, 0)
  switch (stage) {
    case undefined: return 'Nothing sent or made yet'
    case 'RFQ sent': return rfqVendors(flow!).map((code) => vendorName(state, code)).join(', ')
    case 'Vendor chosen': return `${vendor} · purchase order not sent`
    case 'PO sent': case 'Received': {
      const late = deliveryStage(flow!, istDay(new Date())) === 'Delayed' ? 'delayed' : undefined
      return [pcs(flow!.orderSentAt ? flowQty(part, flow!) : orderQuantity(part)), vendor, flow!.poNumber, late].filter(Boolean).join(' · ')
    }
    case 'Partially received': return [`${receivedPieces(part, flow)} of ${pcs(flowQty(part, flow!))}`, vendor, flow!.poNumber].filter(Boolean).join(' · ')
    case 'Pieces received': return `${pcs(made)} received earlier`
    case 'Machined': return `${pcs(made)} made in-house`
    case 'In machining': return 'In-house work has started'
  }
}

/** Every open order of the model with this part: where it stands and what the Director may choose there. */
export function revisionRows(state: WorkflowState, design: Pick<DesignPart, 'id' | 'modelCode'>): RevisionRow[] {
  return openOrdersOf(state, design.modelCode).flatMap((order) => {
    const part = state.parts.find((item) => item.machineCode === order.code && item.designId === design.id)
    if (!part) return []
    const stage = stageOf(state, part)
    const built = buildsOf(state, order.code, assemblyCodeOf(part.partNo)).length > 0
    return [{
      order, orderCode: order.code, part, ...(stage ? { stage } : {}), detail: detailOf(state, part, stage),
      // A draft has no work yet, and a deleted order is out of everyone's sight: both just follow the model.
      choice: !!stage && onBoard(order),
      ...(built ? { reorderBlocked: `Assembly ${assemblyCodeOf(part.partNo)} is already being built with these pieces, so only Record only is possible.` } : {}),
    }]
  })
}

const withRequest = (state: WorkflowState, next: DrawingRevision): WorkflowState => ({ ...state, drawingRevisions: [next, ...(state.drawingRevisions ?? []).filter((item) => item.id !== next.id)] })

export interface RevisionFiles { drawing: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord }

/** The Designer asks to replace a locked drawing. Nothing in use changes. */
export function requestRevision(state: WorkflowState, designId: string, input: { revision: number; reason: string; files: RevisionFiles }, actor: Actor, at: string): { state: WorkflowState; request: DrawingRevision } {
  const design = (state.designParts ?? []).find((part) => part.id === designId)
  if (!design) throw new DomainError('not_found', 'Part not found.')
  if (design.kind !== 'MFG') throw new DomainError('invalid', 'Only MFG parts have drawings.')
  if (design.revision !== input.revision) throw new DomainError('conflict', `${design.partNo} changed after you opened it. Refresh the list.`)
  if (pendingRevisionOf(state, design.id)) throw new DomainError('conflict', `A revision of ${design.partNo} is already waiting for the Director.`)
  if (!design.drawing || !revisionRows(state, design).some((row) => row.stage)) throw new DomainError('conflict', `The drawing of ${design.partNo} is not locked, so replace it directly.`)
  // Every revised file is named after the part, as on the sheet.
  for (const file of [input.files.drawing, input.files.step, input.files.dxf]) {
    const issue = file && partFileNameIssue(file.type, design.partNo, file.name)
    if (issue) throw new DomainError('invalid', issue)
  }
  const request: DrawingRevision = {
    id: randomUUID(), designId: design.id, modelCode: design.modelCode, partNo: design.partNo, partName: design.partName, rev: revOf(design) + 1,
    base: { drawing: design.drawing, ...(design.step ? { step: design.step } : {}), ...(design.dxf ? { dxf: design.dxf } : {}) },
    ...input.files, reason: input.reason, requestedAt: at, requestedBy: actor.name, requestedById: actor.id, status: 'Pending',
  }
  return { state: withRequest(state, request), request }
}

export function pendingRequest(state: WorkflowState, id: string): DrawingRevision {
  const request = (state.drawingRevisions ?? []).find((item) => item.id === id)
  if (!request) throw new DomainError('not_found', 'Revision request not found.')
  if (request.status !== 'Pending') throw new DomainError('conflict', `This revision was already ${request.status.toLowerCase()}. Refresh the list.`)
  return request
}

/** Rejected by the Director or withdrawn by the Designer: the drawing in use stays. The caller deletes the uploaded files. */
export function closeRevision(state: WorkflowState, id: string, status: 'Rejected' | 'Withdrawn', actor: Actor, at: string, reason = ''): { state: WorkflowState; request: DrawingRevision } {
  const request: DrawingRevision = { ...pendingRequest(state, id), status, decidedAt: at, decidedBy: actor.name, ...(reason ? { decisionReason: reason } : {}) }
  return { state: withRequest(state, request), request }
}

export interface RevisionDecision { orderCode: string; partRevision: number; outcome: RevisionOutcome; emailVendors: boolean; note?: string }

/** The decisions matched to the orders as they are now; one order missing, extra or changed refuses them all. */
export function checkDecisions(state: WorkflowState, request: DrawingRevision, decisions: readonly RevisionDecision[]): { design: DesignPart; rows: (RevisionRow & { decision?: RevisionDecision })[] } {
  const design = (state.designParts ?? []).find((part) => part.id === request.designId)
  if (!design) throw new DomainError('not_found', 'This part is no longer in the model.')
  if (design.drawing?.id !== request.base.drawing.id) throw new DomainError('conflict', `The drawing of ${design.partNo} changed after this request. Reject it and ask the Designer for a new one.`)
  const rows = revisionRows(state, design).map((row) => ({ ...row, decision: decisions.find((item) => item.orderCode === row.orderCode) }))
  const changed = () => new DomainError('conflict', `The orders of ${design.partNo} changed after you opened this request. Refresh and review it again.`)
  if (new Set(decisions.map((item) => item.orderCode)).size !== decisions.length || decisions.some((item) => !rows.some((row) => row.orderCode === item.orderCode && row.choice))) throw changed()
  for (const row of rows) {
    if (!row.choice) continue
    if (!row.decision) throw new DomainError('invalid', `Choose Record only or Reorder for ${orderLabel(row.orderCode)}.`)
    if (row.decision.partRevision !== (row.part.revision ?? 0)) throw changed()
    if (row.decision.outcome === 'reorder' && row.reorderBlocked) throw new DomainError('conflict', `${orderLabel(row.orderCode)}: ${row.reorderBlocked}`)
  }
  return { design, rows }
}

/** The ids one cancellation of a Reorder takes; `dispatchId` ties the vendor's email to the archived order. */
export type CancelIds = (orderCode: string, kind: 'PO' | 'Winner' | 'RFQ', vendorCode: string, poRef?: string) => { id: string; dispatchId?: string }

/** Sends one order's part back to PPC: vendor work ended, pieces obsolete, route open. Its full quantity is needed again. */
function reorderPart(part: PartRecord, rev: number, reason: string, ids: CancelIds, note: string | undefined, actor: Actor, at: string): { part: PartRecord; changes: ChangeRow[] } {
  let next = part
  const changes: ChangeRow[] = []
  for (const { kind, vendorCode, poRef } of cancellationsFor(part)) {
    const { id, dispatchId } = ids(part.machineCode, kind, vendorCode, poRef)
    const poNumber = kind === 'PO' ? sentFlowOf(next, vendorCode, poRef)?.poNumber : undefined
    next = applyCancellation(next, { kind, vendorCode, poRef, reason, note, id, dispatchId }, actor, at).part
    changes.push(kind === 'PO' ? { field: 'Purchase order', before: poNumber ?? 'Order', after: 'Cancelled' } : kind === 'RFQ' ? { field: 'RFQ', before: vendorCode, after: 'Withdrawn' } : { field: 'Chosen vendor', before: vendorCode, after: 'Cleared' })
  }
  let history: ArchivedOrder[] = vendorHistoryOf(next)
  // Every received purchase order of the part, split-off ones included, is archived with the old drawing.
  for (const flow of sentFlowsOf(next)) {
    history = [...history, { flow: { ...flow, orderQty: orderedQuantity(next, flow) }, archivedAt: at, archivedBy: actor.name, reason: 'Drawing revision' }]
    changes.push({ field: 'Purchase order', before: `${flow.poNumber ?? 'Order'} · Received`, after: 'Archived (Drawing revision)' })
  }
  const obsolete = liveLots(next).reduce((total, lot) => total + lot.qty, 0)
  if (obsolete) changes.push({ field: 'Pieces', before: pcs(obsolete), after: 'Obsolete: made to the old drawing' })
  changes.push({ field: 'Route', before: String(part.ppc.route), after: `Unassigned · ${pcs(requiredPieces(next))} to route again` })
  const { quality } = next
  return {
    changes,
    part: {
      ...next, revision: (part.revision ?? 0) + 1, rerouteRev: rev,
      ppc: { route: 'Unassigned', ...(history.length ? { vendorHistory: history.map((order) => order.closedByRev === undefined ? { ...order, closedByRev: rev } : order) } : {}) },
      ...(quality ? { quality: {
        revision: quality.revision + 1, issues: [], reworks: [],
        lots: quality.lots.map((lot) => lot.voidedAt || lot.supersededAt ? lot : { ...lot, supersededAt: at, supersededBy: actor.name, supersededByRev: rev }),
        ...(quality.reworks.length || quality.issues.length || quality.reorderBacklog || quality.obsolete ? { obsolete: [...quality.obsolete ?? [], ...(quality.reworks.length || quality.issues.length || quality.reorderBacklog ? [{ rev, at, by: actor.name, reworks: quality.reworks, issues: quality.issues, ...(quality.reorderBacklog ? { reorderBacklog: quality.reorderBacklog } : {}) }] : [])] } : {}),
      } } : {}),
    },
  }
}

export interface ApprovedRevision {
  state: WorkflowState; request: DrawingRevision; design: DesignPart
  /** Per order, what changed there, for the part's history. */
  orders: { order: MachineRecord; partId: string; outcome: RevisionOutcome | 'auto'; stage?: RevisionStage; changes: ChangeRow[]; piecesWithdrawn: boolean }[]
  /** CAD files the Designer may still upload for this revision. */
  openSlots: ('STEP' | 'DXF')[]
}

/**
 * The Director approves: the model part and its open orders take the new files, the old version joins the part's
 * revisions, and each order follows its decision. A CAD file the request did not bring is removed, and its slot stays
 * open for the Designer until it is filled.
 */
export function approveRevision(state: WorkflowState, id: string, decisions: readonly RevisionDecision[], actor: Actor, now: Date, ids: CancelIds = () => ({ id: randomUUID() })): ApprovedRevision {
  const request = pendingRequest(state, id)
  const { design: before, rows } = checkDecisions(state, request, decisions)
  const at = now.toISOString()
  const rev = revOf(before) + 1
  const version: DrawingVersion = { rev: rev - 1, drawing: before.drawing!, ...(before.step ? { step: before.step } : {}), ...(before.dxf ? { dxf: before.dxf } : {}), replacedAt: at, requestedBy: request.requestedBy, approvedBy: actor.name, reason: request.reason }
  const { step: _step, dxf: _dxf, ...rest } = before
  const design: DesignPart = {
    ...rest, drawing: { ...request.drawing, attachedAt: at, rev }, ...(request.step ? { step: { ...request.step, attachedAt: at } } : {}), ...(request.dxf ? { dxf: { ...request.dxf, attachedAt: at } } : {}),
    revisions: [...before.revisions ?? [], version], revision: before.revision + 1,
  }
  let next = applyDesignChanges(state, [{ before, after: design }], at).state
  const orders: ApprovedRevision['orders'] = []
  for (const { order, part: { id: partId }, stage, decision } of rows) {
    const current = next.parts.find((part) => part.id === partId)!
    if (decision?.outcome !== 'reorder') {
      orders.push({ order, partId, outcome: decision ? 'record' : 'auto', ...(stage ? { stage } : {}), changes: [], piecesWithdrawn: false })
      continue
    }
    const prefix = `${partId}/`
    const steps = Object.keys(next.machineJobs ?? {}).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
    const { part, changes } = reorderPart(current, rev, `Drawing revision ${rev}: ${request.reason}`, ids, decision.note, actor, at)
    if (steps.length) changes.unshift({ field: 'Machine work', before: `${steps.length} ${steps.length === 1 ? 'operation' : 'operations'}`, after: 'Removed from the machine plan' })
    const retired = [...new Set([...current.retiredStepIds ?? [], ...steps, ...((current.ppc.operations ?? []) as { id?: string }[]).flatMap((item) => item.id ?? [])])]
    const after: PartRecord = { ...part, ...(retired.length ? { retiredStepIds: retired } : {}) }
    next = stopPartWork(next, current, actor, `Drawing revision ${rev}`, now)
    next = { ...next, parts: next.parts.map((item) => item.id === partId ? after : item) }
    // A number held for an unsent order of this part is released.
    if (next.poReservations?.[partId]) { const { [partId]: _held, ...poReservations } = next.poReservations; next = { ...next, poReservations } }
    orders.push({ order, partId, outcome: 'reorder', ...(stage ? { stage } : {}), changes, piecesWithdrawn: hasLiveLots(current) })
  }
  const openSlots = missingCadTypes(design)
  const { [design.id]: _grant, ...grants } = next.cadUploadGrants ?? {}
  next = { ...next, cadUploadGrants: openSlots.length ? { ...grants, [design.id]: { types: openSlots, expiresAt: '', open: true } } : grants }
  const decided: DrawingRevision = { ...request, rev, status: 'Approved', decidedAt: at, decidedBy: actor.name, outcomes: orders.map(({ order, outcome, stage }) => ({ orderCode: order.code, outcome, ...(stage ? { stage } : {}) })) }
  return { state: withRequest(next, decided), request: decided, design, orders, openSlots }
}

/** A file of a revision, for the viewer: pending ones for the Designer and the Director only, replaced versions for whoever works with the part. */
export function revisionFile(state: WorkflowState, permissions: readonly string[], id: string): AttachmentRecord | undefined {
  const of = (files: Partial<RevisionFiles>) => [files.drawing, files.step, files.dxf].find((file) => file?.id === id)
  const decides = permissions.includes('revisions:decide') || permissions.includes('parts.design:write')
  if (decides) for (const request of state.drawingRevisions ?? []) if (request.status === 'Pending') { const file = of(request); if (file) return file }
  if (!decides && !permissions.includes('parts:read') && !permissions.includes('quality:read')) return undefined
  for (const design of state.designParts ?? []) for (const version of design.revisions ?? []) { const file = of(version); if (file) return file }
  return undefined
}
