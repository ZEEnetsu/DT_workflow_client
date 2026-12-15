import { DomainError } from '../../../shared/domain/errors.js'

/** Keep these labels in step with client/src/domain/operations.ts. */
export const OPERATION_TYPES = ['VMC', 'Milling M/C', 'CNC', 'Lathe', 'Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping'] as const
/**
 * Quick machines: short jobs with no fixed person. Anyone free does them, they are not assigned to a machinist, and
 * the shop floor marks them done in one tap. The other machines are planned: one machinist each, timed start to finish.
 */
export const QUICK_TYPES: readonly string[] = ['Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping']
export const isQuickType = (type: string) => QUICK_TYPES.includes(type)
/** A part's in-house route has at most this many operations (OP1–OP10); keep in step with client/src/domain/operations.ts. */
export const MAX_OPERATIONS = 10
/**
 * One operation of a part's in-house route. `id` (op-1, op-2…) is the server's and stays with the operation while
 * its type or hours change, so the machinist plan keeps its place and machinist; a removed operation takes it along.
 */
export interface OperationStep { id: string; type: (typeof OPERATION_TYPES)[number]; hoursPerPiece: string }

const idNumber = (id: unknown) => Number(/^op-(\d+)$/.exec(String(id ?? ''))?.[1] ?? 0)
/** One past the largest operation id among these steps. */
export const nextStepId = (steps: readonly { id?: unknown }[]) => `op-${Math.max(0, ...steps.map((step) => idNumber(step.id))) + 1}`

/** Gives steps saved before ids existed one, in route order. Returns the same list when every step has one. */
export function withStepIds<T extends { id?: unknown }>(steps: readonly T[]): (T & { id: string })[] {
  if (steps.every((step) => typeof step.id === 'string' && step.id)) return steps as (T & { id: string })[]
  const done: { id: string }[] = []
  return steps.map((step) => {
    const id = typeof step.id === 'string' && step.id && !done.some((other) => other.id === step.id) ? step.id : nextStepId([...steps, ...done])
    done.push({ id })
    return { ...step, id }
  })
}

/**
 * Checks a submitted route. An operation keeps its id only if it is one of this part's saved operations;
 * a new one gets the next free id, past every id saved, submitted or `used` before (machine jobs and queue
 * priorities of removed operations: `retired`), so a new operation never inherits a removed one's job or queue place.
 */
export function validateOperations(partNo: string, value: unknown, stored: readonly { id?: unknown }[] = [], retired: readonly string[] = []): OperationStep[] {
  if (!Array.isArray(value) || value.length > MAX_OPERATIONS) throw new DomainError('invalid', `${partNo}: choose no more than ten operations.`)
  const known = new Set(stored.map((step) => step.id).filter((id): id is string => typeof id === 'string'))
  const used = new Set<string>()
  const steps = value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new DomainError('invalid', `${partNo}: operation ${index + 1} is invalid.`)
    const step = item as Record<string, unknown>
    if (Object.keys(step).some((key) => key !== 'type' && key !== 'hoursPerPiece' && key !== 'id')) throw new DomainError('invalid', `${partNo}: operation ${index + 1} has an unknown field.`)
    if (!OPERATION_TYPES.includes(step.type as OperationStep['type'])) throw new DomainError('invalid', `${partNo}: choose a listed operation for slot ${index + 1}, without gaps.`)
    if (step.hoursPerPiece !== undefined && typeof step.hoursPerPiece !== 'string') throw new DomainError('invalid', `${partNo}: operation ${index + 1} hours must be text.`)
    const hours = (step.hoursPerPiece ?? '') as string
    const clock = /^(0|[1-9]\d*):([0-5]\d)$/.exec(hours)
    const decimal = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(hours) ? Number(hours) : undefined
    if (hours && (!clock && decimal === undefined || clock && (!Number.isFinite(Number(clock[1])) || Number(clock[1]) === 0 && Number(clock[2]) === 0) || decimal !== undefined && (!Number.isFinite(decimal) || decimal <= 0)))
      throw new DomainError('invalid', `${partNo}: operation ${index + 1} needs positive hours:minutes, for example 1:30.`)
    if (step.id !== undefined && (typeof step.id !== 'string' || !known.has(step.id) || used.has(step.id))) throw new DomainError('invalid', `${partNo}: operation ${index + 1} is not one of this part's saved operations. Refresh the list.`)
    if (typeof step.id === 'string') used.add(step.id)
    return { id: step.id as string | undefined, type: step.type as OperationStep['type'], hoursPerPiece: hours }
  })
  const taken: { id?: unknown }[] = [...stored, ...retired.map((id) => ({ id })), ...steps]
  return steps.map((step) => {
    if (step.id) return step as OperationStep
    const id = nextStepId(taken)
    taken.push({ id })
    return { ...step, id }
  })
}
