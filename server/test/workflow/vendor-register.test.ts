import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { poStatusOf, rfqStatusOf, vendorRegister } from '../../src/modules/workflow/application/vendor-register.js'

const at = '2026-10-05T05:00:00.000Z'
const NOW = new Date('2026-10-12T04:30:00Z')
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const flow = (extra: Record<string, unknown> = {}) => ({
  selectedVendorCodes: ['VEN-001', 'VEN-002'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { 'VEN-001': at, 'VEN-002': '2026-10-06T05:00:00.000Z' },
  quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: '2026-11-01' }],
  orderDate: '', deliveryStatus: 'Not ordered', ...extra,
})
const ordered = (extra: Record<string, unknown> = {}) => flow({ winningVendorCode: 'VEN-001', orderSentAt: at, orderDate: '2026-10-05', poNumber: 'PO-26-00004', deliveryStatus: 'Ordered', ...extra })
const part = (id: string, ppc: PartRecord['ppc'], machineCode = '5069'): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: `5069-001-00${id}`, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc, revision: 1,
})
const world = (parts: PartRecord[], status: 'Active' | 'Completed' | 'Draft' = 'Active'): WorkflowState => ({
  ...emptyState(), vendors: [{ code: 'VEN-001', name: 'Apex Precision' }, { code: 'VEN-002', name: 'Meridian Toolcraft' }],
  machines: [{ code: '5069', name: 'Bolt Press', status, publishedAt: at }, { code: '5069-2', name: 'Draft order', status: 'Draft' }], parts,
})

describe('PO and RFQ registers', () => {
  it('lists one PO per vendor and number with its parts, and one RFQ per vendor and batch', () => {
    const register = vendorRegister(world([
      part('1', { route: 'Vendor', vendor: ordered() }),
      part('2', { route: 'Vendor', vendor: ordered({ quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: '2026-10-08' }] }) }),
      part('3', { route: 'Vendor', vendor: flow() }),
      part('4', { route: 'Vendor', vendor: ordered() }, '5069-2'),
    ]), NOW)
    expect(register.pos).toHaveLength(1)
    const [po] = register.pos
    expect(po).toMatchObject({ id: 'po:5069:VEN-001:PO-26-00004', kind: 'PO', vendorName: 'Apex Precision', poNumber: 'PO-26-00004', date: '2026-10-05', status: 'Delayed', due: '2026-11-01', batch: { code: '5069', name: 'Bolt Press', status: 'Active' } })
    expect(po.lines.map((line) => [line.partNo, line.stage, line.quantity, line.open, line.price])).toEqual([['5069-001-001', 'Ordered', 2, true, '900'], ['5069-001-002', 'Delayed', 2, true, '900']])

    const byVendor = Object.fromEntries(register.rfqs.map((doc) => [doc.vendorCode, doc]))
    // Apex won both ordered parts and still waits on part 3: its RFQ is open until it quotes.
    expect(byVendor['VEN-001'].lines.map((line) => [line.partNo, line.stage, line.open])).toEqual([['5069-001-001', 'Ordered', false], ['5069-001-002', 'Ordered', false], ['5069-001-003', 'Quoted', true]])
    expect(byVendor['VEN-001'].status).toBe('Quoted')
    expect(byVendor['VEN-002']).toMatchObject({ status: 'Awaiting quote', date: '2026-10-06' })
    expect(byVendor['VEN-002'].lines.map((line) => line.stage)).toEqual(['Closed', 'Closed', 'Awaiting quote'])
  })

  it('shows cancelled POs and withdrawn RFQs as their own documents, and closed lines on completed batches', () => {
    const cancellation = (kind: 'PO' | 'RFQ', vendorCode: string, id: string) => ({ id, kind, vendorCode, reason: 'Late', note: 'Sorry', by: 'director user', byId: 'd', email: { dispatchId: 'x', status: 'sent' as const } })
    const history = [
      { flow: ordered() as never, archivedAt: '2026-10-08T00:00:00Z', archivedBy: 'director user', reason: 'Cancelled' as const, cancellation: cancellation('PO', 'VEN-001', 'c1') },
      { flow: flow({ selectedVendorCodes: ['VEN-002'], rfqSentTo: { 'VEN-002': at } }) as never, archivedAt: '2026-10-09T00:00:00Z', archivedBy: 'director user', reason: 'Cancelled' as const, cancellation: cancellation('RFQ', 'VEN-002', 'c2') },
    ]
    const register = vendorRegister(world([part('1', { route: 'Vendor', vendor: flow({ rfqSentTo: {}, selectedVendorCodes: [] }), vendorHistory: history })]), NOW)
    expect(register.pos).toEqual([expect.objectContaining({ id: 'cancel:c1', status: 'Cancelled', poNumber: 'PO-26-00004', cancellation: { by: 'director user', at: '2026-10-08T00:00:00Z', reason: 'Late', note: 'Sorry', email: { dispatchId: 'x', status: 'sent' } } })])
    const withdrawn = register.rfqs.find((doc) => doc.id === 'cancel:c2')
    expect(withdrawn).toMatchObject({ kind: 'RFQ', status: 'Withdrawn', vendorCode: 'VEN-002' })
    // The cancelled PO's own RFQs still count as asked, now closed.
    expect(register.rfqs.find((doc) => doc.id === 'rfq:5069:VEN-001')).toMatchObject({ status: 'Closed' })

    const done = vendorRegister(world([part('1', { route: 'Vendor', vendor: ordered() })], 'Completed'), NOW)
    expect(done.pos[0].lines[0].open).toBe(false)
    expect(vendorRegister(world([part('1', { route: 'Vendor', vendor: ordered() })], 'Draft'), NOW)).toEqual({ pos: [], rfqs: [] })
  })

  it('carries PPC\'s open requests on the lines they name', () => {
    const request = { id: 'r1', at, by: 'ppc user', byId: 'u', reason: 'Too slow' }
    const register = vendorRegister(world([
      part('1', { route: 'Vendor', vendor: ordered({ cancelRequest: request }) }),
      part('2', { route: 'Vendor', vendor: flow({ rfqCancelRequests: { 'VEN-002': request } }) }),
    ]), NOW)
    expect(register.pos[0].lines[0].request).toEqual({ id: 'r1', at, by: 'ppc user', reason: 'Too slow' })
    const rfq = register.rfqs.find((doc) => doc.vendorCode === 'VEN-002')!
    expect(rfq.lines.find((line) => line.id === '2')!.request).toMatchObject({ reason: 'Too slow' })
  })

  it('works out document statuses from their parts', () => {
    const line = (stage: string, received = 0) => ({ id: stage, revision: 0, partNo: '', partName: '', quantity: 2, received, stage, open: true })
    expect(poStatusOf([line('Ordered'), line('Ordered')])).toBe('Ordered')
    expect(poStatusOf([line('Ordered', 1)])).toBe('Partially received')
    expect(poStatusOf([line('Received'), line('Ordered')])).toBe('Partially received')
    expect(poStatusOf([line('Received'), line('Received')])).toBe('Received')
    expect(poStatusOf([line('Received'), line('Closed')])).toBe('Closed')
    expect(rfqStatusOf([line('Chosen'), line('Closed')])).toBe('Chosen')
    expect(rfqStatusOf([line('Ordered'), line('Closed')])).toBe('Closed')
  })
})
