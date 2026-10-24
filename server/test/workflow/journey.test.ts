import { afterEach, describe, expect, it } from 'vitest'
import { partJourney } from '../../src/modules/workflow/application/journey-view.js'
import { applyDelivery, recordVerdict, type AssemblyBuild, type InspectionLot } from '../../src/modules/workflow/application/quality.js'
import { emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const PPC = { id: 'u-ppc', name: 'Priya PPC' }, QA = { id: 'u-qa', name: 'Quentin Quality' }
const TODAY = '2026-10-23'
const CREATED = '2026-10-01T03:00:00.000Z'
const pdf = { id: 'pdf-1.pdf', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-02T06:15:00.000Z' }
const picture = { id: 'img-1.png', name: 'plate.png', type: 'IMAGE' as const, attachedAt: '2026-10-01T00:00:00.000Z', sha256: 'abc' }
const flow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1', 'V2'], rfqSubject: 'Request', rfqBody: 'Quote', rfqSentAt: '2026-10-03T04:00:00.000Z', rfqSentTo: { V1: '2026-10-03T04:00:00.000Z', V2: '2026-10-03T04:00:00.000Z' },
  quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }, { vendorCode: 'V2', price: '', expectedDate: '' }], winningVendorCode: 'V1', winnerChosenAt: '2026-10-05T09:30:00.000Z',
  orderSentAt: '2026-10-06T10:00:00.000Z', orderDate: '2026-10-06', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', ...extra,
})
const mfg = (id: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, designId: `d-${id}`, machineCode: '5069', kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'High', quantity: 1, units: 2,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: pdf, preview: picture, revision: 1, ppc: { route: 'Vendor', vendor: flow() }, ...extra,
})
const imported = (partId: string, at: string, field = 'Imported row') => ({ id: `e-${partId}`, partId, role: 'Designer', at, reason: '', changes: [{ field, before: null, after: partId }] })
/** A vendor part whose pieces came in, every one inspected OK. */
function approved(id: string, partNo: string) {
  const before = mfg(id, partNo)
  const { part, created } = applyDelivery(before, { ...before, ppc: { ...before.ppc, vendor: { ...flow(), deliveryStatus: 'Received', receivedDate: '2026-10-12' } } }, PPC, '2026-10-12T05:45:00.000Z')
  return recordVerdict(part, created!.id, { qualityRevision: part.quality!.revision, counts: { ok: 2, rework: 0, reject: 0 }, findings: {} }, {}, QA, '2026-10-13T08:20:00.000Z').part
}
const build = (assemblyCode: string, serial: number, completedAt?: string): AssemblyBuild => ({
  machineCode: '5069', assemblyCode, serial, status: completedAt ? 'Completed' : 'In build', startedAt: '2026-10-14T04:00:00.000Z', startedBy: 'Asha', ...(completedAt ? { completedAt, completedBy: 'Asha' } : {}), revision: completedAt ? 2 : 1,
})
const rejectLot: InspectionLot = {
  id: 'l1', round: 1, source: 'Delivery', qty: 2, orderRef: 'PO-26-00001', deliveredAt: '2026-10-10T05:00:00.000Z', deliveredBy: 'Priya PPC',
  verdict: { counts: { ok: 1, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked flange', photos: [] } }, at: '2026-10-11T05:00:00.000Z', by: 'Quentin Quality', byId: 'u-qa' },
  finalizedAt: '2026-10-11T06:00:00.000Z', finalizedBy: 'Priya PPC',
}
const world = (parts: PartRecord[], extra: Partial<WorkflowState> = {}): WorkflowState => ({
  ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, serials: [1, 2], createdAt: CREATED }],
  vendors: [{ code: 'V1', name: 'Apex Precision', email: 'quotes@apex.example' }, { code: 'V2', name: 'Blueforge', email: 'orders@blueforge.example' }], parts, ...extra,
})
const steps = (state: WorkflowState, id: string) => partJourney(state, '5069', TODAY)!.parts.find((part) => part.id === id)!.steps

describe('Director part journey', () => {
  it('stamps every step of a vendor part with the time the server recorded it', () => {
    const state = world([approved('a', '5069-001-001')], { audit: [imported('d-a', '2026-10-01T05:00:00.000Z')] })
    const journey = partJourney(state, '5069', TODAY)!
    expect(journey.units).toBe(2)
    expect(journey.parts[0]).toMatchObject({ id: 'a', partNo: '5069-001-001', partName: 'Part a', assemblyCode: '001', material: 'EN8', quantity: 1, batchQty: 2, route: 'Vendor', reorder: false, preview: { id: 'img-1.png', name: 'plate.png', type: 'IMAGE' } })
    expect(journey.parts[0].steps).toEqual({
      imported: { state: 'done', at: '2026-10-01T05:00:00.000Z' },
      drawing: { state: 'done', at: '2026-10-02T06:15:00.000Z' },
      rfq: { state: 'done', at: '2026-10-03T04:00:00.000Z', note: 'To 2 vendors' },
      vendor: { state: 'done', at: '2026-10-05T09:30:00.000Z', note: 'Apex Precision' },
      po: { state: 'done', at: '2026-10-06T10:00:00.000Z', note: 'PO-26-00001' },
      received: { state: 'done', at: '2026-10-12T05:45:00.000Z' },
      quality: { state: 'done', at: '2026-10-13T08:20:00.000Z', note: '2 pcs OK' },
    })
  })

  it('marks the step a part waits at, with a note, and leaves later steps blank', () => {
    const state = world([
      mfg('u', '5069-001-002', { ppc: { route: 'Unassigned' } }),
      mfg('n', '5069-001-003', { drawing: undefined, ppc: { route: 'Unassigned' } }),
      mfg('q', '5069-001-004', { ppc: { route: 'Vendor', vendor: flow({ winningVendorCode: undefined, winnerChosenAt: undefined, orderSentAt: undefined, orderDate: '', poNumber: undefined, deliveryStatus: 'Not ordered' }) } }),
      mfg('o', '5069-001-005', { ppc: { route: 'Vendor', vendor: flow({ quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-30' }] }) } }),
    ])
    expect(steps(state, 'u')).toMatchObject({ drawing: { state: 'done' }, rfq: { state: 'now', note: 'Route to plan' }, vendor: { state: 'todo' }, quality: { state: 'todo' } })
    expect(steps(state, 'u').vendor).toEqual({ state: 'todo' })
    expect(steps(state, 'n')).toMatchObject({ drawing: { state: 'now', note: 'Awaiting drawing' }, rfq: { state: 'todo' } })
    expect(steps(state, 'q')).toMatchObject({ rfq: { state: 'done' }, vendor: { state: 'now', note: '1 of 2 quoted' }, po: { state: 'todo' } })
    expect(steps(state, 'o')).toMatchObject({ po: { state: 'done' }, received: { state: 'now', note: 'Due 30 Oct' }, quality: { state: 'todo' } })
  })

  it('shows late deliveries, quality returns, direct orders and in-house parts', () => {
    const state = world([
      mfg('late', '5069-002-001'),
      mfg('direct', '5069-002-002', { ppc: { route: 'Vendor', vendor: flow({ sourcing: 'Direct', rfqSentAt: undefined, rfqSentTo: undefined, selectedVendorCodes: ['V1'], quotes: [{ vendorCode: 'V1', price: '', expectedDate: '2026-10-30' }] }) } }),
      mfg('re', '5069-002-003', { ppc: { route: 'Vendor', vendor: flow({ orderSentAt: '2026-10-12T04:00:00.000Z', poNumber: 'PO-26-00009', quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-30' }], orderQty: 1, reorder: { lotIds: ['l1'], startedAt: '2026-10-11T07:00:00.000Z', startedBy: 'Priya PPC' } }) }, quality: { revision: 1, lots: [rejectLot], reworks: [], issues: [] } }),
      mfg('home', '5069-002-004', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } }),
    ])
    // Due on the 20th, so three India days late on the 23rd.
    expect(steps(state, 'late')).toMatchObject({ received: { state: 'late', note: 'Delayed 3d' }, quality: { state: 'todo' } })
    expect(steps(state, 'direct')).toMatchObject({ rfq: { state: 'skip', note: 'Direct order' }, vendor: { state: 'done', note: 'Apex Precision' } })
    const reorder = partJourney(state, '5069', TODAY)!.parts.find((part) => part.id === 're')!
    expect(reorder).toMatchObject({ reorder: true, route: 'Vendor' })
    expect(reorder.steps).toMatchObject({ po: { state: 'done', note: 'PO-26-00009' }, received: { state: 'now', note: 'Due 30 Oct' }, quality: { state: 'late', note: 'Reject 1' } })
    const home = steps(state, 'home')
    expect([home.rfq, home.vendor, home.po, home.received]).toEqual(Array(4).fill({ state: 'skip', note: 'In-house' }))
    expect(home.quality).toEqual({ state: 'skip', note: 'Not tracked' })
    expect(partJourney(state, '5069', TODAY)!.parts.find((part) => part.id === 'direct')!.route).toBe('Direct')
  })

  it('times the import from the model part, never before the order existed, and says when it was not recorded', () => {
    const later = world([mfg('a', '5069-001-001'), mfg('b', '5069-001-002', { designId: undefined }), mfg('c', '5069-001-003')], {
      machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', serials: [1, 2], createdAt: '2026-10-08T03:00:00.000Z' }],
      audit: [imported('d-a', '2026-10-09T05:00:00.000Z'), imported('d-a', '2026-10-01T05:00:00.000Z'), imported('b', '2026-10-09T06:00:00.000Z', 'Part added')],
    })
    // The model part was imported on the 1st, but this order only got its copy on the 8th.
    expect(steps(later, 'a').imported).toEqual({ state: 'done', at: '2026-10-08T03:00:00.000Z' })
    expect(steps(later, 'a').drawing).toEqual({ state: 'done', at: '2026-10-08T03:00:00.000Z' })
    expect(steps(later, 'b').imported).toEqual({ state: 'done', at: '2026-10-09T06:00:00.000Z' })
    expect(steps(later, 'c').imported).toEqual({ state: 'done', note: 'Time not recorded' })
  })

  it('rolls each assembly build up across the machines of the order', () => {
    const state = world([
      approved('a', '5069-001-001'), approved('b', '5069-002-001'), approved('c', '5069-003-001'), mfg('d', '5069-004-001'),
    ], { assemblyBuilds: { '5069:001:1': build('001', 1, '2026-10-15T10:00:00.000Z'), '5069:001:2': build('001', 2, '2026-10-16T11:30:00.000Z'), '5069:002:1': build('002', 1) } })
    const journey = partJourney(state, '5069', TODAY)!
    expect(journey.assemblies).toEqual([
      { code: '001', name: 'Frame', parts: 1, units: 2, completed: 2, build: { state: 'done', at: '2026-10-16T11:30:00.000Z', note: 'Built 2/2' } },
      { code: '002', name: 'Frame', parts: 1, units: 2, completed: 0, build: { state: 'now', note: 'In build · 0/2 built' } },
      { code: '003', name: 'Frame', parts: 1, units: 2, completed: 0, build: { state: 'now', note: 'Ready to build' } },
      { code: '004', name: 'Frame', parts: 1, units: 2, completed: 0, build: { state: 'todo', note: 'Collecting parts' } },
    ])
  })

  it('lists only the order\'s MFG parts in part-number order and nothing for an unknown order', () => {
    const state = world([mfg('b', '5069-001-002'), mfg('a', '5069-001-001'), mfg('s', '5069-001-009', { kind: 'STD', drawing: undefined }), mfg('x', '5070-001-001', { machineCode: '5070' })])
    expect(partJourney(state, '5069', TODAY)!.parts.map((part) => part.id)).toEqual(['a', 'b'])
    expect(partJourney(state, 'nope', TODAY)).toBeUndefined()
    // A preview is only served through a part with a drawing.
    expect(partJourney(world([mfg('a', '5069-001-001', { drawing: undefined })]), '5069', TODAY)!.parts[0].preview).toBeUndefined()
  })
})

function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, found)
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { found.add(key); keysOf(item, found) }
  return found
}
const ROLES = ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

describe('Part journey HTTP API', () => {
  it('serves the Director only, as a whitelist without prices, emails, reasons, machinists or client details', async () => {
    const state = world([approved('a', '5069-001-001'), mfg('home', '5069-002-001', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } })], {
      machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', serials: [1, 2], createdAt: CREATED, estimatedBudget: '900000', client: { name: 'Ravi', company: 'Mahindra', email: 'ravi@example.com', phone: '', gst: '', address: '' } }],
      audit: [{ ...imported('d-a', '2026-10-01T05:00:00.000Z'), reason: 'First import' }],
    })
    const test = await testApp({ pool: workflowPool(state).pool }); apps.push(test.app)
    const { app } = test
    expect((await app.inject({ method: 'GET', url: '/api/projects/5069/journey' })).statusCode).toBe(401)
    for (const role of ROLES) {
      const response = await app.inject({ method: 'GET', url: '/api/projects/5069/journey', headers: await signIn(app, role) })
      expect(response.statusCode, `journey as ${role}`).toBe(role === 'director' ? 200 : 403)
    }
    const director = await signIn(app, 'director')
    const response = await app.inject({ method: 'GET', url: '/api/projects/5069/journey', headers: director })
    const data = response.json()
    expect(data.parts.map((part: { id: string }) => part.id)).toEqual(['a', 'home'])
    expect([...keysOf(data)].filter((key) => /price|quote|email|reason|machinist|client|budget|drive|sha256|lots|ledger|vendorCode/i.test(key))).toEqual([])
    expect(response.body).not.toMatch(/Ravi|Mahindra|900000|quotes@apex|Steel Co|First import|"500"/)
    expect((await app.inject({ method: 'GET', url: '/api/projects/9999/journey', headers: director })).statusCode).toBe(404)
  })
})
