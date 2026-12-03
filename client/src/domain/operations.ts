import type { Part, OperationStep } from './types'

/** Keep these labels in step with the server's operation-plan validator. */
export const OPERATION_TYPES = ['VMC', 'Milling M/C', 'CNC', 'Lathe', 'Surface Grinder', 'Drilling M/C', 'Welding', 'Tapping'] as const
export const MAX_OPERATIONS = 5

export const operationField = (index: number, kind: 'type' | 'hours') => `Operation ${index + 1} ${kind === 'type' ? 'machine' : 'hr/part'}`

export function hoursIssue(value: string): string | undefined {
  if (!value) return undefined
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0)
    return 'Enter positive hours with up to 2 decimal places.'
  return undefined
}

export function operationIssues(part: Part): { field: string; message: string }[] {
  const steps = part.ppc.operations ?? []
  if (part.ppc.route !== 'In-house') return steps.length ? [{ field: operationField(0, 'type'), message: 'Only in-house parts can have operations.' }] : []
  const issues: { field: string; message: string }[] = []
  if (steps.length > MAX_OPERATIONS) issues.push({ field: operationField(4, 'type'), message: 'Choose no more than five operations.' })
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
    if (steps[index]?.type !== type) steps[index] = { type: type as OperationStep['type'], hoursPerPiece: '' }
  }
  const { operations: previous, ...ppc } = part.ppc
  return { ...part, ppc: { ...ppc, ...(steps.length || previous !== undefined ? { operations: steps } : {}) } }
}

export function setOperationHours(part: Part, index: number, hoursPerPiece: string): Part {
  const steps = [...(part.ppc.operations ?? [])]
  if (!steps[index]?.type) return part
  steps[index] = { ...steps[index], hoursPerPiece }
  return { ...part, ppc: { ...part.ppc, operations: steps } }
}

export function operationTotals(part: Pick<Part, 'quantity' | 'units' | 'ppc'>) {
  const pieces = part.quantity * (part.units ?? 1)
  const steps = part.ppc.operations ?? []
  const knownHours = steps.reduce((sum, step) => sum + (step.hoursPerPiece && !hoursIssue(step.hoursPerPiece) ? Number(step.hoursPerPiece) * pieces : 0), 0)
  const missing = steps.filter((step) => step.type && (!step.hoursPerPiece || hoursIssue(step.hoursPerPiece))).length
  return { pieces, knownHours, missing, status: !steps.length ? 'Unplanned' as const : missing ? 'Needs estimate' as const : 'Estimated' as const }
}

export const formatHours = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
