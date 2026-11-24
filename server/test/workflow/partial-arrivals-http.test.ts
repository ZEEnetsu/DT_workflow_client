import { describe, expect, it } from 'vitest'
import { pendingPieces, pieceLedger, type PartQuality } from '../../src/modules/workflow/application/quality.js'
import { defaultVendor, emptyState, type PartRecord, type VendorFlow } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const part: PartRecord = {
  id: 'arrival-part', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 5,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 1,
  drawing: { id: 'drawing.pdf', name: 'drawing.pdf', type: 'PDF', attachedAt: '2026-11-01T00:00:00Z' },
  ppc: { route: 'Vendor', vendor: { ...defaultVendor(), selectedVendorCodes: ['V1'], winningVendorCode: 'V1', orderSentAt: '2026-11-01T00:00:00Z', orderDate: '2026-11-01', poNumber: 'PO-26-00001', orderQty: 5, deliveryStatus: 'Ordered' } },
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('PPC arrival endpoints', () => {
  it('records each quantity once, rejects stale or excess entries, and voids with a reason', async () => {
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }], parts: [part] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const post = (quantity: number, revision: number, requestId: string) => app.inject({ method: 'POST', url: '/api/parts/arrival-part/arrivals', headers, payload: { quantity, revision, requestId } })
      const first = await post(2, 1, id(1))
      expect(first.statusCode, first.body).toBe(200)
      expect((await post(2, 1, id(1))).statusCode).toBe(200)
      expect((await post(3, 1, id(2))).statusCode).toBe(409)
      expect((await post(4, 2, id(2))).statusCode).toBe(400)
      const second = await post(3, 2, id(2))
      expect(second.statusCode, second.body).toBe(200)
      const delivered = database.getState().parts[0]
      expect((delivered.ppc.vendor as VendorFlow).deliveryStatus).toBe('Received')
      expect((delivered.quality as PartQuality).lots.map((lot) => lot.qty)).toEqual([2, 3])
      expect(pieceLedger(delivered)).toMatchObject({ awaiting: 5, originalPending: 0 })
      const lotId = (delivered.quality as PartQuality).lots[0].id
      const bad = await app.inject({ method: 'POST', url: `/api/parts/arrival-part/arrivals/${lotId}/void`, headers, payload: { revision: 3, reason: 'x' } })
      expect(bad.statusCode).toBe(400)
      const corrected = await app.inject({ method: 'POST', url: `/api/parts/arrival-part/arrivals/${lotId}/void`, headers, payload: { revision: 3, reason: 'Wrong delivery count' } })
      expect(corrected.statusCode, corrected.body).toBe(200)
      expect((database.getState().parts[0].ppc.vendor as VendorFlow).deliveryStatus).toBe('Partially received')
      expect(pendingPieces(database.getState().parts[0])).toBe(2)
    } finally { await app.close() }
  })
})
