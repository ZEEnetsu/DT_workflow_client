import { describe, expect, it } from 'vitest'
import { applyCancellation } from '../../src/modules/workflow/application/cancellation.js'
import { addArrival, arrivalLots, pendingPieces, pieceLedger, voidArrival } from '../../src/modules/workflow/application/quality.js'
import { defaultVendor, type PartRecord, type VendorFlow } from '../../src/modules/workflow/application/state.js'

const actor = { id: 'ppc-1', name: 'PPC user' }
const at = '2026-11-24T06:00:00.000Z'
const part = (material?: NonNullable<VendorFlow['poTerms']>): PartRecord => ({
  id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 5,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 1,
  drawing: { id: 'drawing.pdf', name: 'drawing.pdf', type: 'PDF', attachedAt: at },
  ppc: { route: 'Vendor', vendor: { ...defaultVendor(), selectedVendorCodes: ['V1'], winningVendorCode: 'V1', orderSentAt: at, orderDate: '2026-11-24', poNumber: 'PO-26-00001', orderQty: 5, deliveryStatus: 'Ordered', ...(material ? { poTerms: material } : {}) } },
})
const flow = (value: PartRecord) => value.ppc.vendor as VendorFlow
const request = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('partial MFG arrivals', () => {
  it('hands each arrival to Quality, keeps the pending balance, and closes at the PO quantity', () => {
    const first = addArrival(part(), 2, request(1), actor, at)
    expect(flow(first).deliveryStatus).toBe('Partially received')
    expect(arrivalLots(first).map((lot) => lot.qty)).toEqual([2])
    expect(pieceLedger(first)).toMatchObject({ awaiting: 2, originalPending: 3, shortfall: 0 })
    expect(pendingPieces(first)).toBe(3)
    expect(() => addArrival(first, 4, request(2), actor, at)).toThrow('Enter 1 to 3 received pieces.')
    const full = addArrival(first, 3, request(2), actor, at)
    expect(flow(full)).toMatchObject({ deliveryStatus: 'Received', receivedDate: '2026-11-24' })
    expect(arrivalLots(full).map((lot) => lot.qty)).toEqual([2, 3])
    expect(pieceLedger(full)).toMatchObject({ awaiting: 5, originalPending: 0, shortfall: 0 })
    expect(pendingPieces(full)).toBe(0)
  })

  it('voids one uninspected arrival, but keeps an inspected lot', () => {
    const first = addArrival(part(), 2, request(1), actor, at)
    const full = addArrival(first, 3, request(2), actor, at)
    const secondId = arrivalLots(full)[1].id
    const corrected = voidArrival(full, arrivalLots(full)[0].id, actor, at, 'Wrong delivery count')
    expect(flow(corrected).deliveryStatus).toBe('Partially received')
    expect(pendingPieces(corrected)).toBe(2)
    expect(arrivalLots(corrected).map((lot) => lot.qty)).toEqual([3])
    const inspected = { ...corrected, quality: { ...corrected.quality!, lots: corrected.quality!.lots.map((lot) => lot.id === secondId ? { ...lot, verdict: { counts: { ok: 3, rework: 0, reject: 0 }, findings: {}, at, by: 'Quality', byId: 'q' } } : lot) } }
    expect(() => voidArrival(inspected, secondId, actor, at, 'Wrong count')).toThrow('Quality already inspected')
  })

  it('allows a blank actual return when zero was expected, but requires a positive expected return', () => {
    const supplied = part({ instruction: 'Return leftovers', material: { source: 'house', specification: 'EN8', quantity: 10, unit: 'kg', expectedReturn: 0 } })
    const first = addArrival(supplied, 2, request(1), actor, at)
    expect(flow(addArrival(first, 3, request(2), actor, at)).deliveryStatus).toBe('Received')
    expect(flow(addArrival(first, 3, request(2), actor, at, 0))).toMatchObject({ deliveryStatus: 'Received', returnedMaterialQty: 0 })
    const positive = part({ instruction: 'Return leftovers', material: { source: 'house', specification: 'EN8', quantity: 10, unit: 'kg', expectedReturn: 2 } })
    expect(() => addArrival(positive, 5, request(4), actor, at)).toThrow('Record the expected leftover material return')
    expect(flow(addArrival(positive, 5, request(4), actor, at, 2)).deliveryStatus).toBe('Received')
    expect(flow(addArrival(part({ instruction: 'Vendor material', material: { source: 'vendor' } }), 5, request(3), actor, at)).deliveryStatus).toBe('Received')
  })

  it('cancels only the undelivered balance and preserves arrived lots', () => {
    const first = addArrival(part(), 2, request(1), actor, at)
    const result = applyCancellation(first, { kind: 'PO', vendorCode: 'V1', reason: 'Vendor stopped supply', id: request(9) }, { id: 'director', name: 'Director' }, at)
    expect(result.archived).toMatchObject({ flow: { orderQty: 5 }, cancellation: { pendingQty: 3 } })
    expect(flow(result.part)).toMatchObject({ deliveryStatus: 'Not ordered', orderQty: 3 })
    expect(result.part.quality?.lots.filter((lot) => !lot.voidedAt).map((lot) => lot.qty)).toEqual([2])
    expect(pieceLedger(result.part)).toMatchObject({ awaiting: 2, originalPending: 3, shortfall: 0 })
  })
})
