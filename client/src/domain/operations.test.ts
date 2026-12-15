import { describe, expect, it } from 'vitest'
import { createSeedState } from '../data/demo'
import { changesBetween, requiresReason, validatePart } from './model'
import { formatDuration, operationIssues, operationTotals, setOperationHours, setOperationType } from './operations'

const seed = createSeedState()
const part = seed.parts.find((item) => item.id === 'mfg-01')!

describe('in-house operation plan', () => {
  it('shows all operation durations with a final hr suffix', () => {
    expect(formatDuration(1.5)).toBe('1:30 hr')
  })
  it('keeps up to ten ordered slots, allows repeated machines, and shifts later steps when one is removed', () => {
    let planned = setOperationType(part, 0, 'VMC')
    planned = setOperationHours(planned, 0, '1.25')
    planned = setOperationType(planned, 1, 'VMC')
    planned = setOperationHours(planned, 1, '0.5')
    planned = setOperationType(planned, 2, 'Welding')
    expect(planned.ppc.operations?.map((step) => step.type)).toEqual(['VMC', 'VMC', 'Welding'])
    const shifted = setOperationType(planned, 0, '')
    expect(shifted.ppc.operations).toEqual([{ type: 'VMC', hoursPerPiece: '0:30' }, { type: 'Welding', hoursPerPiece: '' }])
    expect(operationIssues(shifted)).toEqual([])
    expect(setOperationType(shifted, 0, 'Lathe').ppc.operations?.[0]).toEqual({ type: 'Lathe', hoursPerPiece: '' })
    const cleared = setOperationType(setOperationType(shifted, 1, ''), 0, '')
    expect(cleared.ppc.operations).toEqual([])
  })

  it('allows ten operations and flags an eleventh', () => {
    let planned = part
    for (let index = 0; index < 11; index++) planned = setOperationType(planned, index, 'VMC')
    expect(operationIssues(planned)).toEqual([{ field: 'Operation 10 operation', message: 'Choose no more than ten operations.' }])
    expect(operationIssues({ ...planned, ppc: { ...planned.ppc, operations: planned.ppc.operations!.slice(0, 10) } })).toEqual([])
  })

  it('calculates per-order batch hours and identifies incomplete estimates', () => {
    const planned = setOperationHours(setOperationType(setOperationHours(setOperationType({ ...part, units: 3 }, 0, 'VMC'), 0, '1.25'), 1, 'Welding'), 1, '0.5')
    expect(operationTotals(planned)).toMatchObject({ pieces: part.quantity * 3, knownHours: part.quantity * 3 * 1.75, missing: 0, status: 'Estimated' })
    const partial = setOperationType(planned, 2, 'Tapping')
    expect(operationTotals(partial)).toMatchObject({ knownHours: part.quantity * 3 * 1.75, missing: 1, status: 'Needs estimate' })
    expect(operationTotals({ ...planned, quantity: 4 }).knownHours).toBe(4 * 3 * 1.75)
  })

  it('validates gaps, machine choices and hours beside their cells', () => {
    expect(operationIssues(setOperationType(part, 2, 'CNC'))[0].field).toBe('Operation 1 operation')
    const bad = setOperationHours(setOperationType(part, 0, 'VMC'), 0, '1.234')
    expect(operationIssues(bad)).toEqual([{ field: 'Operation 1 hr/part', message: expect.stringContaining('positive hours:minutes') }])
    expect(validatePart(seed, bad)).toEqual(expect.arrayContaining([{ field: 'Operation 1 hr/part', message: expect.stringContaining('positive hours:minutes') }]))
    expect(operationIssues(setOperationHours(setOperationType(part, 0, 'VMC'), 0, '-1'))).toHaveLength(1)
  })

  it('shows per-slot history without requiring a reason for populated values', () => {
    const first = setOperationHours(setOperationType(part, 0, 'VMC'), 0, '1.25')
    expect(changesBetween(part, first).filter(requiresReason)).toEqual([])
    const changed = setOperationType(first, 0, 'CNC')
    expect(changesBetween(first, changed).map((item) => item.field)).toEqual(['Operation 1 operation', 'Operation 1 hr/part'])
    expect(changesBetween(first, changed).filter(requiresReason)).toEqual([])
  })
})
