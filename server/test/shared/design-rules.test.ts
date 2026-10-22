import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { assemblyConflict, assemblyConflicts, cleanDesign, designIssues, partNoIssue, priorityOf, quantityIssue, type DesignFields } from '../../src/shared/domain/design-rules.js'

const part: DesignFields = { kind: 'MFG', partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Main frame', priority: 'High', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '' }

describe('design rules', () => {
  it('is the same file the client checks with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/design-rules.ts')).toBe(read('../../src/shared/domain/design-rules.ts'))
  })

  it('checks part numbers against the model', () => {
    expect(partNoIssue('5069-001-001', '5069')).toBeUndefined()
    expect(partNoIssue(' 5069-001-001 ', '5069')).toBeUndefined()
    expect(partNoIssue('', '5069')).toBe('Part no. is required.')
    expect(partNoIssue('5069-1-1', '5069')).toBe('Use the 5069-001-001 format (model–assembly–part).')
    expect(partNoIssue('5070-001-001', '5069')).toBe('Part number must start with 5069, the selected model.')
    expect(partNoIssue('5069-001-001​', '5069')).toBe('Part no. contains hidden characters. Retype it.')
  })

  it('takes priorities in any letter case and whole quantities up to 1,00,000', () => {
    expect(priorityOf(' urgent ')).toBe('Urgent')
    expect(priorityOf('NORMAL')).toBe('Normal')
    expect(priorityOf('Low')).toBeUndefined()
    expect(quantityIssue(100_000)).toBeUndefined()
    expect(quantityIssue(0)).toBe('Quantity must be from 1 to 1,00,000.')
    expect(quantityIssue(100_001)).toBe('Quantity must be from 1 to 1,00,000.')
    expect(quantityIssue(1.5)).toBe('Quantity must be a whole number.')
    expect(quantityIssue('3')).toBe('Quantity must be a whole number.')
  })

  it('reports one issue per field, only for the fields asked, and skips MFG details on STD parts', () => {
    expect(designIssues(part, '5069')).toEqual([])
    const long = { ...part, partName: 'x'.repeat(121), assemblyName: 'y'.repeat(81), material: '', hardening: 'h'.repeat(81), quantity: 0, priority: 'Low' }
    expect(designIssues(long, '5069')).toEqual([
      { key: 'priority', message: 'Choose Urgent, High or Normal.' },
      { key: 'quantity', message: 'Quantity must be from 1 to 1,00,000.' },
      { key: 'partName', message: 'Part name can be at most 120 characters.' },
      { key: 'assemblyName', message: 'Assembly name can be at most 80 characters.' },
      { key: 'material', message: 'Material is required.' },
      { key: 'hardening', message: 'Hardening can be at most 80 characters.' },
    ])
    expect(designIssues(long, '5069', ['partName'])).toEqual([{ key: 'partName', message: 'Part name can be at most 120 characters.' }])
    expect(designIssues({ ...part, kind: 'STD', hardening: 'h'.repeat(81) }, '5069')).toEqual([])
  })

  it('stores design fields cleaned', () => {
    expect(cleanDesign({ ...part, partNo: ' 5069-001-001', partName: '  Base   plate ', priority: 'urgent', hardening: ' 45  HRC ' })).toMatchObject({ partNo: '5069-001-001', partName: 'Base plate', priority: 'Urgent', hardening: '45 HRC' })
    expect(cleanDesign({ ...part, kind: 'STD', hardening: '45 HRC' }).hardening).toBe('')
  })

  it('keeps one name per assembly number and one number per name, across lists', () => {
    const saved = [{ partNo: '5069-001-001', assemblyName: 'Main frame' }, { partNo: '5069-002-001', assemblyName: 'Press head' }]
    expect(assemblyConflict({ partNo: '5069-001-002', assemblyName: ' main  FRAME ' }, saved)).toBeUndefined()
    expect(assemblyConflict({ partNo: '5069-001-002', assemblyName: 'Frame' }, saved)).toEqual({ key: 'assemblyName', message: 'Assembly 001 is "Main frame" (5069-001-001). Every part of an assembly takes the same name.' })
    expect(assemblyConflict({ partNo: '5069-003-001', assemblyName: 'Press head' }, saved)).toEqual({ key: 'partNo', message: '"Press head" already uses assembly number 002 (5069-002-001).' })
    // Within one list, both rows of a clash are reported.
    const rows = [{ partNo: '5069-004-001', assemblyName: 'Guard' }, { partNo: '5069-004-002', assemblyName: 'Cover' }, { partNo: '5069-005-001', assemblyName: 'Base' }]
    const found = assemblyConflicts(rows, saved)
    expect([...found.keys()]).toEqual(rows.slice(0, 2))
  })
})
