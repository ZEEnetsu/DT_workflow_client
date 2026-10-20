import { describe, expect, it } from 'vitest'
import { serialRange, suggestPrefix } from '../../domain/orders'
import type { ModelInfo, Project } from './api'
import { emptyProjectFields, fieldsOf, validateProject } from './project-form'

const models: ModelInfo[] = [
  { code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', lastSerial: 5, nextOrderNo: 3, prefixLocked: true, parts: 12, orders: [] },
  { code: '5070', name: 'Rotary Indexing Station', serialPrefix: 'RIS', lastSerial: 1, nextOrderNo: 2, prefixLocked: false, parts: 0, orders: [] },
]

describe('model and order fields', () => {
  it('checks a new model: unused code, a name, a valid prefix no other model has, and 1 to 99 machines', () => {
    const fields = { ...emptyProjectFields(), code: '5069', name: '', serialPrefix: 'RIS', machineCount: 0 }
    expect(validateProject(fields, false, { models })).toEqual({ code: 'This model code is already in use.', name: 'Model name is required.', serialPrefix: 'Another model already uses this prefix.', machineCount: 'Build 1 to 99 machines.' })
    expect(validateProject({ ...fields, code: '6100', name: 'Bracket press', serialPrefix: '9X', machineCount: 3 }, false, { models })).toEqual({ serialPrefix: 'Use 2 to 6 letters or digits, starting with a letter.' })
    expect(validateProject({ ...fields, code: '6100', name: 'Bracket press', serialPrefix: 'BKP', machineCount: 3 }, false, { models })).toEqual({})
  })

  it('takes an existing model from the list, and a copy needs the model to copy', () => {
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing' }, false, { models })).toEqual({ code: 'Choose the model this order builds.' })
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing', code: '9999' }, false, { models })).toEqual({ code: 'Choose a model from the list.' })
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing', code: '5069', name: 'Bolt Press Machine' }, false, { models })).toEqual({})
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'copy', code: '5081', name: 'Bolt press XL' }, false, { models })).toEqual({ copyFrom: 'Choose the model to copy.' })
  })

  it('edits an order with its model’s code, name and prefix, and lets the model keep its own prefix', () => {
    const order: Project = { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt Press Machine', status: 'Active', revision: 3, codeLocked: true, serialPrefix: 'BPM', machineCount: 3, machineNames: ['BPM003', 'BPM004', 'BPM005'] }
    const fields = fieldsOf(order)
    expect(fields).toMatchObject({ code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', machineCount: 3 })
    expect(validateProject(fields, false, { models, existing: order })).toEqual({})
  })

  it('suggests prefixes from the name and names a run of serials', () => {
    expect(suggestPrefix('Bolt Press Machine', new Set())).toBe('BPM')
    expect(suggestPrefix('Bolt Press Machine', new Set(['BPM']))).toBe('BPM2')
    expect(suggestPrefix('Conveyor', new Set())).toBe('CON')
    expect(serialRange('BPM', [6, 7, 8])).toBe('BPM006–BPM008')
    expect(serialRange('BPM', [1, 3])).toBe('BPM001, BPM003')
  })
})
