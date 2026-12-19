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
  it('keeps the day of the first drawing when a revision replaced it, and shows the number', () => {
    const revised = { ...pdf, id: 'pdf-2.pdf', attachedAt: '2026-10-20T06:15:00.000Z', rev: 1 }
    const { ppc: _ppc, machineCode: _code, units: _units, designId: _design, ...fields } = mfg('a', '5069-001-001')
    const state = world([mfg('a', '5069-001-001', { drawing: revised })], { designParts: [{ ...fields, id: 'd-a', modelCode: '5069', drawing: revised, revision: 2, revisions: [{ rev: 0, drawing: pdf, replacedAt: revised.attachedAt, requestedBy: 'D', approvedBy: 'S', reason: 'Hole moved' }] }] })
    expect(steps(state, 'a').drawing).toMatchObject({ state: 'done', at: pdf.attachedAt, note: 'Rev 1' })
  })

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
    expect(reorder.steps).toMatchObject({ po: { state: 'done', note: 'PO-26-00009' }, received: { state: 'now', note: 'Due 30 Oct' }, quality: { state: 'issue', note: 'Reject 1' } })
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
const ROLES = ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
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

/** Tight days, so the stamped journey above runs late by 1 to 7 days. */
const TIGHT = { drawing: 0, rfq: 0, vendor: 2, po: 0, received: 3, quality: 0, assembled: 2 }

describe('Part journey phase plan', () => {
  it('shows no due days or delays without a plan', () => {
    const journey = partJourney(world([approved('a', '5069-001-001')]), '5069', TODAY)!
    expect(journey.plan).toBeUndefined()
    expect(Object.values(journey.parts[0].steps).some((step) => 'due' in step || 'delay' in step)).toBe(false)
  })

  it('dues each step the running total of days after the import and counts the days it ran late', () => {
    const state = world([approved('a', '5069-001-001')], { audit: [imported('d-a', '2026-10-01T05:00:00.000Z')], phasePlanDefault: TIGHT })
    const journey = partJourney(state, '5069', TODAY)!
    expect(journey.plan).toEqual({ days: TIGHT, source: 'default' })
    expect(journey.defaultDays).toEqual(TIGHT)
    const { imported: start, ...rest } = journey.parts[0].steps
    expect(start).toEqual({ state: 'done', at: '2026-10-01T05:00:00.000Z' })
    expect(Object.fromEntries(Object.entries(rest).map(([key, step]) => [key, [step.due, step.delay]]))).toEqual({
      drawing: ['2026-10-01', 1], rfq: ['2026-10-01', 2], vendor: ['2026-10-03', 2], po: ['2026-10-03', 3],
      received: ['2026-10-06', 6], quality: ['2026-10-06', 7],
    })
    // The assembly is due the whole plan (7 days) after its part joined; not built by the 23rd.
    expect(journey.assemblies[0].build).toEqual({ state: 'now', note: 'Ready to build', due: '2026-10-08', delay: 15 })
  })

  it('is on time when every step is reached by its day, and an open step is late only once its day has passed', () => {
    const roomy = { drawing: 2, rfq: 1, vendor: 2, po: 1, received: 14, quality: 2, assembled: 3 }
    const state = world([approved('a', '5069-001-001'), mfg('o', '5069-001-002', { ppc: { route: 'Vendor', vendor: flow({ quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-30' }] }) } })], {
      audit: [imported('d-a', '2026-10-01T05:00:00.000Z')],
      machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', serials: [1, 2], createdAt: CREATED, phasePlan: roomy }],
      phasePlanDefault: TIGHT,
    })
    const journey = partJourney(state, '5069', TODAY)!
    expect(journey.plan).toEqual({ days: roomy, source: 'batch' })
    expect(Object.values(journey.parts[0].steps).map((step) => step.delay ?? null)).toEqual([null, 0, 0, 0, 0, 0, 0])
    // No import recorded: the clock starts when the order was created (the 1st). Received is due the 21st,
    // two days past by the 23rd; Quality is due the 23rd, so not late yet.
    const open = journey.parts[1].steps
    expect(open.received).toEqual({ state: 'now', note: 'Vendor due 30 Oct', due: '2026-10-21', delay: 2 })
    expect(open.quality).toEqual({ state: 'todo', due: '2026-10-23', delay: 0 })
  })

  it('keeps the days of a skipped step, leaves skipped steps undated and shows the vendor lateness as a note', () => {
    const state = world([
      mfg('direct', '5069-002-002', { ppc: { route: 'Vendor', vendor: flow({ sourcing: 'Direct', rfqSentAt: undefined, rfqSentTo: undefined, selectedVendorCodes: ['V1'], quotes: [{ vendorCode: 'V1', price: '', expectedDate: '2026-10-30' }] }) } }),
      mfg('late', '5069-002-001'),
      mfg('home', '5069-002-004', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } }),
    ], { phasePlanDefault: { drawing: 1, rfq: 3, vendor: 1, po: 1, received: 10, quality: 1, assembled: 1 } })
    const direct = steps(state, 'direct')
    expect(direct.rfq).toEqual({ state: 'skip', note: 'Direct order' })
    // Started on the 1st: Vendor chosen is due 1 + 3 + 1 = 5 days later, the 6th; it was chosen on the 5th.
    expect(direct.vendor).toMatchObject({ state: 'done', due: '2026-10-06', delay: 0 })
    expect(steps(state, 'late').received).toEqual({ state: 'now', note: 'Vendor late 3d', due: '2026-10-17', delay: 6 })
    const home = steps(state, 'home')
    expect([home.rfq, home.received, home.quality].every((step) => step.state === 'skip' && step.due === undefined)).toBe(true)
  })
})

describe('Phase plan HTTP API', () => {
  const plan = { drawing: 2, rfq: 1, vendor: 2, po: 1, received: 10, quality: 2, assembled: 3 }
  it('lets the Director set a batch plan and the default for new batches, with history', async () => {
    const database = workflowPool(world([approved('a', '5069-001-001')]))
    const test = await testApp({ pool: database.pool }); apps.push(test.app)
    const { app } = test
    const put = async (headers: Record<string, string>, payload: unknown) => app.inject({ method: 'PUT', url: '/api/projects/5069/phase-plan', headers, payload: payload as Record<string, unknown> })
    expect((await put(await signIn(app, 'ppc'), { days: plan })).statusCode).toBe(403)
    const director = await signIn(app, 'director')
    for (const [days, message] of [
      [{ ...plan, drawing: 1.5 }, 'Drawing days must be a whole number.'],
      [{ ...plan, received: 366 }, 'Received days must be from 0 to 365.'],
      [{ ...plan, quality: -1 }, 'Quality OK days must be from 0 to 365.'],
    ] as const) {
      const response = await put(director, { days })
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toContain(message)
    }
    const { assembled: _missing, ...partial } = plan
    expect((await put(director, { days: partial })).statusCode).toBe(400)
    expect((await put(director, { days: { ...plan, extra: 1 } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'PUT', url: '/api/projects/9999/phase-plan', headers: director, payload: { days: plan } })).statusCode).toBe(404)

    const saved = await put(director, { days: plan, makeDefault: true })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(saved.json()).toEqual({ plan: { days: plan, source: 'batch' }, defaultDays: plan })
    const state = database.getState()
    expect(state.machines[0].phasePlan).toEqual(plan)
    expect(state.phasePlanDefault).toEqual(plan)
    expect(state.audit[0]).toMatchObject({ role: 'Director', machineCode: '5069', reason: 'Phase plan', changes: [
      { field: 'phasePlan', before: null, after: 'Drawing 2d · RFQ sent 1d · Vendor chosen 2d · PO sent 1d · Received 10d · Quality OK 2d · Assembled 3d (21 days in all)' },
      { field: 'phasePlanDefault', before: null, after: expect.stringContaining('21 days in all') },
    ] })
    // Saving the same plan again records nothing.
    expect((await put(director, { days: plan, makeDefault: true })).statusCode).toBe(200)
    expect(database.getState().audit.length).toBe(state.audit.length)
    const journey = (await app.inject({ url: '/api/projects/5069/journey', headers: director })).json()
    expect(journey.plan).toEqual({ days: plan, source: 'batch' })

    // A new batch starts with a copy of the default.
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: director, payload: { code: '5070', name: 'Rotary Station', client: { kind: 'internal' } } })
    expect(created.statusCode, created.body).toBe(200)
    expect(database.getState().machines.find((machine) => machine.code === '5070')?.phasePlan).toEqual(plan)
  })
})
