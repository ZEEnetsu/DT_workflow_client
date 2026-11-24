import { describe, expect, it } from 'vitest'
import { validatePlanning, type PartRecord, type VendorFlow } from '../../src/modules/workflow/application/state.js'

const vendor = { code: 'VEN-001', name: 'Supplier', email: 'supplier@example.test' }
const part = (material?: VendorFlow['poTerms']): PartRecord => ({
  id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame',
  priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 1,
  ppc: { route: 'Vendor', vendor: {
    selectedVendorCodes: ['VEN-001'], rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' },
    quotes: [{ vendorCode: 'VEN-001', price: '100', expectedDate: '2026-12-01' }], winningVendorCode: 'VEN-001',
    orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', deliveryStatus: 'Ordered',
    ...(material ? { poTerms: material } : {}),
  } },
})

const change = (before: PartRecord, deliveryStatus: 'Ordered' | 'Received', returnedMaterialQty?: number): PartRecord => ({
  ...before, ppc: { route: 'Vendor', vendor: { ...before.ppc.vendor!, deliveryStatus, ...(returnedMaterialQty !== undefined ? { returnedMaterialQty } : {}) } },
})

describe('purchase order leftover material', () => {
  const house = { instruction: 'Return the leftover.', material: { source: 'house' as const, specification: 'EN8', quantity: 10, unit: 'kg' as const, expectedReturn: 2 } }
  it('requires the cumulative expected return before Received and accepts equal or greater amounts', () => {
    const before = part(house)
    expect(() => validatePlanning(before, change(before, 'Received', 1.9), [vendor])).toThrow('Record the expected leftover material return')
    expect(validatePlanning(before, change(before, 'Received', 2), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
    expect(validatePlanning(before, change(before, 'Received', 3), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
    expect(() => validatePlanning(before, change(before, 'Ordered', 11), [vendor])).toThrow('between zero and the supplied quantity')
  })

  it('permits a blank actual return when the PO expected zero', () => {
    const before = part({ ...house, material: { ...house.material, expectedReturn: 0 } })
    expect(validatePlanning(before, change(before, 'Received'), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
    expect(validatePlanning(before, change(before, 'Received', 0), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
  })

  it('keeps historical and vendor supplied orders free of the return gate', () => {
    const old = part()
    const supplied = part({ ...house, material: { ...house.material, source: 'vendor', expectedReturn: undefined } })
    expect(validatePlanning(old, change(old, 'Received'), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
    expect(validatePlanning(supplied, change(supplied, 'Received'), [vendor]).ppc.vendor?.deliveryStatus).toBe('Received')
  })
})
