import { describe, expect, it } from 'vitest'
import { assemblyConflict, cleanDesign, designIssues, partNoIssue, priorityOf, quantityIssue } from './design-rules'

// The server's copy of this file is the same file (its test checks that); these cases pin the client build.
describe('design rules on the client', () => {
  const part = { kind: 'MFG' as const, partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Main frame', priority: 'High', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '' }

  it('runs the same checks as the server', () => {
    expect(partNoIssue('5070-001-001', '5069')).toBe('Part number must start with 5069, the selected model.')
    expect(priorityOf('urgent')).toBe('Urgent')
    expect(quantityIssue(100_001)).toBe('Quantity must be from 1 to 1,00,000.')
    expect(designIssues({ ...part, partName: 'x'.repeat(121), material: 'EN​8' }, '5069')).toEqual([
      { key: 'partName', message: 'Part name can be at most 120 characters.' },
      { key: 'material', message: 'Material contains hidden characters. Retype it.' },
    ])
    expect(cleanDesign({ ...part, partName: ' Base   plate ' }).partName).toBe('Base plate')
    expect(assemblyConflict({ partNo: '5069-001-002', assemblyName: 'Frame' }, [part])?.message).toBe('Assembly 001 is "Main frame" (5069-001-001). Every part of an assembly takes the same name.')
  })
})
