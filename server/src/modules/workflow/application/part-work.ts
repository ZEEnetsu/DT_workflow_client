import { randomUUID } from 'node:crypto'
import { RECENT_WORK_EVENTS, recordedSeconds } from './machine-plan.js'
import type { MachineWorkEvent, PartRecord, WorkflowState } from './state.js'

type WorkState = Pick<WorkflowState, 'machineJobs' | 'machinePriorities' | 'operationQueues'>

/** Takes the part's operations out of every machine plan: its jobs, PPC's queue order and the older machinist plan. */
export function withoutPartWork(state: WorkflowState, part: Pick<PartRecord, 'id' | 'machineCode'>): WorkState {
  const prefix = `${part.id}/`
  const machineJobs = Object.fromEntries(Object.entries(state.machineJobs ?? {}).filter(([key]) => !key.startsWith(prefix)))
  const machinePriorities = Object.fromEntries(Object.entries(state.machinePriorities ?? {}).map(([id, value]) => [id,
    { ...value, edges: value.edges.filter((edge) => !edge.before.startsWith(prefix) && !edge.after.startsWith(prefix)) }]))
  const operationQueues = { ...state.operationQueues }
  const queue = operationQueues[part.machineCode]
  if (queue) operationQueues[part.machineCode] = { ...queue, items: queue.items.filter((item) => item.partId !== part.id) }
  return { machineJobs, machinePriorities, operationQueues }
}

/**
 * Stops and removes the part's machine work for a drawing revision. Each machine keeps the time it worked, running
 * work included, so its totals stay true after the jobs are gone.
 */
export function stopPartWork(state: WorkflowState, part: PartRecord, actor: { id: string; name: string }, reason: string, now: Date): WorkflowState {
  const prefix = `${part.id}/`
  const own = Object.entries(state.machineJobs ?? {}).filter(([key]) => key.startsWith(prefix))
  if (!own.length) return { ...state, ...withoutPartWork(state, part) }
  // Read before the jobs go: machines without a stored total count it from their jobs.
  const recorded = recordedSeconds(state)
  const worked = new Map<string, number>(), events: MachineWorkEvent[] = []
  for (const [key, work] of own) {
    if (work.status !== 'Running' || !work.startedAt) continue
    const elapsed = Math.max(0, Math.round((now.getTime() - Date.parse(work.startedAt)) / 1000))
    if (work.machineId) worked.set(work.machineId, (worked.get(work.machineId) ?? 0) + elapsed)
    events.push({ id: randomUUID(), key, action: 'Stop', at: now.toISOString(), actorId: actor.id, actor: actor.name, machineId: work.machineId ?? '', completedPieces: work.completedPieces, elapsedSeconds: elapsed, reason })
  }
  return {
    ...state, ...withoutPartWork(state, part),
    shopMachines: (state.shopMachines ?? []).map((machine) => ({ ...machine, workedSeconds: (recorded.get(machine.id) ?? 0) + (worked.get(machine.id) ?? 0) })),
    machineWorkEvents: [...events, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS),
  }
}
