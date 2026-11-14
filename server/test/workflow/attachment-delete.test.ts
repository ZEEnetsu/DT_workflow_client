import { describe, expect, it, vi } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: vi.fn(), getPrivate: vi.fn() }))

const at = '2026-10-01T00:00:00Z'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const step = { id: 'stp-1', name: 'plate.stp', type: 'STEP' as const, attachedAt: at }
const rfq = { selectedVendorCodes: ['V1'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [], orderDate: '', deliveryStatus: 'Not ordered' }
const copy = (id: string, machineCode: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, step, ppc: { route: 'Unassigned' }, revision: 1, ...extra,
})
/** Model 5069: order #1 Active (part a's RFQ went out), #2 Draft, #3 Completed. */
const world = (flow: Record<string, unknown> = rfq): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active' },
    { code: '5069-2', name: 'Bolt Press', status: 'Draft' },
    { code: '5069-3', name: 'Bolt Press', status: 'Completed' },
  ],
  vendors: [{ code: 'V1', name: 'Apex', email: 'apex@example.test' }],
  parts: [
    copy('a1', '5069', '5069-001-001', { ppc: { route: 'Vendor', vendor: flow } }),
    copy('b1', '5069', '5069-001-002'),
    copy('a2', '5069-2', '5069-001-001'),
    copy('b2', '5069-2', '5069-001-002'),
    copy('b3', '5069-3', '5069-001-002'),
  ],
})

async function setup(initial = world()) {
  const database = workflowPool(initial)
  const { app } = await testApp({ pool: database.pool })
  const designer = await signIn(app, 'designer')
  const workspace = async () => (await app.inject({ url: '/api/workspace', headers: designer })).json() as { designParts: (PartRecord & { sentToVendor?: string })[] }
  const remove = (id: string, query: string) => app.inject({ method: 'DELETE', url: `/api/parts/${id}/attachments?${query}`, headers: designer })
  return { app, database, workspace, remove }
}

describe('deleting a drawing or CAD file', () => {
  it('removes the file from the model part and every open order, with a reason and the current revision', async () => {
    const { app, database, workspace, remove } = await setup()
    try {
      expect((await workspace()).designParts.map((part) => [part.id, part.sentToVendor])).toEqual([['a1', 'RFQ'], ['b1', undefined]])
      expect((await remove('b1', 'type=PDF&revision=1')).json().error).toBe('Enter a reason before deleting this file.')
      expect((await remove('b1', 'type=PDF&revision=0&reason=Wrong%20drawing')).statusCode).toBe(409)
      expect((await remove('b1', 'type=IMAGE&revision=1&reason=Wrong%20drawing')).statusCode).toBe(400)
      const response = await remove('b1', 'type=PDF&revision=1&reason=Wrong%20drawing%20attached')
      expect(response.statusCode, response.body).toBe(200)
      expect(response.json()).toEqual({ revision: 2 })
      const state = database.getState()
      expect(state.designParts!.find((part) => part.id === 'b1')).toMatchObject({ revision: 2, step })
      expect(state.designParts!.find((part) => part.id === 'b1')!.drawing).toBeUndefined()
      const copies = Object.fromEntries(state.parts.filter((part) => part.designId === 'b1').map((part) => [part.machineCode, part]))
      expect(copies['5069'].drawing).toBeUndefined()
      expect(copies['5069-2'].drawing).toBeUndefined()
      // The completed order keeps what it was built with.
      expect(copies['5069-3'].drawing).toEqual(drawing)
      expect(state.audit[0]).toMatchObject({ partId: 'b1', role: 'Designer', reason: 'Wrong drawing attached', changes: [{ field: 'drawing', before: 'plate.pdf', after: '' }] })
      expect((await remove('b1', 'type=PDF&revision=2&reason=Wrong%20drawing%20attached')).json().error).toBe('5069-001-002 has no PDF to delete.')
    } finally { await app.close() }
  })

  it('keeps the PDF once an RFQ went out, but CAD files only once the purchase order did', async () => {
    const sent = await setup()
    try {
      const refused = await sent.remove('a1', 'type=PDF&revision=1&reason=Wrong%20drawing')
      expect(refused.statusCode).toBe(403)
      expect(refused.json().error).toBe('5069-001-001 was already sent to a vendor. Replace the PDF instead.')
      expect((await sent.remove('a1', 'type=STEP&revision=1&reason=Wrong%20model')).statusCode).toBe(200)
    } finally { await sent.app.close() }

    const ordered = await setup(world({ ...rfq, winningVendorCode: 'V1', orderSentAt: at, deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' }))
    try {
      const a1 = async () => (await ordered.workspace()).designParts.find((part) => part.id === 'a1')
      expect((await a1())?.sentToVendor).toBe('PO')
      const refused = await ordered.remove('a1', 'type=STEP&revision=1&reason=Wrong%20model')
      expect(refused.json().error).toBe('5069-001-001 was already sent to a vendor. Replace the STEP instead.')
      expect((await a1())?.step).toEqual(step)
    } finally { await ordered.app.close() }
  })
})
