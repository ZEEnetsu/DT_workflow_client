import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { moveTo, pinTo, queueKey, type QueueEntry, type QueuePin } from '../../../shared/domain/operation-queue-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { withStepIds, type OperationStep } from './operation-plan.js'
import { assertOrderActive, withLockedState, type MachinistRecord, type PartRecord, type WorkflowState } from './state.js'

/**
 * PPC's machinist plan for one batch: every operation of its in-house parts, in working order, each with the
 * machinist who does it. Kept apart from the parts, so planning here never bumps a part's revision.
 */
export interface QueueItem { partId: string; stepId: string; pin?: QueuePin; machinistId?: string }
export interface OperationQueue { revision: number; items: QueueItem[] }
export type QueueAction =
  | { action: 'move'; key: string; to: number; revision: number }
  | { action: 'pin'; key: string; pin: QueuePin | null; revision: number }
  | { action: 'assign'; key: string; machinistId: string | null; revision: number }

/** A part's saved operations (the stored plan is untyped). */
export const stepsOf = (part: PartRecord): OperationStep[] => Array.isArray(part.ppc.operations) ? part.ppc.operations as OperationStep[] : []
/** Parts whose operations PPC sequences: in-house MFG parts with a drawing and a route. */
const sequenced = (part: PartRecord) => part.kind === 'MFG' && !!part.drawing && part.ppc.route === 'In-house' && stepsOf(part).length > 0

/** Only the fields that are set, so a stored item compares the same however it was built. */
const tidy = ({ partId, stepId, pin, machinistId }: QueueItem): QueueItem => ({ partId, stepId, ...(pin === 'top' || pin === 'bottom' ? { pin } : {}), ...(machinistId ? { machinistId } : {}) })

/**
 * The batch's list brought in line with its parts:
 * - operations still on an in-house part keep their place, pin and machinist (a machinist since deleted, or one
 *   without the operation's skill now, is kept and shown for PPC to check);
 * - new operations join at the end of the unpinned rows in sheet order, or at the very end pinned to the bottom
 *   when their part's earlier operation is pinned there;
 * - removed operations, and parts routed away, leave;
 * - pins are grouped at the ends and each part's operations kept in route order.
 */
function reconcile(queue: OperationQueue | undefined, parts: readonly PartRecord[]): OperationQueue | undefined {
  const steps = new Map<string, { partId: string; stepId: string; index: number }>()
  for (const part of parts) stepsOf(part).forEach((step, index) => steps.set(queueKey(part.id, step.id), { partId: part.id, stepId: step.id, index }))
  if (!queue && !steps.size) return undefined
  const seen = new Set<string>()
  let items = (queue?.items ?? []).filter((item) => {
    const key = queueKey(item.partId, item.stepId)
    if (!steps.has(key) || seen.has(key)) return false
    seen.add(key)
    return true
  }).map(tidy)
  for (const [key, step] of steps) {
    if (seen.has(key)) continue
    const afterBottom = items.some((item) => item.partId === step.partId && item.pin === 'bottom')
    const fresh: QueueItem = { partId: step.partId, stepId: step.stepId, ...(afterBottom ? { pin: 'bottom' as const } : {}) }
    const firstBottom = items.findIndex((item) => item.pin === 'bottom')
    if (afterBottom || firstBottom < 0) items.push(fresh)
    else items.splice(firstBottom, 0, fresh)
  }
  // Pins at the ends, then each part's operations in route order across the places they hold (pins stay with the place).
  items = [...items.filter((item) => item.pin === 'top'), ...items.filter((item) => !item.pin), ...items.filter((item) => item.pin === 'bottom')]
  const indexOf = (item: QueueItem) => steps.get(queueKey(item.partId, item.stepId))!.index
  const byPart = new Map<string, number[]>()
  items.forEach((item, at) => byPart.set(item.partId, [...byPart.get(item.partId) ?? [], at]))
  const ordered = [...items]
  for (const places of byPart.values()) {
    const sorted = places.map((at) => items[at]).sort((a, b) => indexOf(a) - indexOf(b))
    places.forEach((at, n) => { ordered[at] = tidy({ ...sorted[n], pin: items[at].pin }) })
  }
  if (queue && JSON.stringify(ordered) === JSON.stringify(queue.items)) return queue
  return { revision: queue?.revision ?? 0, items: ordered }
}

/**
 * Gives every operation an id and every batch with operations its machinist plan, in line with its parts.
 * Deterministic and returns the same state when nothing changes, so it runs on every read and write.
 */
export function normalizeOperationQueues(state: WorkflowState): WorkflowState {
  let partsChanged = false
  const parts = state.parts.map((part) => {
    const steps = stepsOf(part)
    if (!steps.length) return part
    const named = withStepIds(steps as (Omit<OperationStep, 'id'> & { id?: string })[])
    if (named === steps) return part
    partsChanged = true
    return { ...part, ppc: { ...part.ppc, operations: named } }
  })
  const byBatch = new Map<string, PartRecord[]>()
  for (const part of parts) if (sequenced(part)) byBatch.set(part.machineCode, [...byBatch.get(part.machineCode) ?? [], part])
  const stored = state.operationQueues ?? {}
  const queues: Record<string, OperationQueue> = {}
  let queuesChanged = false
  for (const code of new Set([...Object.keys(stored), ...byBatch.keys()])) {
    const queue = reconcile(stored[code], byBatch.get(code) ?? [])
    if (queue) queues[code] = queue
    if (queue !== stored[code]) queuesChanged = true
  }
  if (!partsChanged && !queuesChanged) return state
  return { ...state, ...(partsChanged ? { parts } : {}), ...(queuesChanged ? { operationQueues: queues } : {}) }
}

interface Row extends QueueEntry { item: QueueItem; part: PartRecord; step: OperationStep }

/** The batch's plan joined with its parts, in order. */
export function queueRows(state: WorkflowState, code: string): Row[] {
  const parts = new Map(state.parts.map((part) => [part.id, part]))
  return (state.operationQueues?.[code]?.items ?? []).flatMap((item): Row[] => {
    const part = parts.get(item.partId)
    const index = part ? stepsOf(part).findIndex((step) => step.id === item.stepId) : -1
    if (!part || index < 0) return []
    return [{ key: queueKey(item.partId, item.stepId), partId: item.partId, index, ...(item.pin ? { pin: item.pin } : {}), item, part, step: stepsOf(part!)[index] }]
  })
}

const pinLabel = (pin: QueuePin | null | undefined) => pin === 'top' ? 'Top' : pin === 'bottom' ? 'Bottom' : 'None'
const personLabel = (person: MachinistRecord | undefined, id: string | undefined) => !id ? 'Unassigned' : person ? `${person.name} (${person.code})` : 'Unknown machinist'

/**
 * One change to a batch's machinist plan, saved at once: move an operation, pin or unpin it, or choose its
 * machinist. Each is checked against the plan's rules and recorded in the part's history.
 */
export async function changeOperationQueue(pool: pg.Pool, auth: AuthContext, code: string, input: QueueAction) {
  return withLockedState(pool, async (state, _, client) => {
    assertOrderActive(state, code)
    const queue = state.operationQueues?.[code] ?? { revision: 0, items: [] }
    if (input.revision !== queue.revision) throw new DomainError('conflict', 'The operation plan changed after you opened it. The list has been refreshed; try again.')
    const rows = queueRows(state, code)
    const row = rows.find((item) => item.key === input.key)
    if (!row) throw new DomainError('not_found', 'This operation is no longer in the plan. Refresh the list.')
    const label = `Operation ${row.index + 1}`
    const from = rows.indexOf(row) + 1
    let next: Row[] = rows
    const changes: { field: string; before: string; after: string }[] = []
    if (input.action === 'move' || input.action === 'pin') {
      const result = input.action === 'move' ? moveTo(rows, input.key, input.to) : pinTo(rows, input.key, input.pin)
      if (result.issue) throw new DomainError('invalid', `${row.part.partNo} ${row.step.type}: ${result.issue}`)
      next = result.entries!.map((entry) => ({ ...entry, item: { ...entry.item, pin: entry.pin } }))
      if (input.action === 'pin') changes.push({ field: `${label} pin`, before: pinLabel(row.pin), after: pinLabel(input.pin) })
      const to = next.findIndex((entry) => entry.key === input.key) + 1
      if (to !== from) changes.push({ field: `${label} order`, before: `#${from}`, after: `#${to}` })
    } else {
      const machinists = state.machinists ?? []
      const current = row.item.machinistId
      if ((input.machinistId ?? undefined) === current) throw new DomainError('invalid', 'Nothing changed.')
      const person = input.machinistId ? machinists.find((item) => item.id === input.machinistId) : undefined
      if (input.machinistId && (!person || person.removedAt)) throw new DomainError('invalid', 'Choose an active machinist from the directory.')
      if (person && !person.skills.includes(row.step.type)) throw new DomainError('invalid', `${person.name} has no ${row.step.type} skill. Add it in the machinist directory first.`)
      next = rows.map((entry) => entry.key === input.key ? { ...entry, item: { ...entry.item, machinistId: input.machinistId ?? undefined } } : entry)
      changes.push({ field: `${label} machinist`, before: personLabel(machinists.find((item) => item.id === current), current), after: personLabel(person, input.machinistId ?? undefined) })
    }
    const updated: OperationQueue = { revision: queue.revision + 1, items: next.map((entry) => tidy(entry.item)) }
    const at = new Date().toISOString()
    const event = { id: randomUUID(), partId: row.partId, queue: code, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason: '', changes }
    await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, event.role, '', JSON.stringify(changes), at])
    return { state: { ...state, operationQueues: { ...state.operationQueues, [code]: updated }, audit: [event, ...state.audit] }, result: { queue: updated } }
  })
}
