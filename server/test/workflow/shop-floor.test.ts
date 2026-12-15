import { describe, expect, it } from 'vitest'
import { machinePlan } from '../../src/modules/workflow/application/machine-plan.js'
import { holdAtShiftEnd, lastShiftEnd } from '../../src/modules/workflow/application/shop-floor.js'
import { emptyState, type MachineJobRecord, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { DEV_PASSWORD, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const a = '11111111-1111-4111-8111-111111111111', b = '66666666-6666-4666-8666-666666666666'
const cnc = '22222222-2222-4222-8222-222222222222', vmc = '33333333-3333-4333-8333-333333333333', drill = '44444444-4444-4444-8444-444444444444'
const arjun = '55555555-5555-4555-8555-555555555555', sana = '77777777-7777-4777-8777-777777777777'
const base: Omit<PartRecord, 'id' | 'partNo' | 'partName' | 'ppc'> = { machineCode: '5069', kind: 'MFG', assemblyName: 'Frame', priority: 'Normal', quantity: 2,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'drawing', name: 'plate.pdf', type: 'PDF', attachedAt: '' }, revision: 0 }
const received = { supplier: 'Steel', price: '', orderDate: '', expectedDate: '', status: 'Received' as const, assignedMachinist: '' }
// Plate: CNC → Drilling (quick) → VMC. Pin: Tapping (quick) only, so marking it done hands the batch to Quality.
const plate: PartRecord = { ...base, id: a, partNo: '5069-001-001', partName: 'Plate', ppc: { route: 'In-house', material: received,
  operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }, { id: 'op-2', type: 'Drilling M/C', hoursPerPiece: '0:05' }, { id: 'op-3', type: 'VMC', hoursPerPiece: '0:20' }] } }
const pin: PartRecord = { ...base, id: b, partNo: '5069-001-002', partName: 'Pin', ppc: { route: 'In-house', material: received, operations: [{ id: 'op-1', type: 'Tapping', hoursPerPiece: '0:03' }] } }
const queued = (machineId: string | undefined, machinistId: string | undefined, extra: Partial<MachineJobRecord> = {}): MachineJobRecord =>
  ({ ...(machineId ? { machineId } : {}), ...(machinistId ? { machinistId } : {}), status: 'Queued', completedPieces: 0, actualSeconds: 0, ...extra })
const fixture = (machineJobs: Record<string, MachineJobRecord> = { [`${a}/op-1`]: queued(cnc, arjun), [`${a}/op-3`]: queued(vmc, arjun) }): WorkflowState => ({
  ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' as const }], parts: [plate, pin],
  shopMachines: [
    { id: cnc, code: 'CNC-1', type: 'CNC' as const, status: 'Active' as const, machinistId: arjun, revision: 0, createdAt: '', createdBy: '' },
    { id: vmc, code: 'VMC-1', type: 'VMC' as const, status: 'Active' as const, machinistId: arjun, revision: 0, createdAt: '', createdBy: '' },
    { id: drill, code: 'DRILLING-1', type: 'Drilling M/C' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' },
  ],
  machinists: [
    { id: arjun, code: 'MCH-001', name: 'Arjun', skills: ['CNC', 'VMC'], addedAt: '', addedBy: '' },
    { id: sana, code: 'MCH-002', name: 'Sana', skills: ['Drilling M/C', 'Tapping'], addedAt: '', addedBy: '' },
  ], machineJobs })

async function floorApp(state = fixture()) {
  const database = workflowPool(state)
  const { app, accounts } = await testApp({ pool: database.pool })
  await accounts!.identity.createUser({ loginId: 'job-floor', displayName: 'Job floor', roles: ['shopfloor'] }, {}, { cli: true })
  const floor = await signIn(app, 'job-floor', DEV_PASSWORD)
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/shop-floor${url}`, headers: floor, payload })
  return { app, database, floor, post }
}

describe('quick machines in the plan', () => {
  it('plans quick jobs with no machinist and no machine, without holding up the work after them', () => {
    const plan = machinePlan(fixture())
    const drilling = plan.jobs.find((job) => job.key === `${a}/op-2`)!
    expect(drilling.quick).toBe(true)
    expect(drilling.blocker).toBeUndefined()
    expect(drilling.machinistId).toBeUndefined()
    expect(drilling.startMinutes).toBeGreaterThan(0)
    // VMC after the drilling still gets a planned start.
    expect(plan.jobs.find((job) => job.key === `${a}/op-3`)?.startMinutes).toBeGreaterThanOrEqual(drilling.finishMinutes!)
    // An old machinist assignment on a quick job is ignored.
    const legacy = machinePlan(fixture({ [`${a}/op-1`]: queued(cnc, arjun), [`${a}/op-2`]: queued(drill, sana), [`${a}/op-3`]: queued(vmc, arjun) }))
    expect(legacy.jobs.find((job) => job.key === `${a}/op-2`)).toMatchObject({ quick: true, machineId: drill })
    expect(legacy.jobs.find((job) => job.key === `${a}/op-2`)?.machinistId).toBeUndefined()
  })
})

describe('shop-floor screen', () => {
  const done = (key: string, machinistId: string, expectedStatus = 'Queued') => ({ key, machinistId, expectedStatus })

  it('shows every machine with its machinist and the open work, only to the shop-floor account', async () => {
    const { app, floor } = await floorApp()
    try {
      const ppc = await signIn(app, 'ppc')
      expect((await app.inject({ method: 'GET', url: '/api/shop-floor', headers: ppc })).statusCode).toBe(403)
      const view = (await app.inject({ method: 'GET', url: '/api/shop-floor', headers: floor })).json()
      expect(view.people).toEqual([{ id: arjun, code: 'MCH-001', name: 'Arjun' }, { id: sana, code: 'MCH-002', name: 'Sana' }])
      expect(view.machines).toEqual([
        { id: cnc, code: 'CNC-1', type: 'CNC', status: 'Active', quick: false, machinistId: arjun, machinistName: 'Arjun' },
        { id: vmc, code: 'VMC-1', type: 'VMC', status: 'Active', quick: false, machinistId: arjun, machinistName: 'Arjun' },
        { id: drill, code: 'DRILLING-1', type: 'Drilling M/C', status: 'Active', quick: true },
      ])
      expect(view.jobs.find((job: { key: string }) => job.key === `${a}/op-2`)).toMatchObject({ quick: true, drawingId: 'drawing' })
      expect(view.callReasons).toContain('Machine breakdown')
      for (const gone of ['feed', 'holdReasons', 'calendar']) expect(view).not.toHaveProperty(gone)
    } finally { await app.close() }
  })

  it("marks a part done for the machine's machinist with no timer, and the next operation gets it", async () => {
    const { app, database, post } = await floorApp()
    try {
      expect((await post('/done', done(`${a}/op-1`, sana))).json().error).toBe("CNC-1's machinist is now Arjun. The screen has been refreshed.")
      expect((await post('/done', done(`${a}/op-1`, arjun, 'Running'))).json().error).toBe('This part changed. The screen has been refreshed.')
      expect((await post('/done', done(`${a}/op-3`, arjun))).json().error).toBe('OP 2 is not finished yet, so the part has not reached VMC-1.')
      expect((await post('/done', { key: `${a}/op-1`, expectedStatus: 'Queued' })).statusCode).toBe(400)
      const first = await post('/done', done(`${a}/op-1`, arjun))
      expect(first.statusCode).toBe(200)
      expect(first.json().undoable).toBe(true)
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toMatchObject({ status: 'Finished', completedPieces: 2, actualSeconds: 0, doneBy: arjun, workedBy: [arjun], updatedBy: 'Arjun · shop floor' })
      const [, partId, , actor, role, , changes] = database.getEvents().at(-1) as string[]
      expect({ partId, actor, role }).toEqual({ partId: a, actor: 'Arjun · shop floor', role: 'Shop floor' })
      expect(JSON.parse(changes)).toEqual([{ field: 'OP 1 machine work', before: 'Waiting', after: 'Done by Arjun · CNC-1 · 2/2 pcs' }])
      expect((await post('/done', done(`${a}/op-1`, arjun))).json().error).toBe('This operation is already done.')
      // The drilling after it has the part now: anyone marks it done, with who did it.
      const drilled = await post('/done', done(`${a}/op-2`, sana))
      expect(drilled.statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-2`]).toMatchObject({ status: 'Finished', completedPieces: 2, doneBy: sana })
      expect(database.getState().machineJobs?.[`${a}/op-2`]?.workedBy).toBeUndefined()
      expect(JSON.parse((database.getEvents().at(-1) as string[])[6])[0]).toMatchObject({ field: 'OP 2 Drilling M/C', after: 'Done by Sana · Drilling M/C · 2/2 pcs' })
      expect(drilled.json().view.jobs.find((job: { key: string }) => job.key === `${a}/op-3`).blocker).toBeUndefined()
      // Undo takes back the screen's latest action only.
      expect((await post('/undo', { eventId: first.json().eventId })).statusCode).toBe(409)
      expect((await post('/undo', { eventId: drilled.json().eventId })).statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-2`]).toBeUndefined()
      expect((await post('/undo', { eventId: drilled.json().eventId })).json().error).toContain('already undone')
      // ...and nothing once the undo window has passed.
      const state = database.getState(), event = state.machineWorkEvents!.find((item) => item.id === first.json().eventId)!
      const old = new Date(Date.now() - 30_000).toISOString()
      database.setState({ ...state, machineWorkEvents: [{ ...event, at: old }], machineJobs: { ...state.machineJobs, [event.key]: { ...state.machineJobs![event.key], updatedAt: old } } })
      expect((await post('/undo', { eventId: event.id })).json().error).toContain('too late')
    } finally { await app.close() }
  })

  it('sends the batch to Quality after its last operation, and that cannot be undone', async () => {
    const { app, database, post } = await floorApp(fixture({
      [`${a}/op-1`]: queued(cnc, arjun, { status: 'Finished', completedPieces: 2 }), [`${a}/op-2`]: queued(undefined, undefined, { status: 'Finished', completedPieces: 2 }), [`${a}/op-3`]: queued(vmc, arjun) }))
    try {
      const last = await post('/done', done(`${a}/op-3`, arjun))
      expect(last.statusCode).toBe(200)
      expect(last.json().undoable).toBe(false)
      expect(database.getState().parts.find((part) => part.id === a)?.quality?.lots[0]).toMatchObject({ source: 'In-house machining', qty: 2, deliveredBy: 'Arjun' })
      expect(JSON.parse((database.getEvents().at(-1) as string[])[6])[0].after).toBe('Done by Arjun · VMC-1 · 2/2 pcs · sent to Quality')
      expect((await post('/undo', { eventId: last.json().eventId })).json().error).toContain('went to Quality')
      // A quick job as the last operation does the same.
      const pin = await post('/done', done(`${b}/op-1`, sana))
      expect(pin.json().undoable).toBe(false)
      expect(database.getState().parts.find((part) => part.id === b)?.quality?.lots[0]).toMatchObject({ qty: 2, deliveredBy: 'Sana' })
    } finally { await app.close() }
  })

  it('counts the time of work PPC started, and refuses work on a held order', async () => {
    const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString()
    const { app, database, post } = await floorApp(fixture({ [`${a}/op-1`]: queued(cnc, arjun, { status: 'Running', startedAt: tenMinutesAgo, actualSeconds: 60 }), [`${a}/op-3`]: queued(vmc, arjun) }))
    try {
      expect((await post('/done', done(`${a}/op-1`, arjun, 'Running'))).statusCode).toBe(200)
      const record = database.getState().machineJobs?.[`${a}/op-1`]
      expect(record?.actualSeconds).toBeGreaterThanOrEqual(660)
      expect(record?.startedAt).toBeUndefined()
      expect(database.getState().shopMachines?.find((machine) => machine.id === cnc)?.workedSeconds).toBeGreaterThanOrEqual(600)
    } finally { await app.close() }
    const held = await floorApp({ ...fixture(), machines: [{ code: '5069', name: 'Press', status: 'On hold' as const }] })
    try {
      expect((await held.post('/done', done(`${a}/op-1`, arjun))).json().error).toBe('The order is on hold, so its work cannot be marked done. PPC resumes it first.')
    } finally { await held.app.close() }
  })

  it('keeps only the thumbs-up: the old start, hold and quick-claim routes are gone', async () => {
    const { app, post } = await floorApp()
    try {
      expect((await post('/action', { key: `${a}/op-1`, machinistId: arjun, action: 'Start', expectedStatus: 'Queued' })).statusCode).toBe(404)
      expect((await post('/quick', { key: `${a}/op-2`, machinistId: sana, action: 'Take' })).statusCode).toBe(404)
    } finally { await app.close() }
  })

  it('calls PPC from the floor with the reason and the machines the caller runs', async () => {
    const { app, database, post } = await floorApp()
    try {
      expect((await post('/call', { machinistId: arjun, reason: 'Machine breakdown' })).statusCode).toBe(200)
      expect((await post('/call', { machinistId: sana, reason: 'Material missing' })).statusCode).toBe(200)
      expect(database.getNotifications()).toEqual(expect.arrayContaining([
        expect.objectContaining({ role: 'ppc', type: 'floor-call', severity: 'danger', title: 'Arjun needs PPC · Machine breakdown', body: 'At CNC-1, VMC-1. Sent from the shop-floor screen.' }),
        expect.objectContaining({ severity: 'warning', title: 'Sana needs PPC · Material missing', body: 'Quick jobs. Sent from the shop-floor screen.' })]))
      expect((await post('/call', { machinistId: arjun, reason: 'Coffee' })).statusCode).toBe(400)
    } finally { await app.close() }
  })
})

describe('shift end', () => {
  // Saturday 12 December 2026, 18:30 India time; the shop works Monday to Saturday, 09:00–18:00.
  const saturdayEvening = new Date('2026-12-12T13:00:00.000Z')
  it('finds the end of the last working shift, skipping closed days', () => {
    expect(lastShiftEnd({ start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }, saturdayEvening)?.toISOString()).toBe('2026-12-12T12:30:00.000Z')
    // Monday 08:00: the last shift ended on Saturday, Sunday is closed.
    expect(lastShiftEnd({ start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }, new Date('2026-12-14T02:30:00.000Z'))?.toISOString()).toBe('2026-12-12T12:30:00.000Z')
  })

  it('puts work running past the shift end on hold, counting time only up to the end', () => {
    const state = fixture({ [`${a}/op-1`]: queued(cnc, arjun, { status: 'Running', startedAt: '2026-12-12T11:30:00.000Z', actualSeconds: 600 }),
      [`${a}/op-3`]: queued(vmc, arjun, { status: 'Running', startedAt: '2026-12-12T12:45:00.000Z' }) })
    const held = holdAtShiftEnd(state, saturdayEvening)!
    // Started at 17:00, held at the 18:00 end: one hour counted, not the half hour after it.
    expect(held.state.machineJobs?.[`${a}/op-1`]).toMatchObject({ status: 'Paused', actualSeconds: 600 + 3600, holdReason: 'Shift end' })
    // Started after 18:00 (overtime): it keeps running until the next shift end.
    expect(held.state.machineJobs?.[`${a}/op-3`]?.status).toBe('Running')
    // The machine's worked total: the job's earlier 10 minutes plus the held hour.
    expect(held.state.shopMachines?.find((machine) => machine.id === cnc)?.workedSeconds).toBe(600 + 3600)
    expect(holdAtShiftEnd(held.state, saturdayEvening)).toBeUndefined()
  })
})
