import { DomainError } from '../../../shared/domain/errors.js'
import { machinePlan, type MachinePlanView } from './machine-plan.js'
import { assertWorkable } from './order-status.js'
import type { MachineJobRecord, WorkflowState } from './state.js'

export interface JobAssignment { stepId: string; machineId: string | null; machinistId: string | null }

/** A machine change joins that machine's waiting queue as a new arrival. */
export function queueArrival(old: MachineJobRecord | undefined, machineId: string | null, at: string) {
  return machineId ? old?.machineId === machineId ? old.queuedAt : at : undefined
}

/**
 * Validate a part's complete assignment set against its saved route, then update jobs in one workflow transaction.
 * `plan` is the plan of `state`, computed once by the caller for every part of a save. Returns the operations
 * (1-based) whose machine or machinist changed. Only an Active order's assignments change.
 */
export function applyPartAssignments(state: WorkflowState, partId: string, assignments: JobAssignment[], actor: string, machineJobs: Record<string, MachineJobRecord>, plan: MachinePlanView = machinePlan(state)): number[] {
  const at = new Date().toISOString()
  const known = plan.jobs.filter((job) => job.partId === partId)
  if (!known.length || assignments.length !== known.length || new Set(assignments.map((item) => item.stepId)).size !== known.length)
    throw new DomainError('invalid', 'Review every saved operation for this part before assigning.')
  const changed: number[] = []
  for (const given of assignments) {
    const job = known.find((candidate) => candidate.stepId === given.stepId)
    if (!job) throw new DomainError('invalid', 'Operation changed. Refresh the route.')
    // A quick machine's job is never assigned to a person: whoever is free does it.
    const item = job.quick ? { ...given, machinistId: null } : given
    const key = job.key, old = machineJobs[key]
    if ((job.machineId ?? null) === item.machineId && (job.machinistId ?? null) === item.machinistId) continue
    if (old && old.status !== 'Queued' && old.status !== 'Stopped')
      throw new DomainError('conflict', `OP ${job.index + 1} is active or finished; stop it before changing assignment.`)
    const order = state.machines.find((entry) => entry.code === job.orderCode)
    if (!order) throw new DomainError('not_found', 'Order not found.')
    assertWorkable(order, 'assigned')
    if (item.machineId) {
      const machine = (state.shopMachines ?? []).find((entry) => entry.id === item.machineId && entry.status === 'Active')
      if (!machine || machine.type !== job.type) throw new DomainError('invalid', `OP ${job.index + 1} needs an active ${job.type} machine.`)
    }
    if (item.machinistId) {
      const person = (state.machinists ?? []).find((entry) => entry.id === item.machinistId && !entry.removedAt)
      if (!person || !person.skills.includes(job.type)) throw new DomainError('invalid', `OP ${job.index + 1} needs a machinist skilled in ${job.type}.`)
    }
    machineJobs[key] = { ...old, machineId: item.machineId ?? undefined, machinistId: item.machinistId ?? undefined,
      queuedAt: queueArrival(old, item.machineId, at),
      status: old?.status ?? 'Queued', completedPieces: old?.completedPieces ?? 0, actualSeconds: old?.actualSeconds ?? 0,
      updatedAt: at, updatedBy: actor }
    changed.push(job.index + 1)
  }
  return changed
}
