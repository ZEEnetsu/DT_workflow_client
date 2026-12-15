import type { Part, OperationStep } from './types'

/** Keep these labels in step with the server's operation-plan validator. */
export const OPERATION_TYPES = ['VMC', 'Milling M/C', 'CNC', 'Lathe', 'Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping'] as const
/**
 * Quick machines: short jobs with no fixed person. Anyone free does them, they are not assigned to a machinist, and
 * the shop floor marks them done in one tap. The other machines are planned: one machinist each, timed start to finish.
 */
export const QUICK_TYPES: readonly string[] = ['Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping']
export const isQuickType = (type: string) => QUICK_TYPES.includes(type)
/** A part's in-house route has at most this many operations (OP1–OP10); keep in step with the server's operation-plan.ts. */
export const MAX_OPERATIONS = 10

export const operationField = (index: number, kind: 'type' | 'hours') => `Operation ${index + 1} ${kind === 'type' ? 'operation' : 'hr/part'}`

/** New estimates use H:MM; saved decimal-hour estimates retain their original meaning. */
export function durationHours(value: string): number | undefined {
  const clock = /^(0|[1-9]\d*):([0-5]\d)$/.exec(value)
  if (clock) return Number(clock[1]) + Number(clock[2]) / 60
  if (/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) return Number(value)
  return undefined
}

export function formatDuration(value: number): string {
  const minutes = Math.round(value * 60)
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return `${hours}:${String(remainder).padStart(2, '0')} hr`
}

export function normalizeDuration(value: string): string {
  const raw = value.trim()
  const hours = durationHours(raw)
  if (hours === undefined || hours <= 0) return raw
  const minutes = Math.round(hours * 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

export function hoursIssue(value: string): string | undefined {
  if (!value) return undefined
  const hours = durationHours(value)
  if (hours === undefined || !Number.isFinite(hours) || hours <= 0)
    return 'Enter positive hours:minutes, for example 1:30.'
  return undefined
}

export function operationIssues(part: Part): { field: string; message: string }[] {
  const steps = part.ppc.operations ?? []
  if (part.ppc.route !== 'In-house') return steps.length ? [{ field: operationField(0, 'type'), message: 'Only in-house parts can have operations.' }] : []
  const issues: { field: string; message: string }[] = []
  if (steps.length > MAX_OPERATIONS) issues.push({ field: operationField(MAX_OPERATIONS - 1, 'type'), message: 'Choose no more than ten operations.' })
  steps.forEach((step, index) => {
    if (!step.type) issues.push({ field: operationField(index, 'type'), message: 'Fill operations in order without gaps.' })
    else if (!OPERATION_TYPES.includes(step.type as typeof OPERATION_TYPES[number])) issues.push({ field: operationField(index, 'type'), message: 'Choose a listed operation.' })
    const hours = step.hoursPerPiece ?? ''
    const problem = hoursIssue(hours)
    if (problem) issues.push({ field: operationField(index, 'hours'), message: problem })
    if (!step.type && hours) issues.push({ field: operationField(index, 'hours'), message: 'Choose an operation before entering hours.' })
  })
  return issues
}

export function setOperationType(part: Part, index: number, type: string): Part {
  const steps: OperationStep[] = [...(part.ppc.operations ?? [])]
  if (!type) {
    if (index < steps.length) steps.splice(index, 1)
  } else {
    while (steps.length < index) steps.push({ type: '', hoursPerPiece: '' })
    // Editing an operation keeps its id, so its place and machinist in the plan stay.
    if (steps[index]?.type !== type) steps[index] = { ...(steps[index]?.id ? { id: steps[index].id } : {}), type: type as OperationStep['type'], hoursPerPiece: '' }
  }
  const { operations: previous, ...ppc } = part.ppc
  return { ...part, ppc: { ...ppc, ...(steps.length || previous !== undefined ? { operations: steps } : {}) } }
}

export function setOperationHours(part: Part, index: number, hoursPerPiece: string): Part {
  const steps = [...(part.ppc.operations ?? [])]
  if (!steps[index]?.type) return part
  steps[index] = { ...steps[index], hoursPerPiece: normalizeDuration(hoursPerPiece) }
  return { ...part, ppc: { ...part.ppc, operations: steps } }
}

export function operationTotals(part: Pick<Part, 'quantity' | 'units' | 'ppc'>) {
  const pieces = part.quantity * (part.units ?? 1)
  const steps = part.ppc.operations ?? []
  const knownHours = steps.reduce((sum, step) => sum + (step.hoursPerPiece && !hoursIssue(step.hoursPerPiece) ? durationHours(step.hoursPerPiece)! * pieces : 0), 0)
  const missing = steps.filter((step) => step.type && (!step.hoursPerPiece || hoursIssue(step.hoursPerPiece))).length
  return { pieces, knownHours, missing, status: !steps.length ? 'Unplanned' as const : missing ? 'Needs estimate' as const : 'Estimated' as const }
}
