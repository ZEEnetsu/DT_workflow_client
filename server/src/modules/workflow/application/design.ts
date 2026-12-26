import { createHash, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { assemblyConflict, designIssues, priorityOf, type DesignKey } from '../../../shared/domain/design-rules.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, reasonIssue } from '../../../shared/domain/input-rules.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { istDay } from '../../notifications/domain/time.js'
import { DESIGN_FILE_FIELDS, DESIGN_TEXT_FIELDS, designPartsOf, mergeDesign, omittedFromOrder, openOrdersOf, sameDesign } from './models.js'
import { activeCadTypes } from './late-cad-upload.js'
import { pendingRevisionOf, revisionRows, stageOf, type RevisionStage } from './drawing-revision.js'
import { onBoard } from './order-status.js'
import { assemblyCodeOf, checkAssemblyMove, settleQuantityChange, startedSerials } from './quality.js'
import { partCorrections } from './reason-policy.js'
import { validatePart, withLockedState, type DesignPart, type MachineRecord, type PartRecord, type VendorFlow, type WorkflowState } from './state.js'

// One live parts list per model: the Designer edits model parts, and every change reaches each open
// (Draft or Active) order's copy through applyDesignChanges. Completed orders keep what they were built with.

/** A model part in the part shape the sheets, validation and the Designer client use (machineCode = model code). */
export const asPart = (design: DesignPart): PartRecord => ({
  id: design.id, machineCode: design.modelCode, kind: design.kind, partNo: design.partNo, partName: design.partName,
  assemblyName: design.assemblyName, priority: design.priority, quantity: design.quantity, material: design.material,
  hardening: design.hardening, surfaceTreatment: design.surfaceTreatment, drawnBy: design.drawnBy,
  ...Object.fromEntries(DESIGN_FILE_FIELDS.filter((field) => design[field]).map((field) => [field, design[field]])),
  ppc: { route: 'Unassigned' }, revision: design.revision,
})

export interface DesignWrite { before?: DesignPart; after: DesignPart }
export interface CopyChange { order: MachineRecord; before?: PartRecord; after: PartRecord }

const inOrder = <T>(order: MachineRecord, run: () => T): T => {
  try { return run() } catch (error) {
    if (error instanceof DomainError) throw new DomainError(error.code, `${orderLabel(order.code)}: ${error.message}`)
    throw error
  }
}

function newCopy(order: MachineRecord, design: DesignPart): PartRecord {
  const { id, modelCode: _model, revision: _revision, revisions: _revisions, ...fields } = design
  return { ...fields, id: randomUUID(), machineCode: order.code, designId: id, ppc: { route: 'Unassigned' }, revision: 1 }
}

/**
 * Saves model parts and carries each one to every open order of its model: an existing copy takes the
 * design (Quality's settled issues and the assembly rules apply per order), a missing one is created ready
 * to plan. One refusing order refuses the whole change.
 */
export function applyDesignChanges(state: WorkflowState, writes: readonly DesignWrite[], at: string): { state: WorkflowState; copies: CopyChange[] } {
  const designParts = [...(state.designParts ?? [])]
  for (const { after } of writes) {
    const index = designParts.findIndex((part) => part.id === after.id)
    if (index >= 0) designParts[index] = after; else designParts.push(after)
  }
  const parts = [...state.parts]
  const copies: CopyChange[] = []
  for (const { after: design } of writes) {
    for (const order of openOrdersOf(state, design.modelCode)) {
      if (omittedFromOrder(state, order.code, design.id)) continue
      const index = parts.findIndex((part) => part.machineCode === order.code && part.designId === design.id)
      if (index < 0) {
        const copy = newCopy(order, design)
        inOrder(order, () => validatePart(copy, parts))
        parts.push(copy)
        copies.push({ order, after: copy })
        continue
      }
      const before = parts[index]
      if (sameDesign(before, design)) continue
      const merged = mergeDesign(before, design)
      inOrder(order, () => { checkAssemblyMove(state, before, merged); validatePart(merged, parts, before.id) })
      const after = { ...settleQuantityChange(before, merged, at, startedSerials(state, order.code, assemblyCodeOf(merged.partNo))), revision: (before.revision ?? 0) + 1 }
      parts[index] = after
      copies.push({ order, before, after })
    }
  }
  return { state: { ...state, designParts, parts }, copies }
}

const vendorFlow = (part: PartRecord) => part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
const ordered = (part: PartRecord) => {
  const flow = vendorFlow(part)
  return !!flow && (!!flow.orderSentAt || !!flow.rfqSentAt || Object.keys(flow.rfqSentTo ?? {}).length > 0 || (Array.isArray(part.ppc.portions) && part.ppc.portions.length > 0))
}

/** The first order milestone after which Designer may no longer change a model part's data. */
export function copyDataLock(state: WorkflowState, copy: PartRecord): string | undefined {
    const orderCode = copy.machineCode
    const vendor = copy.ppc.route === 'Vendor' ? copy.ppc.vendor as VendorFlow | undefined : undefined
    if (vendor && (vendor.rfqSentAt || Object.keys(vendor.rfqSentTo ?? {}).length || vendor.orderSentAt || (Array.isArray(copy.ppc.portions) && copy.ppc.portions.length))
      || (copy.ppc.vendorHistory as { flow?: VendorFlow }[] | undefined)?.some((entry) => entry.flow?.rfqSentAt || Object.keys(entry.flow?.rfqSentTo ?? {}).length || entry.flow?.orderSentAt))
      return `${orderLabel(orderCode)} has a vendor RFQ or PO. Its design data is locked.`
    const material = copy.ppc.route === 'In-house' ? copy.ppc.material as { status?: string; orderDate?: string } | undefined : undefined
    if (material && (material.status === 'Ordered' || material.status === 'Received' || !!material.orderDate))
      return `${orderLabel(orderCode)} has ordered or received material. Its design data is locked.`
    if (Object.entries(state.machineJobs ?? {}).some(([key, work]) => key.startsWith(`${copy.id}/`) && work.status !== 'Queued') || copy.quality?.lots.length)
      return `${orderLabel(orderCode)} has production history. Its design data is locked.`
}

export function designDataLock(state: WorkflowState, design: Pick<DesignPart, 'id' | 'modelCode'>): string | undefined {
  for (const order of openOrdersOf(state, design.modelCode)) {
    const copy = state.parts.find((part) => part.machineCode === order.code && part.designId === design.id)
    if (!copy) continue
    const lock = copyDataLock(state, copy)
    if (lock) return lock
  }
}

/**
 * How far a model part's copies on open orders went with vendors: 'PO' once a purchase order went out, 'RFQ' once
 * only quotation requests did.
 */
export function sentToVendor(state: WorkflowState, design: Pick<DesignPart, 'id' | 'modelCode'>): 'RFQ' | 'PO' | undefined {
  const open = new Set(openOrdersOf(state, design.modelCode).map((order) => order.code))
  const copies = state.parts.filter((part) => part.designId === design.id && open.has(part.machineCode))
  if (copies.some((part) => !!vendorFlow(part)?.orderSentAt)) return 'PO'
  return copies.some(ordered) ? 'RFQ' : undefined
}

/**
 * How far the furthest open order of the model part went, when that locks its drawing files: an RFQ or PO is out,
 * machining started, or pieces were received or made. A locked file changes only through a revision the Director
 * approves (drawing-revision.ts), apart from grants to fill empty CAD slots. Undefined: the Designer replaces it directly.
 */
export function drawingLock(state: WorkflowState, design: Pick<DesignPart, 'id' | 'modelCode'>): RevisionStage | undefined {
  const open = new Set(openOrdersOf(state, design.modelCode).map((order) => order.code))
  for (const part of state.parts) if (part.designId === design.id && open.has(part.machineCode)) { const stage = stageOf(state, part); if (stage) return stage }
  return undefined
}

/**
 * PPC hears about a change to parts whose RFQ or purchase order had already gone out: one notice per Active
 * order (or one on hold, whose vendors keep working), listing exactly the parts this change altered there (applyDesignChanges reports only real changes).
 */
export function designChangeNotices(copies: readonly CopyChange[], actor: string, now: Date): Notice[] {
  const day = istDay(now)
  const changed = new Map<string, { order: MachineRecord; partNos: string[] }>()
  for (const { order, before, after } of copies) {
    if (!before || !onBoard(order) || !ordered(before)) continue
    const entry = changed.get(order.code) ?? { order, partNos: [] }
    entry.partNos.push(after.partNo)
    changed.set(order.code, entry)
  }
  return [...changed.values()].map(({ order, partNos }) => handoffs.orderedPartsChanged(order, partNos, actor, day))
}

// JSONB returns object keys in its own order, so a fingerprint uses sorted keys.
const canonical = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  : item)

/** A fingerprint of a model's parts list and imported file names: an import preview is stale once it changes. */
export function designRevision(state: WorkflowState, modelCode: string) {
  const parts = [...designPartsOf(state, modelCode)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return createHash('sha256').update(canonical({ parts, files: state.importedFiles?.[modelCode] ?? {} })).digest('hex')
}

/** A reason given with a change: optional unless the change corrects saved values, always real words when given. */
export function changeReason(value: string | undefined) {
  if (value?.trim()) { const issue = reasonIssue(value); if (issue) throw new DomainError('invalid', issue) }
  return cleanLine(value ?? '')
}

const SHEET_KEYS: readonly DesignKey[] = ['partNo', 'partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy']
const TEXT_KEYS = ['partNo', 'partName', 'assemblyName', 'material', 'hardening', 'surfaceTreatment', 'drawnBy'] as const

/**
 * Designer sheet save: one history entry per model part; reasons only for corrections, as before. Values are
 * stored cleaned and only the fields a save changes are checked, so an older stored value never blocks a save.
 */
export async function saveDesignParts(pool: pg.Pool, auth: AuthContext, input: { parts: PartRecord[]; reason: string }) {
  if (!auth.permissions.includes('parts.design:write')) throw new DomainError('forbidden', 'Missing permission: parts.design:write.')
  if (!input.parts.length || input.parts.length > 500) throw new DomainError('invalid', 'Save between 1 and 500 parts.')
  const reason = changeReason(input.reason)
  return withLockedState(pool, async (state, _, client) => {
    const designs = [...(state.designParts ?? [])]
    const writes: { before: DesignPart; after: DesignPart }[] = []
    const events: Record<string, unknown>[] = []
    const batchId = randomUUID()
    const at = new Date().toISOString()
    for (const proposed of input.parts) {
      const index = designs.findIndex((part) => part.id === proposed.id)
      if (index < 0) throw new DomainError('not_found', `Part ${proposed.id} no longer exists.`)
      const before = designs[index]
      if ((proposed.revision ?? 0) !== before.revision) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      if (proposed.machineCode !== before.modelCode || proposed.kind !== before.kind) throw new DomainError('invalid', 'A part cannot move between models or lists.')
      if (DESIGN_FILE_FIELDS.some((field) => (proposed[field]?.id ?? null) !== (before[field]?.id ?? null))) throw new DomainError('forbidden', 'Upload files through the attachment endpoint.')
      const typed: DesignPart = { ...before, ...Object.fromEntries(DESIGN_TEXT_FIELDS.map((field) => [field, proposed[field]])) }
      const candidate: DesignPart = { ...typed, ...Object.fromEntries(TEXT_KEYS.map((field) => [field, cleanLine(String(typed[field] ?? ''))])), priority: priorityOf(String(typed.priority)) ?? typed.priority }
      const assemblyCode = candidate.partNo.split('-')[1]
      if ((state.stdCatalog ?? []).some((part) => part.modelCode === before.modelCode && part.partNo === candidate.partNo)) throw new DomainError('conflict', `${candidate.partNo} already exists in the STD catalogue.`)
      if ((state.stdCatalog ?? []).some((part) => part.modelCode === before.modelCode && part.partNo.split('-')[1] === assemblyCode) && !designs.some((part) => part.id !== before.id && part.modelCode === before.modelCode && part.partNo.split('-')[1] === assemblyCode) && candidate.partNo !== before.partNo) throw new DomainError('invalid', 'This assembly code is reserved for STD parts.')
      const issue = designIssues(typed, before.modelCode, SHEET_KEYS.filter((key) => candidate[key] !== before[key]))[0]
      if (issue) throw new DomainError('invalid', `${before.partNo}: ${issue.message}`)
      validatePart(asPart(candidate), designs.filter((part) => part.modelCode === before.modelCode).map(asPart), before.id)
      const changes = DESIGN_TEXT_FIELDS.filter((field) => candidate[field] !== before[field]).map((field) => ({ field, before: JSON.stringify(before[field] ?? null), after: JSON.stringify(candidate[field] ?? null) }))
      if (!changes.length) continue
      const lock = designDataLock(state, before)
      if (lock) throw new DomainError('conflict', `${before.partNo}: ${lock}`)
      const corrections = partCorrections(asPart(before), asPart(candidate))
      if (corrections.length && !reason) throw new DomainError('invalid', `Enter a reason before correcting ${corrections[0]} on ${before.partNo}.`)
      const after = { ...candidate, revision: before.revision + 1 }
      designs[index] = after
      writes.push({ before, after })
      const event = { id: randomUUID(), batchId, partId: before.id, modelCode: before.modelCode, actor: auth.displayName, actorId: auth.userId, role: 'Designer', at, reason, changes }
      events.push(event)
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, 'Designer', reason, JSON.stringify(changes), at])
    }
    const applied = applyDesignChanges(state, writes, at)
    // An assembly number keeps one name across the model's lists; checked once every edit of the save is in.
    for (const { before, after } of writes) {
      if (after.partNo === before.partNo && after.assemblyName === before.assemblyName) continue
      const conflict = assemblyConflict(after, designs.filter((part) => part.modelCode === after.modelCode && part.id !== after.id))
      if (conflict) throw new DomainError('invalid', `${after.partNo}: ${conflict.message}`)
    }
    const next = { ...applied.state, audit: [...events, ...state.audit] }
    await notify(client, designChangeNotices(applied.copies, auth.displayName, new Date(at)), { refresh: true })
    return { state: next, result: { parts: input.parts.map((part) => designs.find((saved) => saved.id === part.id)).map((part) => part && designerView(next, part)), events } }
  })
}

/** Copies of the model's parts list for an order that does not have them yet: a new order starts ready to plan. */
export const copiesForOrder = (state: WorkflowState, order: MachineRecord): PartRecord[] =>
  designPartsOf(state, order.modelCode ?? order.code).filter((design) => !omittedFromOrder(state, order.code, design.id) && !state.parts.some((part) => part.machineCode === order.code && part.designId === design.id)).map((design) => newCopy(order, design))

/** Another model's parts list for a variant: new ids, part numbers renumbered to the new model, the same files. */
export const copyModelParts = (state: WorkflowState, from: string, to: string): DesignPart[] =>
  designPartsOf(state, from).map(({ revisions: _revisions, ...design }) => {
    // The variant's drawings start again at Rev 0.
    const { rev: _rev, ...drawing } = design.drawing ?? {} as Partial<NonNullable<DesignPart['drawing']>>
    return { ...design, ...(design.drawing ? { drawing: drawing as NonNullable<DesignPart['drawing']> } : {}), id: randomUUID(), modelCode: to, partNo: `${to}${design.partNo.slice(from.length)}`, revision: 1 }
  })

/** A model part as the Designer's sheet shows it: how far it went, its open revision request and its earlier drawings. */
export function designerView(state: WorkflowState, design: DesignPart) {
  const sent = sentToVendor(state, design)
  const dataLockReason = designDataLock(state, design)
  const locked = drawingLock(state, design)
  const pending = pendingRevisionOf(state, design.id)
  const lateCadUpload = locked ? activeCadTypes(state, design) : []
  return {
    ...asPart(design), ...(sent ? { sentToVendor: sent } : {}), ...(dataLockReason ? { dataLockReason } : {}), ...(lateCadUpload.length ? { lateCadUpload } : {}),
    ...(locked ? { drawingLock: locked, drawingStages: revisionRows(state, design).map(({ orderCode, stage, detail }) => ({ orderCode, stage, detail })) } : {}),
    ...(pending ? { pendingRevision: { id: pending.id, rev: pending.rev, reason: pending.reason, requestedAt: pending.requestedAt, requestedBy: pending.requestedBy } } : {}),
    ...(design.revisions?.length ? { revisions: design.revisions } : {}),
  }
}

/** Model parts of models with a published order, as the Designer's sheet shows them. */
export const designerParts = (state: WorkflowState, models: ReadonlySet<string>) => (state.designParts ?? []).filter((part) => models.has(part.modelCode)).map((part) => designerView(state, part))
