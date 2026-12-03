import { DomainError } from '../../../shared/domain/errors.js'

/** Keep these labels in step with client/src/domain/operations.ts. */
export const OPERATION_TYPES = ['VMC', 'Milling M/C', 'CNC', 'Lathe', 'Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping'] as const
export interface OperationStep { type: (typeof OPERATION_TYPES)[number]; hoursPerPiece: string }

export function validateOperations(partNo: string, value: unknown): OperationStep[] {
  if (!Array.isArray(value) || value.length > 5) throw new DomainError('invalid', `${partNo}: choose no more than five operations.`)
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new DomainError('invalid', `${partNo}: operation ${index + 1} is invalid.`)
    const step = item as Record<string, unknown>
    if (Object.keys(step).some((key) => key !== 'type' && key !== 'hoursPerPiece')) throw new DomainError('invalid', `${partNo}: operation ${index + 1} has an unknown field.`)
    if (!OPERATION_TYPES.includes(step.type as OperationStep['type'])) throw new DomainError('invalid', `${partNo}: choose a listed operation for slot ${index + 1}, without gaps.`)
    if (step.hoursPerPiece !== undefined && typeof step.hoursPerPiece !== 'string') throw new DomainError('invalid', `${partNo}: operation ${index + 1} hours must be text.`)
    const hours = (step.hoursPerPiece ?? '') as string
    if (hours && (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(hours) || !Number.isFinite(Number(hours)) || Number(hours) <= 0))
      throw new DomainError('invalid', `${partNo}: operation ${index + 1} needs positive hours with up to 2 decimal places.`)
    return { type: step.type as OperationStep['type'], hoursPerPiece: hours }
  })
}
