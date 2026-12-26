import { randomUUID } from 'node:crypto'
import { followStdNeed, stdGroupOf } from './std-split.js'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { reasonIssue, wholeIssue } from '../../../shared/domain/input-rules.js'
import { reason } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { modelOf, serialLabel } from './models.js'
import { assemblyCodesOf, buildsOf, followRequired, sentFlowsOf, serialProgress, vendorFlowOf } from './quality.js'
import { withLockedState, type MachineRecord, type WorkflowState } from './state.js'

export const MAX_MACHINES = 99
const countIssue = (count: unknown) => wholeIssue(count, { label: 'Machine count', min: 1, max: MAX_MACHINES })
/** An active order's change is confirmed and explained: PPC and Assembly read the reason in the history. */
const countPayload = z.object({
  count: z.number().superRefine((value, context) => { const message = countIssue(value); if (message) context.addIssue({ code: 'custom', message }) }),
  revision: z.number().int().nonnegative(), confirm: z.boolean().optional(), reason: reason('Reason for the change').optional(),
}).strict()

/** "1-BPM5069 – 3-BPM5069" for a run of serials, else the names one by one. */
export function serialNames(prefix: string, modelCode: string, serials: readonly number[]) {
  if (!serials.length) return ''
  const sorted = [...serials].sort((a, b) => a - b)
  const contiguous = sorted.every((serial, index) => index === 0 || serial === sorted[index - 1] + 1)
  const label = (serial: number) => serialLabel(prefix, modelCode, serial)
  return contiguous && sorted.length > 2 ? `${label(sorted[0])} – ${label(sorted.at(-1)!)}` : sorted.map(label).join(', ')
}

function orderOf(state: WorkflowState, key: string) {
  const order = state.machines.find((item) => item.code === key)
  if (!order) throw new DomainError('not_found', 'Project not found.')
  const model = order.modelCode ? modelOf(state, order.modelCode) : undefined
  if (!model) throw new DomainError('not_found', 'Model not found.')
  return { order, model, serials: order.serials ?? [1] }
}

/** Machines of the order that started building any assembly. */
const startedOn = (state: WorkflowState, order: MachineRecord) =>
  new Set(assemblyCodesOf(state, order.code).flatMap((code) => buildsOf(state, order.code, code).map((build) => build.serial)))

export interface MachineCountImpact {
  from: number; to: number
  /** Names of the machines added or removed; removal takes the highest-numbered machines not building yet. */
  added: string[]; removed: string[]
  /** Why the order cannot go to that many machines. */
  blocked?: string
  /** Vendor parts already ordered: what each now needs against what its purchase order asked for. */
  parts: { partNo: string; partName: string; before: number; after: number; ordered: number; short: number; spare: number }[]
}

/** What changing an order to `count` machines would do, before anything is saved. */
export function machineCountImpact(state: WorkflowState, key: string, count: number): MachineCountImpact {
  const issue = countIssue(count)
  if (issue) throw new DomainError('invalid', issue)
  const { order, model, serials } = orderOf(state, key)
  const started = startedOn(state, order)
  const added = count > serials.length ? Array.from({ length: count - serials.length }, (_, index) => model.lastSerial + index + 1) : []
  const removable = serials.filter((serial) => !started.has(serial)).sort((a, b) => b - a)
  const removing = Math.max(0, serials.length - count)
  const removed = removable.slice(0, removing)
  const building = serials.filter((serial) => started.has(serial))
  const blocked = removing > removable.length
    ? `${serialNames(model.serialPrefix, model.code, building)} ${building.length === 1 ? 'has' : 'have'} started building, so the order needs at least ${building.length} ${building.length === 1 ? 'machine' : 'machines'}.`
    : undefined
  const parts = state.parts.filter((part) => part.machineCode === key && part.kind === 'MFG').flatMap((part) => {
    const flow = vendorFlowOf(part)
    const sent = sentFlowsOf(part)
    if (!flow || !sent.length) return []
    const before = part.quantity * serials.length, after = part.quantity * count
    // Every purchase order of the part counts, the split-off ones (partial ordering) too.
    const ordered = sent.reduce((total, item) => total + (item.orderQty ?? before), 0)
    return before === after ? [] : [{ partNo: part.partNo, partName: part.partName, before, after, ordered, short: Math.max(0, after - ordered), spare: Math.max(0, ordered - after) }]
  })
  // An STD part counts once, over all its POs on the order (partial ordering).
  const counted = new Set<string>()
  for (const line of (state.stdLines ?? []).filter((item) => item.orderCode === key && item.poSentAt && !item.archivedAt)) {
    const catalog = (state.stdCatalog ?? []).find((item) => item.id === line.catalogId)
    if (!catalog || counted.has(line.catalogId)) continue
    counted.add(line.catalogId)
    const ordered = stdGroupOf(state.stdLines ?? [], line).filter((item) => item.poSentAt).reduce((total, item) => total + item.orderQty, 0)
    const before = Math.max(0, line.reqQtyPerMachine * serials.length - line.inStock)
    const after = Math.max(0, line.reqQtyPerMachine * count - line.inStock)
    if (before !== after) parts.push({ partNo: catalog.partNo, partName: catalog.description, before, after, ordered, short: Math.max(0, after - ordered), spare: Math.max(0, ordered - after) })
  }
  parts.sort((a, b) => a.partNo.localeCompare(b.partNo))
  return {
    from: serials.length, to: count,
    added: added.map((serial) => serialLabel(model.serialPrefix, model.code, serial)), removed: removed.map((serial) => serialLabel(model.serialPrefix, model.code, serial)),
    ...(blocked ? { blocked } : {}), parts,
  }
}

/** Each machine of the order with its progress, for the Director. */
export function machinesView(state: WorkflowState, key: string) {
  const { model } = orderOf(state, key)
  return { serialPrefix: model.serialPrefix, machines: serialProgress(state, key) }
}

/**
 * The Director changes how many machines an order builds. More machines take the model's next serial
 * numbers; fewer remove the highest-numbered machines that have not started building. Required pieces
 * follow at once: orders not yet sent grow or shrink, sent ones show what is short or spare. An active order
 * needs the change confirmed with a reason, and no RFQ or purchase order email of the order may be pending.
 */
export async function changeMachineCount(pool: pg.Pool, auth: AuthContext, key: string, raw: unknown) {
  const parsed = countPayload.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', parsed.error.issues.find((item) => item.code === 'custom')?.message ?? 'Send the machine count and the order revision.')
  const { count, revision, confirm, reason: why } = parsed.data
  return withLockedState(pool, async (state, _, client) => {
    const { order, model, serials } = orderOf(state, key)
    if (order.status === 'Completed') throw new DomainError('conflict', 'A completed order keeps its machines.')
    if (order.status === 'On hold') throw new DomainError('conflict', 'Resume the order before changing its machines.')
    if (order.status === 'Deleted') throw new DomainError('conflict', 'Restore the order before changing its machines.')
    if (revision !== (order.revision ?? 0)) throw new DomainError('conflict', 'Project changed. Reload before saving.')
    const impact = machineCountImpact(state, key, count)
    if (impact.blocked) throw new DomainError('conflict', impact.blocked)
    if (count === serials.length) return { state, result: { order, impact } }
    if (order.status === 'Active' && !confirm) throw new DomainError('invalid', 'Confirm the change to the number of machines.')
    if (order.status === 'Active' && !why) throw new DomainError('invalid', reasonIssue('', 'Reason for the change')!)
    for (const kind of ['RFQ', 'ORDER'] as const) {
      const { rows } = await client.query<{ status: string }>("select * from workflow_mail_dispatches where machine_code=$1 and kind=$2 and status in ('prepared','failed','sending','uncertain') order by created_at", [key, kind])
      if (rows.length) throw new DomainError('conflict', `${kind === 'RFQ' ? 'An RFQ' : 'A purchase order'} email of this order is waiting to be sent or checked. Settle it on the PPC pages before changing the number of machines.`)
    }
    const added = count > serials.length ? Array.from({ length: count - serials.length }, (_, index) => model.lastSerial + index + 1) : []
    const removed = new Set(serials.filter((serial) => impact.removed.includes(serialLabel(model.serialPrefix, model.code, serial))))
    const nextSerials = [...serials.filter((serial) => !removed.has(serial)), ...added]
    const at = new Date().toISOString()
    const next: MachineRecord = { ...order, serials: nextSerials, revision: (order.revision ?? 0) + 1, updatedAt: at }
    const models = (state.models ?? []).map((item) => item.code === model.code && added.length ? { ...item, lastSerial: model.lastSerial + added.length } : item)
    const changes = [{ field: 'Machines', before: `${serials.length} (${serialNames(model.serialPrefix, model.code, serials)})`, after: `${nextSerials.length} (${serialNames(model.serialPrefix, model.code, nextSerials)})` }]
    const event = { id: randomUUID(), projectId: order.projectId, machineCode: key, actor: auth.displayName, role: 'Director', at, reason: why || 'Machines changed', changes }
    await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, 'Director', event.reason, JSON.stringify({ machineCode: key, changes }), at])
    if (order.status === 'Active') await notify(client, handoffs.machinesChanged(next, serials.length, nextSerials.length, impact.parts.filter((part) => part.short > 0).length, auth.displayName))
    // STD parts follow too: an unsent line takes the new quantity; sent POs never change, and pieces they no longer
    // cover go on the part's line still to order (partial ordering).
    const stdLines = followStdNeed(state.stdLines ?? [], key, nextSerials.length)
    // MFG parts with pieces on order follow at once: more pieces go on the list to order; sent orders never change.
    const parts = state.parts.map((part) => part.machineCode === key && part.kind === 'MFG' ? followRequired({ ...part, units: nextSerials.length }, part) : part)
    const updated: WorkflowState = { ...state, models, machines: state.machines.map((item) => item.code === key ? next : item), parts, stdLines, audit: [event, ...state.audit] }
    return { state: updated, result: { order: next, impact } }
  })
}
