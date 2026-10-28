import { afterEach, describe, expect, it } from 'vitest'
import { openReminders } from '../../src/modules/notifications/domain/reminders.js'
import { partJourney } from '../../src/modules/workflow/application/journey-view.js'
import { applyDelivery, recordVerdict } from '../../src/modules/workflow/application/quality.js'
import { isOpen } from '../../src/modules/workflow/application/models.js'
import { lifecycleOf, pausedDays } from '../../src/modules/workflow/application/order-status.js'
import { pauseOrder } from '../../src/modules/workflow/application/projects.js'
import { emptyState, type MachineRecord, type OrderPause, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const ahead = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)
const order = { code: '6100', name: 'Inspection Station', expectedDeliveryDate: ahead(60), estimatedBudget: '125000', client: { name: 'Alex', company: 'Acme', email: 'alex@acme.test', phone: '', gst: '', address: '' } }
const hold = (at: string, endedAt?: string, kind: OrderPause['kind'] = 'hold'): OrderPause => ({ kind, from: kind === 'hold' ? 'Active' : 'On hold', at, by: 'Dev', reason: 'Client payment pending', ...(endedAt ? { endedAt, endedBy: 'Dev' } : {}) })

describe('pausing orders', () => {
  it('holds only an Active order, deletes any, and restores a deleted one to where it was', () => {
    const active: MachineRecord = { code: '5069', name: 'Press', status: 'Active' }
    expect(() => pauseOrder(active, 'hold', undefined, 'Dev', 'now')).toThrow('Reason is required.')
    expect(() => pauseOrder({ ...active, status: 'Draft' }, 'hold', 'Waiting', 'Dev', 'now')).toThrow('Only an active order can be put on hold.')
    const held = pauseOrder(active, 'hold', 'Client payment pending', 'Dev', '2026-10-01T05:00:00Z')
    expect(held).toMatchObject({ status: 'On hold', pauses: [{ kind: 'hold', from: 'Active', reason: 'Client payment pending', by: 'Dev' }] })
    // A held order deleted and restored comes back on hold, still waiting for the same reason.
    const deleted = pauseOrder(held, 'delete', 'Duplicate order', 'Dev', '2026-10-02T05:00:00Z')
    expect(deleted.status).toBe('Deleted')
    expect(lifecycleOf(deleted)).toBe('On hold')
    expect(() => pauseOrder(deleted, 'resume', undefined, 'Dev', 'now')).toThrow('This order is not on hold.')
    const restored = pauseOrder(deleted, 'restore', undefined, 'Dev', '2026-10-03T05:00:00Z')
    expect(restored.status).toBe('On hold')
    expect(restored.pauses?.map((pause) => [pause.kind, !!pause.endedAt])).toEqual([['hold', false], ['delete', true]])
    expect(pauseOrder(restored, 'resume', undefined, 'Dev', '2026-10-04T05:00:00Z')).toMatchObject({ status: 'Active', pauses: [{ kind: 'hold', endedAt: '2026-10-04T05:00:00Z' }, { kind: 'delete' }] })
    expect(pauseOrder(pauseOrder({ ...active, status: 'Completed' }, 'delete', 'Old test order', 'Dev', 'now'), 'restore', undefined, 'Dev', 'now').status).toBe('Completed')
  })

  it('counts each paused India day once, and an open pause up to the day asked', () => {
    const order = { pauses: [hold('2026-10-02T05:00:00Z', '2026-10-05T05:00:00Z'), hold('2026-10-08T05:00:00Z'), hold('2026-10-09T05:00:00Z', '2026-10-10T05:00:00Z', 'delete')] }
    expect(pausedDays(order, '2026-10-01', '2026-10-12')).toBe(3 + 4)
    expect(pausedDays(order, '2026-10-03', '2026-10-09')).toBe(2 + 1)
    expect(pausedDays({ pauses: [hold('2026-10-02T05:00:00Z', '2026-10-02T09:00:00Z')] }, '2026-10-01', '2026-10-12')).toBe(0)
  })

  it('keeps sending design changes to held orders and to orders deleted while open, never to completed ones', () => {
    expect(isOpen({ status: 'On hold' })).toBe(true)
    expect(isOpen({ status: 'Deleted', pauses: [{ ...hold('2026-10-01T00:00:00Z', undefined, 'delete'), from: 'Active' }] })).toBe(true)
    expect(isOpen({ status: 'Deleted', pauses: [{ ...hold('2026-10-01T00:00:00Z', undefined, 'delete'), from: 'Completed' }] })).toBe(false)
  })
})

describe('hold, resume, delete and restore over HTTP', () => {
  it('lets only the Director pause an order; teams see it held and read-only, then lose it when deleted', async () => {
    const db = workflowPool(emptyState())
    const { app } = await testApp({ pool: db.pool }); apps.push(app)
    const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc'), quality = await signIn(app, 'quality')
    expect((await app.inject({ method: 'POST', url: '/api/projects', headers: director, payload: { ...order, publish: true } })).json().status).toBe('Active')
    const act = (action: string, payload: Record<string, unknown>, headers = director) => app.inject({ method: 'POST', url: `/api/projects/6100/${action}`, headers, payload })

    expect((await act('hold', { revision: 1, reason: 'Client payment pending' }, ppc)).statusCode).toBe(403)
    expect((await act('delete', { revision: 1, reason: 'Duplicate order' }, ppc)).statusCode).toBe(403)
    expect((await act('hold', { revision: 1 })).json().error).toBe('Reason is required.')
    expect((await act('hold', { revision: 0, reason: 'Client payment pending' })).statusCode).toBe(409)
    const held = await act('hold', { revision: 1, reason: 'Client payment pending' })
    expect(held.json()).toMatchObject({ status: 'On hold', revision: 2, pauses: [{ kind: 'hold', reason: 'Client payment pending', by: expect.any(String) }] })
    expect((await act('complete', { revision: 2 })).json().error).toBe('Only active projects can be completed.')

    // Every team still sees the order, with why it waits.
    const batch = (await app.inject({ url: '/api/workspace', headers: ppc })).json().machines[0]
    expect(batch).toMatchObject({ code: '6100', status: 'On hold', hold: { reason: 'Client payment pending', since: expect.any(String) } })
    expect((await app.inject({ url: '/api/quality/board', headers: quality })).json().machines.map((item: { code: string }) => item.code)).toEqual(['6100'])
    expect(db.getNotifications().filter((notice) => notice.type === 'order-hold').map((notice) => notice.role)).toEqual(['ppc', 'quality', 'assembly'])
    expect(db.getNotifications().find((notice) => notice.type === 'order-hold' && notice.role === 'ppc')!.body).toContain('Client payment pending')

    expect((await act('resume', { revision: 2 })).json()).toMatchObject({ status: 'Active', pauses: [{ kind: 'hold', endedAt: expect.any(String) }] })
    expect((await act('delete', { revision: 3, reason: 'Duplicate order' })).json().status).toBe('Deleted')
    // Gone for the teams, kept for the Director.
    expect((await app.inject({ url: '/api/workspace', headers: ppc })).json().machines).toEqual([])
    expect((await app.inject({ url: '/api/batches', headers: ppc })).json().batches).toEqual([])
    expect((await app.inject({ url: '/api/quality/board', headers: quality })).json().machines).toEqual([])
    expect((await app.inject({ url: '/api/projects', headers: director })).json().projects).toMatchObject([{ code: '6100', status: 'Deleted' }])
    expect((await app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: director, payload: { ...order, revision: 4 } })).json().error).toBe('Restore the order before editing it.')
    const delivered = db.getNotifications().find((notice) => notice.type === 'order-delete' && notice.role === 'ppc')!
    expect(delivered.body).not.toContain('Duplicate order')

    expect((await act('restore', { revision: 4 })).json().status).toBe('Active')
    expect((await app.inject({ url: '/api/workspace', headers: ppc })).json().machines.map((item: { code: string }) => item.code)).toEqual(['6100'])
    const history = (await app.inject({ url: '/api/projects', headers: director })).json().history.map((event: { reason: string }) => event.reason)
    expect(history.slice(0, 4)).toEqual(['Project restored', 'Deleted: Duplicate order', 'Project resumed', 'Put on hold: Client payment pending'])
  })

  it('keeps a deleted order\'s serials and order number: the next order of the model continues after it', async () => {
    const db = workflowPool(emptyState())
    const { app } = await testApp({ pool: db.pool }); apps.push(app)
    const director = await signIn(app, 'director')
    await app.inject({ method: 'POST', url: '/api/projects', headers: director, payload: { ...order, machineCount: 2 } })
    expect((await app.inject({ method: 'POST', url: '/api/projects/6100/delete', headers: director, payload: { revision: 1, reason: 'Entered twice' } })).json().status).toBe('Deleted')
    const next = (await app.inject({ method: 'POST', url: '/api/projects', headers: director, payload: { ...order, modelMode: 'existing', machineCount: 1 } })).json()
    expect(next).toMatchObject({ code: '6100-2', orderNo: 2, serials: [3] })
  })
})

describe('PPC on an order on hold', () => {
  const at = '2026-10-05T05:00:00.000Z'
  const sent: VendorFlow = {
    selectedVendorCodes: ['VEN-001'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { 'VEN-001': at },
    quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: ahead(20) }], winningVendorCode: 'VEN-001', winnerChosenAt: at,
    orderSentAt: at, orderDate: '2026-10-05', poNumber: 'PO-26-00004', deliveryStatus: 'Ordered',
  }
  const part: PartRecord = {
    id: 'a', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8',
    hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf-1', name: 'plate.pdf', type: 'PDF', attachedAt: at }, ppc: { route: 'Vendor', vendor: sent }, revision: 2,
  }
  const world: WorkflowState = {
    ...emptyState(), vendors: [{ code: 'VEN-001', name: 'Apex Precision', email: 'apex@example.test' }],
    machines: [{ code: '5069', name: 'Bolt Press', status: 'On hold', publishedAt: at, pauses: [hold('2026-10-06T05:00:00Z')] }], parts: [part],
  }

  it('records deliveries and the vendor\'s revised day, and refuses every other change', async () => {
    const db = workflowPool(world)
    const { app } = await testApp({ pool: db.pool }); apps.push(app)
    const ppc = await signIn(app, 'ppc')
    const save = (vendor: Partial<VendorFlow>, revision = 2) => app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', parts: [{ ...part, revision, ppc: { route: 'Vendor', vendor: { ...sent, ...vendor } } }], reason: '' } })
    const refused = await save({ rfqBody: 'Changed wording' })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error).toBe('Order 5069 · #1 is on hold, so its parts cannot be planned, sent or ordered until the Director resumes it.')
    expect((await save({ revisedDate: ahead(25) })).statusCode).toBe(200)
    const received = await save({ revisedDate: ahead(25), deliveryStatus: 'Received' }, 3)
    expect(received.statusCode, received.body).toBe(200)
    expect(db.getState().parts[0].ppc.vendor).toMatchObject({ deliveryStatus: 'Received', receivedDate: expect.any(String) })
    // Quality sees the pieces arrive, but cannot inspect them until the order resumes.
    const quality = await signIn(app, 'quality')
    const lot = db.getState().parts[0].quality!.lots[0]
    const form = await multipart({ payload: JSON.stringify({ qualityRevision: db.getState().parts[0].quality!.revision, counts: { ok: 1, rework: 0, reject: 0 }, findings: {} }) })
    const verdict = await app.inject({ method: 'POST', url: `/api/quality/parts/a/lots/${lot.id}/verdict`, headers: { ...quality, ...form.headers }, payload: form.payload })
    expect(verdict.json().error).toBe('Order 5069 · #1 is on hold, so its parts cannot be inspected until the Director resumes it.')
  })
})

describe('clocks skip paused days', () => {
  it('waits the agreed working days after a hold before reminding PPC, while vendor due days stay as agreed', () => {
    const NOW = new Date('2026-10-12T04:30:00Z')
    const machine: MachineRecord = { code: '5069', name: 'Press', status: 'Active', publishedAt: '2026-10-01T00:00:00Z', pauses: [hold('2026-10-08T05:00:00Z', '2026-10-11T05:00:00Z')] }
    const flow = { selectedVendorCodes: ['V1'], rfqSubject: '', rfqBody: '', rfqSentTo: { V1: '2026-10-07T05:00:00Z' }, quotes: [], orderDate: '', deliveryStatus: 'Not ordered' }
    const part = { id: 'p', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Vendor', vendor: flow } } as PartRecord
    const state = { ...emptyState(), machines: [machine], vendors: [{ code: 'V1', name: 'Apex' }], parts: [part] }
    // Five calendar days since the RFQ, three of them on hold: two working days, under the three-day threshold.
    expect(openReminders(state, [], NOW).filter((notice) => notice.type === 'rfq-no-quote')).toEqual([])
    expect(openReminders({ ...state, machines: [{ ...machine, pauses: [] }] }, [], NOW).map((notice) => notice.type)).toContain('rfq-no-quote')
    // While on hold nothing reminds at all.
    expect(openReminders({ ...state, machines: [{ ...machine, status: 'On hold', pauses: [hold('2026-10-08T05:00:00Z')] }] }, [], NOW)).toEqual([])
  })

  it('moves Part journey due days later by the days the order was paused', () => {
    const PPC = { id: 'u-ppc', name: 'Priya PPC' }, QA = { id: 'u-qa', name: 'Quentin Quality' }
    const vendor: VendorFlow = {
      selectedVendorCodes: ['V1'], rfqSubject: 'Request', rfqBody: 'Quote', rfqSentAt: '2026-10-03T04:00:00.000Z', rfqSentTo: { V1: '2026-10-03T04:00:00.000Z' },
      quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }], winningVendorCode: 'V1', winnerChosenAt: '2026-10-05T09:30:00.000Z',
      orderSentAt: '2026-10-06T10:00:00.000Z', orderDate: '2026-10-06', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered',
    }
    const before: PartRecord = {
      id: 'a', designId: 'd-a', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'High', quantity: 1, units: 2,
      material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf-1.pdf', name: 'plate.pdf', type: 'PDF', attachedAt: '2026-10-02T06:15:00.000Z' }, revision: 1, ppc: { route: 'Vendor', vendor },
    }
    const { part, created } = applyDelivery(before, { ...before, ppc: { ...before.ppc, vendor: { ...vendor, deliveryStatus: 'Received', receivedDate: '2026-10-12' } } }, PPC, '2026-10-12T05:45:00.000Z')
    const approved = recordVerdict(part, created!.id, { qualityRevision: part.quality!.revision, counts: { ok: 2, rework: 0, reject: 0 }, findings: {} }, {}, QA, '2026-10-13T08:20:00.000Z').part
    const state: WorkflowState = {
      ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, serials: [1, 2], createdAt: '2026-10-01T03:00:00.000Z', pauses: [hold('2026-10-07T05:00:00Z', '2026-10-10T05:00:00Z')] }],
      vendors: [{ code: 'V1', name: 'Apex Precision', email: 'quotes@apex.example' }], parts: [approved],
      audit: [{ id: 'e-a', partId: 'd-a', role: 'Designer', at: '2026-10-01T05:00:00.000Z', reason: '', changes: [{ field: 'Imported row', before: null, after: 'd-a' }] }],
      phasePlanDefault: { drawing: 0, rfq: 0, vendor: 2, po: 0, received: 3, quality: 0, assembled: 2 },
    }
    const journey = partJourney(state, '5069', '2026-10-23')!
    expect(journey.pausedDays).toBe(3)
    const steps = journey.parts[0].steps
    // Reached before the hold: unchanged. Reached after it: due three days later.
    expect([steps.drawing.due, steps.drawing.delay]).toEqual(['2026-10-01', 1])
    expect([steps.received.due, steps.received.delay]).toEqual(['2026-10-09', 3])
    expect([steps.quality.due, steps.quality.delay]).toEqual(['2026-10-09', 4])
    expect(journey.assemblies[0].build).toMatchObject({ due: '2026-10-11', delay: 12 })
  })
})
