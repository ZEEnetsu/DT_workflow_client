import { describe, expect, it } from 'vitest'
import { assertStdModelClearAllowed, clearStdModel, inspectStdModel } from '../../src/modules/workflow/application/clear-std-model.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const state = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5069', modelCode: '5069', orderNo: 1, name: 'Press', status: 'Active', serials: [1] },
    { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Press', status: 'Active', serials: [2] },
    { code: '5070', modelCode: '5070', orderNo: 1, name: 'Hydraulic press', status: 'Active', serials: [1] },
  ],
  stdCatalog: [
    { id: 'part-a', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Panel', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: '' },
    { id: 'part-b', modelCode: '5070', partNo: '5070-001-001', assemblyName: 'Panel', category: 'ELEC', description: 'Switch', modelNo: 'S1', make: '' },
  ],
  stdLines: [
    { id: 'line-a', catalogId: 'part-a', orderCode: '5069', reqQtyPerMachine: 1, inStock: 0, orderQty: 1, revision: 1, poSentAt: '2026-11-20T00:00:00Z' },
    { id: 'line-b', catalogId: 'part-a', orderCode: '5069-2', reqQtyPerMachine: 1, inStock: 0, orderQty: 1, revision: 1 },
    { id: 'line-c', catalogId: 'part-b', orderCode: '5070', reqQtyPerMachine: 1, inStock: 0, orderQty: 1, revision: 1 },
  ],
  stdImportedOrders: ['5069', '5069-2', '5070'],
  stdDispatches: [{ id: 'mail-a', lineId: 'line-a', kind: 'ORDER', vendorCode: 'V1', status: 'sent', signature: 's', to: 'vendor@example.test' }],
})

describe('model-wide STD cleanup', () => {
  it('clears every order of one model while retaining other models, catalog, and mail history', () => {
    const before = state()
    const preview = inspectStdModel(before, '5069')
    expect(preview.orders.map((order) => [order.code, order.rows])).toEqual([['5069', 1], ['5069-2', 1]])
    expect(preview.purchasingHistory).toBe(true)
    expect(() => assertStdModelClearAllowed(preview, [], false)).toThrow('STD purchasing or vendor-mail history exists.')
    expect(() => assertStdModelClearAllowed(preview, [], true)).not.toThrow()
    const after = clearStdModel(before, preview.codes)
    expect(after.stdLines?.map((line) => line.id)).toEqual(['line-c'])
    expect(after.stdImportedOrders).toEqual(['5070'])
    expect(after.stdCatalog).toEqual(before.stdCatalog)
    expect(after.stdDispatches).toEqual(before.stdDispatches)
    expect(inspectStdModel(after, '5069').orders.every((order) => order.rows === 0 && !order.imported)).toBe(true)
  })

  it('detects pending vendor mail on a target order', () => {
    const before = state()
    before.stdDispatches![0] = { ...before.stdDispatches![0], status: 'uncertain' }
    expect(inspectStdModel(before, '5069').pendingMail).toBe(true)
    expect(() => assertStdModelClearAllowed(inspectStdModel(before, '5069'), [], true)).toThrow('STD vendor mail is pending.')
    expect(() => assertStdModelClearAllowed(inspectStdModel(before, '5070'), ['prepared'], true)).toThrow('STD vendor mail is pending.')
    expect(inspectStdModel(before, '5070').pendingMail).toBe(false)
    expect(() => inspectStdModel(before, '9999')).toThrow('Machine model 9999 does not exist.')
  })
})
