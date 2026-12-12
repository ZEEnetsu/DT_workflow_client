import { queueKey, type QueuePin } from '../../../shared/domain/operation-queue-rules.js'
import { withStepIds, type OperationStep } from './operation-plan.js'
import type { PartRecord, WorkflowState } from './state.js'

/**
 * The legacy machinist plan for one batch (replaced by Machine planning): every operation of its in-house parts with
 * the machinist chosen there. It is no longer edited; it is kept in line with the parts so the machine plan can still
 * read a machinist chosen there before physical-machine assignments existed (machine-plan.ts).
 */
export interface QueueItem { partId: string; stepId: string; pin?: QueuePin; machinistId?: string }
export interface OperationQueue { revision: number; items: QueueItem[] }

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

