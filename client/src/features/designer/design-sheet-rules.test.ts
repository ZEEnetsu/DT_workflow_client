import { describe, expect, it } from 'vitest'
import type { Part } from '../../domain/types'
import { designSheetIssues } from './design-sheet-rules'

const part = (id: string, partNo: string, assemblyName: string, extra: Partial<Part> = {}): Part => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName: 'Plate', assemblyName, priority: 'Normal', quantity: 1, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 1, ...extra,
})
const saved = [part('a', '5069-001-001', 'Frame'), part('b', '5069-001-002', 'Frame'), part('c', '5069-002-001', 'Guard', { kind: 'STD' })]
const withEdit = (edited: Part) => saved.map((item) => item.id === edited.id ? edited : item)

describe('Designer sheet rules', () => {
  it('checks only the fields a row changes, with the server\'s messages', () => {
    const legacy = { ...saved[0], drawnBy: 'x'.repeat(90) }
    expect(designSheetIssues({ ...legacy, quantity: 3 }, legacy, saved)).toEqual([])
    expect(designSheetIssues({ ...legacy, partName: 'y'.repeat(121), quantity: 100_001 }, legacy, saved)).toEqual([
      { field: 'Part name', message: 'Part name can be at most 120 characters.' },
      { field: 'Required quantity', message: 'Quantity must be from 1 to 1,00,000.' },
    ])
    expect(designSheetIssues({ ...saved[0], partNo: '5070-001-001' }, saved[0], saved)).toEqual([{ field: 'Part number', message: 'Part number must start with 5069, the selected model.' }])
  })

  it('keeps one assembly name per number across the MFG and STD lists, counting the other pending edits', () => {
    const renamed = { ...saved[0], assemblyName: 'Base' }
    expect(designSheetIssues(renamed, saved[0], withEdit(renamed))).toEqual([{ field: 'Assembly', message: 'Assembly 001 is "Frame" (5069-001-002). Every part of an assembly takes the same name.' }])
    // The whole assembly renamed in one save is consistent.
    const both = withEdit(renamed).map((item) => item.id === 'b' ? { ...item, assemblyName: 'Base' } : item)
    expect(designSheetIssues(renamed, saved[0], both)).toEqual([])
    const moved = { ...saved[1], partNo: '5069-002-005' }
    expect(designSheetIssues(moved, saved[1], withEdit(moved))).toEqual([{ field: 'Assembly', message: 'Assembly 002 is "Guard" (5069-002-001). Every part of an assembly takes the same name.' }])
    expect(designSheetIssues({ ...moved, assemblyName: 'guard' }, saved[1], withEdit(moved))).toEqual([])
  })
})
