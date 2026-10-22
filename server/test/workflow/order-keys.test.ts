import { describe, expect, it } from 'vitest'
import { assemblyLabel, compareOrderKeys, isOrderKey, modelCodeOf, orderKey, orderLabel, parseOrderKey, partNumberPattern, vendorOrderLabel } from '../../src/shared/domain/orders.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

describe('order keys', () => {
  it('keys order #1 by the model code and later orders as model-n', () => {
    expect(orderKey('5069', 1)).toBe('5069')
    expect(orderKey('5069', 2)).toBe('5069-2')
    expect(parseOrderKey('5069')).toEqual({ model: '5069', orderNo: 1 })
    expect(parseOrderKey('5069-12')).toEqual({ model: '5069', orderNo: 12 })
    expect(modelCodeOf('5069-12')).toBe('5069')
    for (const key of ['5069', '5069-2', '5069-10', '5069-999']) expect(isOrderKey(key)).toBe(true)
    // #1 has exactly one key, so 5069-1 never exists; nor do zero, leading zeros or four-digit numbers.
    for (const key of ['5069-1', '5069-0', '5069-02', '5069-1000', '506', '50690', '5069-', 'abcd', '5069-2-001']) expect(isOrderKey(key)).toBe(false)
  })

  it('labels orders for the app and for vendors, and sorts them by number', () => {
    expect(orderLabel('5069')).toBe('5069 · #1')
    expect(orderLabel('5069-2')).toBe('5069 · #2')
    expect(vendorOrderLabel('5069-2')).toBe('5069 #2')
    expect(['5070', '5069-10', '5069-2', '5069'].sort(compareOrderKeys)).toEqual(['5069', '5069-2', '5069-10', '5070'])
  })

  it('numbers parts and assemblies by the model in every order', () => {
    expect(assemblyLabel('5069-2', '001')).toBe('5069-001')
    expect(partNumberPattern('5069-2').test('5069-001-001')).toBe(true)
    expect(partNumberPattern('5069-2').test('5069-2-001-001')).toBe(false)
    expect(partNumberPattern('5069').test('5070-001-001')).toBe(false)
  })
})

describe('a later order of a model', () => {
  const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z' }
  const copy = (machineCode: string, id: string): PartRecord => ({
    id, machineCode, kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Base frame', priority: 'Normal', quantity: 2,
    material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc: { route: 'Unassigned' }, revision: 1,
  })
  const state = (): WorkflowState => ({
    ...emptyState(),
    machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5069-2', name: 'Bolt Press', status: 'Active' }],
    parts: [copy('5069', 'first'), copy('5069-2', 'second')],
  })

  it('takes PPC sheet saves on its own copy of a part number the first order also has', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const workspace = (await app.inject({ url: '/api/workspace', headers })).json() as WorkflowState
      // Newest batch first: without dates, the higher order number leads.
      expect(workspace.machines.map((machine) => machine.code)).toEqual(['5069-2', '5069'])
      const part = workspace.parts.find((item) => item.id === 'second')!
      const response = await app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', reason: '', parts: [{ ...part, ppc: { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } } }] } })
      expect(response.statusCode).toBe(200)
      const saved = database.getState().parts
      expect(saved.find((item) => item.id === 'second')?.ppc.route).toBe('In-house')
      expect(saved.find((item) => item.id === 'first')?.ppc.route).toBe('Unassigned')
    } finally { await app.close() }
  })

  it('lists its assemblies on the Assembly board after the first order, labelled by the model', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const board = (await app.inject({ url: '/api/assembly/board', headers: await signIn(app, 'assembly') })).json() as { machines: { code: string }[]; assemblies: { machineCode: string; code: string }[] }
      expect(board.machines.map((machine) => machine.code)).toEqual(['5069-2', '5069'])
      expect(board.assemblies.map((assembly) => `${assembly.machineCode}:${assembly.code}`)).toEqual(['5069-2:001', '5069:001'])
    } finally { await app.close() }
  })
})
