import type { Machinist, Part } from '../../domain/types'
import { isQuickType, durationHours, hoursIssue, MAX_OPERATIONS, OPERATION_TYPES } from '../../domain/operations'
import type { MachinePlanView } from './machine-plan-api'

export interface RouteStep { id?: string; type: string; hoursPerPiece: string; machineId: string | null; machinistId: string | null }

export function moveRouteStep<T>(steps: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= steps.length || to < 0 || to >= steps.length || from === to) return [...steps]
  const next = [...steps]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

export function savedRoute(part: Part, plan: MachinePlanView | null): RouteStep[] {
  return (part.ppc.operations ?? []).map((step) => {
    const job = plan?.jobs.find((item) => item.partId === part.id && item.stepId === step.id)
    return { id: step.id, type: step.type, hoursPerPiece: step.hoursPerPiece ?? '', machineId: job?.machineId ?? null, machinistId: job?.machinistId ?? null }
  })
}

export function routeIssues(steps: readonly RouteStep[]): string[] {
  if (steps.length > MAX_OPERATIONS) return ['Choose no more than five operations.']
  return steps.flatMap((step, index) => {
    const issues: string[] = []
    if (!OPERATION_TYPES.includes(step.type as typeof OPERATION_TYPES[number])) issues.push(`OP${index + 1}: choose an operation.`)
    if (step.hoursPerPiece && hoursIssue(step.hoursPerPiece)) issues.push(`OP${index + 1}: ${hoursIssue(step.hoursPerPiece)}`)
    return issues
  })
}

export function batchHours(part: Part, step: RouteStep): number | null {
  const hours = durationHours(step.hoursPerPiece)
  return hours === undefined || hours <= 0 ? null : hours * part.quantity * (part.units ?? 1)
}

/** Prefer the shortest projected machine queue, then the least busy qualified worker. */
export function suggestOperationResources(view: MachinePlanView | null, people: Machinist[], type: string) {
  if (!view) return { machineId: null, machinistId: null }
  // A quick machine's job is never assigned to a person: whoever is free does it.
  const reservedUntil = (jobs: MachinePlanView['jobs']) => Math.max(0, ...jobs.filter((job) => job.status === 'Running' || job.status === 'Paused' || !job.blocker)
    .map((job) => job.finishMinutes ?? 0))
  const machineFree = (id: string) => view.machines.find((item) => item.id === id)?.queueClearMinutes ??
    reservedUntil(view.jobs.filter((job) => job.machineId === id && job.status !== 'Finished'))
  const machine = view.shopMachines.filter((item) => item.status === 'Active' && item.type === type)
    .sort((a, b) => machineFree(a.id) - machineFree(b.id) || a.code.localeCompare(b.code))[0]
  const loads = new Map(view.machinistLoad.map((item) => [item.id, item.jobs]))
  const nextFree = (id: string) => reservedUntil(view.jobs.filter((job) => job.machinistId === id && job.status !== 'Finished'))
  const worker = people.filter((item) => !item.removedAt && item.skills.includes(type as Machinist['skills'][number]))
    .sort((a, b) => nextFree(a.id) - nextFree(b.id) || (loads.get(a.id) ?? 0) - (loads.get(b.id) ?? 0) || a.code.localeCompare(b.code))[0]
  return { machineId: machine?.id ?? null, machinistId: isQuickType(type) ? null : worker?.id ?? null }
}
