import { describe, expect, it } from 'vitest'
import { emailFacts } from './mail'
import { activityForPart } from './model'
import { assemblyLabel, compareOrderKeys, keyFromVendorLabel, modelCodeOf, ORDER_KEY, orderLabel, orderNoLabel, partNumberPattern } from './orders'

describe('order keys', () => {
  it('labels order #1 by its model code and later orders with their number', () => {
    expect(orderLabel('5069')).toBe('5069 · #1')
    expect(orderLabel('5069-2')).toBe('5069 · #2')
    expect(orderNoLabel('5069-12')).toBe('#12')
    expect(modelCodeOf('5069-12')).toBe('5069')
    expect(ORDER_KEY.test('5069-1')).toBe(false)
    expect(['5069-10', '5070', '5069-2', '5069'].sort(compareOrderKeys)).toEqual(['5069', '5069-2', '5069-10', '5070'])
  })

  it('numbers assemblies and parts by the model in every order', () => {
    expect(assemblyLabel('5069-2', '003')).toBe('5069-003')
    expect(partNumberPattern('5069-2').test('5069-003-001')).toBe(true)
    expect(partNumberPattern('5069-2').test('5069-2-003-001')).toBe(false)
  })

  it('reads the order back from a vendor document, old Machine layout included', () => {
    expect(keyFromVendorLabel('5069 #2')).toBe('5069-2')
    expect(keyFromVendorLabel('5069 #1')).toBe('5069')
    expect(keyFromVendorLabel('5069')).toBe('5069')
    expect(keyFromVendorLabel('Bolt press')).toBeUndefined()
    expect(emailFacts({ body: 'REQUEST FOR QUOTATION Model 5069 #2\nDate: 1 October 2026 · Model: 5069 #2 · Items: 1 · Total quantity: 4\n' }).machineCode).toBe('5069-2')
    expect(emailFacts({ body: 'REQUEST FOR QUOTATION Machine 5069\nDate: 1 October 2026 · Machine: 5069 · Items: 1 · Total quantity: 4\n' }).machineCode).toBe('5069')
  })
})

describe('history of an order copy', () => {
  it('shows what the Designer and Director did to its model part, but not other orders’ planning', () => {
    const event = (id: string, partId: string, role: 'Designer' | 'Director' | 'PPC') => ({ id, partId, role, actor: 'x', at: '2026-10-01T00:00:00Z', reason: '', changes: [] })
    const state = {
      version: 3 as const, selectedMachineCode: '5069-2', machines: [], vendors: [], importedFiles: {}, emails: [],
      parts: [{ id: 'copy-2', designId: 'model-a' } as never],
      audit: [event('1', 'model-a', 'Designer'), event('2', 'model-a', 'Director'), event('3', 'model-a', 'PPC'), event('4', 'copy-2', 'PPC'), event('5', 'other', 'Designer')],
    }
    expect(activityForPart(state, 'copy-2').map((item) => item.id)).toEqual(['1', '2', '4'])
  })
})
