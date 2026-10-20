import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { DESIGN_FILE_FIELDS, DESIGN_TEXT_FIELDS, designPartsOf, mergeDesign, openOrdersOf, sameDesign } from './models.js'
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
  const { id, modelCode: _model, revision: _revision, ...fields } = design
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

const ordered = (part: PartRecord) => {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
  return !!flow && (!!flow.orderSentAt || !!flow.rfqSentAt || Object.keys(flow.rfqSentTo ?? {}).length > 0)
}

/**
 * PPC hears once per order and day about design changes to parts whose RFQ or purchase order already went
 * out; the list covers every such part the Designer changed today.
 */
export function designChangeNotices(state: WorkflowState, copies: readonly CopyChange[], actor: string, now: Date): Notice[] {
  const day = istDay(now)
  const changedToday = new Set(state.audit.filter((event) => event.role === 'Designer' && dayOf(event.at) === day).map((event) => String(event.partId)))
  const orders = new Map(copies.filter((change) => change.before && ordered(change.before) && change.order.status === 'Active').map((change) => [change.order.code, change.order]))
  return [...orders.values()].map((order) => {
    const partNos = state.parts.filter((part) => part.machineCode === order.code && ordered(part) && changedToday.has(String(part.designId))).map((part) => part.partNo)
    return handoffs.orderedPartsChanged(order, partNos, actor, day)
  })
}

/** Designer sheet save: one history entry per model part; reasons only for corrections, as before. */
export async function saveDesignParts(pool: pg.Pool, auth: AuthContext, input: { parts: PartRecord[]; reason: string }) {
  if (!auth.permissions.includes('parts.design:write')) throw new DomainError('forbidden', 'Missing permission: parts.design:write.')
  const reason = input.reason.trim()
  if (!input.parts.length || input.parts.length > 500) throw new DomainError('invalid', 'Save between 1 and 500 parts.')
  return withLockedState(pool, async (state, _, client) => {
    const designs = [...(state.designParts ?? [])]
    const writes: DesignWrite[] = []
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
      const candidate: DesignPart = { ...before, ...Object.fromEntries(DESIGN_TEXT_FIELDS.map((field) => [field, proposed[field]])) }
      validatePart(asPart(candidate), designs.filter((part) => part.modelCode === before.modelCode).map(asPart), before.id)
      const changes = DESIGN_TEXT_FIELDS.filter((field) => candidate[field] !== before[field]).map((field) => ({ field, before: JSON.stringify(before[field] ?? null), after: JSON.stringify(candidate[field] ?? null) }))
      if (!changes.length) continue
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
    const next = { ...applied.state, audit: [...events, ...state.audit] }
    await notify(client, designChangeNotices(next, applied.copies, auth.displayName, new Date(at)), { refresh: true })
    return { state: next, result: { parts: input.parts.map((part) => designs.find((saved) => saved.id === part.id)).map((part) => part && asPart(part)), events } }
  })
}

/** Copies of the model's parts list for an order that does not have them yet: a new order starts ready to plan. */
export const copiesForOrder = (state: WorkflowState, order: MachineRecord): PartRecord[] =>
  designPartsOf(state, order.modelCode ?? order.code).filter((design) => !state.parts.some((part) => part.machineCode === order.code && part.designId === design.id)).map((design) => newCopy(order, design))

/** Another model's parts list for a variant: new ids, part numbers renumbered to the new model, the same files. */
export const copyModelParts = (state: WorkflowState, from: string, to: string): DesignPart[] =>
  designPartsOf(state, from).map((design) => ({ ...design, id: randomUUID(), modelCode: to, partNo: `${to}${design.partNo.slice(from.length)}`, revision: 1 }))

/** Model parts of models with a published order, as the Designer's sheet shows them. */
export const designerParts = (state: WorkflowState, models: ReadonlySet<string>) => (state.designParts ?? []).filter((part) => models.has(part.modelCode)).map(asPart)
