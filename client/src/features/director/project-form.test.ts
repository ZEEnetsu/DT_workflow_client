import { describe, expect, it } from 'vitest'
import { serialRange, suggestPrefix } from '../../domain/orders'
import type { ModelInfo, Project } from './api'
import { emptyProjectFields, fieldsOf, validateProject } from './project-form'
import { todayIst } from '../../domain/input-rules'

/** A day `days` after today in India. */
const ahead = (days: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

const models: ModelInfo[] = [
  { code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', lastSerial: 5, nextOrderNo: 3, prefixLocked: true, parts: 12, orders: [] },
  { code: '5070', name: 'Rotary Indexing Station', serialPrefix: 'RIS', lastSerial: 1, nextOrderNo: 2, prefixLocked: false, parts: 0, orders: [] },
]

describe('model and order fields', () => {
  it('checks a new model: unused code, a name, a valid prefix no other model has, and 1 to 99 machines', () => {
    const fields = { ...emptyProjectFields(), code: '5069', name: '', serialPrefix: 'RIS', machineCount: 0 }
    expect(validateProject(fields, false, { models })).toEqual({ code: 'This model code is already in use.', name: 'Model name is required.', serialPrefix: 'Another model already uses this prefix.', machineCount: 'Machine count must be from 1 to 99.' })
    expect(validateProject({ ...fields, code: '6100', name: 'Bracket press', serialPrefix: '9X', machineCount: 3 }, false, { models })).toEqual({ serialPrefix: 'Use 2 to 6 letters or digits for the serial prefix, starting with a letter.' })
    expect(validateProject({ ...fields, code: '6100', name: 'Bracket press', serialPrefix: 'BKP', machineCount: 3 }, false, { models })).toEqual({})
  })

  it('takes an existing model from the list, and a copy needs the model to copy', () => {
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing' }, false, { models })).toEqual({ code: 'Choose the model this order builds.' })
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing', code: '9999' }, false, { models })).toEqual({ code: 'Choose a model from the list.' })
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'existing', code: '5069', name: 'Bolt Press Machine' }, false, { models })).toEqual({})
    expect(validateProject({ ...emptyProjectFields(), modelMode: 'copy', code: '5081', name: 'Bolt press XL' }, false, { models })).toEqual({ copyFrom: 'Choose the model to copy.' })
  })

  it('edits an order with its model’s code, name and prefix, and lets the model keep its own prefix', () => {
    const order: Project = { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt Press Machine', status: 'Active', revision: 3, codeLocked: true, serialPrefix: 'BPM', machineCount: 3, machineNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'] }
    const fields = fieldsOf(order)
    expect(fields).toMatchObject({ code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', machineCount: 3 })
    expect(validateProject(fields, false, { models, existing: order })).toEqual({})
  })

  it('shows the server message for each field before saving', () => {
    const order = { ...emptyProjectFields(), code: '6100', name: 'Bracket press', expectedDeliveryDate: ahead(30), estimatedBudget: '500000',
      client: { name: 'Alex Rao', company: 'Acme', email: 'alex@acme.test', phone: '+91 98765 43210', gst: '27AAPFU0939F1ZV', address: 'Plot 4\nMIDC Pune' } }
    expect(validateProject(order, true)).toEqual({})
    const check = (patch: Partial<typeof order>) => validateProject({ ...order, ...patch }, false)
    const client = (patch: Partial<typeof order.client>) => check({ client: { ...order.client, ...patch } })
    expect(check({ code: '0000' })).toEqual({ code: 'Model code must be four digits, from 0001 to 9999.' })
    expect(check({ name: 'B' })).toEqual({ name: 'Model name needs at least 2 characters.' })
    expect(check({ name: 'Bracket\u200bpress' })).toEqual({ name: 'Model name contains hidden characters. Retype it.' })
    expect(check({ machineCount: 2.5 })).toEqual({ machineCount: 'Machine count must be a whole number.' })
    expect(check({ expectedDeliveryDate: '2027-02-30' })).toEqual({ expectedDeliveryDate: 'Expected delivery date must be a real date.' })
    expect(check({ expectedDeliveryDate: ahead(-1) })).toEqual({ expectedDeliveryDate: 'Expected delivery date cannot be in the past.' })
    expect(check({ expectedDeliveryDate: ahead(4 * 366) })).toEqual({ expectedDeliveryDate: 'Expected delivery date is more than three years ahead.' })
    expect(check({ estimatedBudget: '0' })).toEqual({ estimatedBudget: 'Estimated budget must be more than zero.' })
    expect(check({ estimatedBudget: '1,00,000' })).toEqual({ estimatedBudget: 'Enter the estimated budget as a number with up to two decimals, like 1250.50.' })
    expect(client({ name: 'A' })).toEqual({ clientName: 'Client name needs at least 2 characters.' })
    expect(client({ company: '---' })).toEqual({ company: 'Company name needs letters or digits.' })
    expect(client({ email: 'alex@acme' })).toEqual({ email: 'Enter a valid email address, like name@company.com.' })
    expect(client({ phone: '98765' })).toEqual({ phone: 'Enter a valid phone number (7 to 15 digits).' })
    expect(client({ gst: '27AAPFU0939F1ZX' })).toEqual({ gst: 'This GST number fails its check character. Check it for typing mistakes.' })
    expect(client({ address: 'a'.repeat(601) })).toEqual({ address: 'Address can be at most 600 characters.' })
    // A blank client name waits for publishing; spaces alone are blank.
    expect(client({ name: '   ' })).toEqual({})
    expect(validateProject({ ...order, client: { ...order.client, name: '   ' } }, true)).toEqual({ clientName: 'Required before publishing.' })
  })

  it('checks a saved delivery date as due only once it changes, so an order saved long ago still saves', () => {
    const order: Project = { code: '5069', modelCode: '5069', name: 'Bolt Press Machine', status: 'Active', revision: 3, codeLocked: true, serialPrefix: 'BPM', expectedDeliveryDate: '2025-01-15', estimatedBudget: '900000', client: { name: 'Alex Rao', company: '', email: 'alex@acme.test', phone: '', gst: '', address: '' } }
    const fields = fieldsOf(order)
    expect(validateProject(fields, true, { models, existing: order })).toEqual({})
    expect(validateProject({ ...fields, expectedDeliveryDate: '2025-02-01' }, true, { models, existing: order })).toEqual({ expectedDeliveryDate: 'Expected delivery date cannot be in the past.' })
    expect(validateProject({ ...fields, expectedDeliveryDate: ahead(10) }, true, { models, existing: order })).toEqual({})
  })

  it('suggests prefixes from the name and names a run of serials', () => {
    expect(suggestPrefix('Bolt Press Machine', new Set())).toBe('BPM')
    expect(suggestPrefix('Bolt Press Machine', new Set(['BPM']))).toBe('BPM2')
    expect(suggestPrefix('Conveyor', new Set())).toBe('CON')
    expect(serialRange('BPM', '5069', [6, 7, 8])).toBe('6-BPM5069 – 8-BPM5069')
    expect(serialRange('BPM', '5069', [1, 3])).toBe('1-BPM5069, 3-BPM5069')
    expect(serialRange('BPM2', '6100', [1])).toBe('1-BPM26100')
  })
})
