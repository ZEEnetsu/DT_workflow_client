import { describe, expect, it } from 'vitest'
import { machinePlan } from '../../src/modules/workflow/application/machine-plan.js'
import { normalizeMachineCrew } from '../../src/modules/workflow/application/machinists.js'
import { emptyState, type MachineJobRecord, type PartRecord, type ShopMachineRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const a = '11111111-1111-4111-8111-111111111111', b = '66666666-6666-4666-8666-666666666666'
const v = '22222222-2222-4222-8222-222222222222', c = '33333333-3333-4333-8333-333333333333', d = '77777777-7777-4777-8777-777777777777'
const vm = '44444444-4444-4444-8444-444444444444', cm = '55555555-5555-4555-8555-555555555555'
const base = { machineCode: '5069', kind: 'MFG' as const, assemblyName: 'Frame', priority: 'Normal' as const, quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '',
  drawing: { id: 'drawing', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '' }, revision: 0 }
const received = { supplier: 'Steel', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: '' }
const plate: PartRecord = { ...base, id: a, partNo: '5069-001-001', partName: 'Plate', ppc: { route: 'In-house', material: received, operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }] } }
const shaft: PartRecord = { ...base, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { route: 'In-house', material: received, operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }] } }
const machine = (id: string, code: string, type: ShopMachineRecord['type'], machinistId?: string | null): ShopMachineRecord =>
  ({ id, code, type, status: 'Active', revision: 0, createdAt: '', createdBy: '', ...(machinistId !== undefined ? { machinistId } : {}) })
const job = (machineId: string, extra: Partial<MachineJobRecord> = {}): MachineJobRecord => ({ machineId, status: 'Queued', completedPieces: 0, actualSeconds: 0, ...extra })
const fixture = (machineJobs: Record<string, MachineJobRecord> = {}, machines = [machine(v, 'VMC-1', 'VMC', vm), machine(c, 'CNC-1', 'CNC', cm), machine(d, 'DRILLING-1', 'Drilling M/C', null)]): WorkflowState => ({
  ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' }], parts: [plate, shaft], shopMachines: machines,
  machinists: [
    { id: vm, code: 'MCH-001', name: 'Vikram', skills: ['VMC', 'CNC'], addedAt: '', addedBy: '' },
    { id: cm, code: 'MCH-002', name: 'Chitra', skills: ['CNC'], addedAt: '', addedBy: '' },
  ], machineJobs })

describe('machines: the Director adds them, PPC runs them', () => {
  it('lets only the Director add a machine or change its code, type and setup, and lists it without part data', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc')
      const add = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/api/machine-plan/machines', headers, payload: { code: 'LATHE-1', type: 'Lathe', setupMinutes: 15 } })
      expect((await add(ppc)).statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url: '/api/shop-machines', headers: ppc })).statusCode).toBe(403)
      const added = await add(director)
      expect(added.statusCode).toBe(200)
      const lathe = added.json().machines.find((item: { code: string }) => item.code === 'LATHE-1')
      expect(lathe).toMatchObject({ type: 'Lathe', setupMinutes: 15, status: 'Active', openOperations: 0, quick: false })
      expect(lathe.machinist).toBeUndefined()
      expect(database.getState().shopMachines?.find((item) => item.code === 'LATHE-1')?.machinistId).toBeNull()
      const edit = (headers: Record<string, string>, payload: Record<string, unknown>) => app.inject({ method: 'PUT', url: `/api/machine-plan/machines/${lathe.id}`, headers, payload })
      expect((await edit(ppc, { code: 'LATHE-2', type: 'Lathe', setupMinutes: 20, revision: 0 })).statusCode).toBe(403)
      // Availability is PPC's: the Director's edit carries no status.
      expect((await edit(director, { code: 'LATHE-2', type: 'Lathe', setupMinutes: 20, revision: 0, status: 'Out of service' })).statusCode).toBe(400)
      const edited = await edit(director, { code: 'LATHE-2', type: 'Lathe', setupMinutes: 20, revision: 0 })
      expect(edited.statusCode).toBe(200)
      expect(edited.json().machines.find((item: { id: string }) => item.id === lathe.id)).toMatchObject({ code: 'LATHE-2', setupMinutes: 20, revision: 1 })
      const listed = (await app.inject({ method: 'GET', url: '/api/shop-machines', headers: director })).json()
      expect(listed.machines.find((item: { code: string }) => item.code === 'CNC-1')).toMatchObject({ machinist: { id: cm, name: 'Chitra', code: 'MCH-002' } })
      expect(JSON.stringify(listed)).not.toContain('5069-001')
      const [, partId, , , role] = database.getEvents().at(-1) as string[]
      expect({ partId, role }).toEqual({ partId: null, role: 'Director' })
    } finally { await app.close() }
  })

  it('keeps a machinist through a Director type change only when they have the new skill', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const edit = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'PUT', url: `/api/machine-plan/machines/${id}`, headers: director, payload })
      expect((await edit(c, { code: 'CNC-1', type: 'VMC', setupMinutes: 0, revision: 0 })).statusCode).toBe(200)
      expect(database.getState().shopMachines?.find((item) => item.id === c)?.machinistId).toBeNull()
      expect((await edit(v, { code: 'VMC-1', type: 'CNC', setupMinutes: 0, revision: 0 })).statusCode).toBe(200)
      expect(database.getState().shopMachines?.find((item) => item.id === v)?.machinistId).toBe(vm)
    } finally { await app.close() }
  })

  it('lets PPC set the machinist, setup and availability, with the skill, quick-machine and busy checks', async () => {
    const database = workflowPool(fixture({ [`${a}/op-1`]: job(v, { status: 'Running', startedAt: new Date().toISOString() }), [`${b}/op-1`]: job(c, { status: 'Paused' }) }))
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc')
      const settings = (id: string, payload: Record<string, unknown>, headers = ppc) => app.inject({ method: 'PUT', url: `/api/machine-plan/machines/${id}/settings`, headers, payload })
      expect((await settings(c, { revision: 0, machinistId: vm, setupMinutes: 0, status: 'Active' }, director)).statusCode).toBe(403)
      expect((await settings(v, { revision: 0, machinistId: cm, setupMinutes: 0, status: 'Active' })).json().error).toContain('not skilled in VMC')
      expect((await settings(d, { revision: 0, machinistId: vm, setupMinutes: 0, status: 'Active' })).json().error).toContain('Quick machines have no fixed machinist')
      // Vikram runs VMC-1 now, and CNC-1 has work on hold: one person cannot hold both.
      expect((await settings(c, { revision: 0, machinistId: vm, setupMinutes: 0, status: 'Active' })).json().error).toContain('VMC-1')
      expect((await settings(c, { revision: 0, machinistId: cm, setupMinutes: 0, status: 'Out of service' })).json().error).toContain('Stop the current work')
      const saved = await settings(c, { revision: 0, machinistId: null, setupMinutes: 25, status: 'Active' })
      expect(saved.statusCode).toBe(200)
      expect(saved.json().machines.find((item: { id: string }) => item.id === c)).toMatchObject({ setupMinutes: 25 })
      expect(saved.json().jobs.find((item: { key: string }) => item.key === `${b}/op-1`).machinistId).toBeUndefined()
      const [, partId, , , role, , changes] = database.getEvents().at(-1) as string[]
      expect({ partId, role }).toEqual({ partId: null, role: 'PPC' })
      expect(JSON.parse(changes)).toEqual([{ field: 'Machinist', before: 'Chitra', after: 'None' }, { field: 'Setup time', before: '0 min', after: '25 min' }])
      expect((await settings(c, { revision: 0, machinistId: cm, setupMinutes: 25, status: 'Active' })).statusCode).toBe(409)
      expect((await settings(c, { revision: 1, machinistId: null, setupMinutes: 25, status: 'Active' })).json().error).toBe('Nothing changed.')
    } finally { await app.close() }
  })

  it('hands running work to the new machinist and keeps everyone who worked it', async () => {
    const database = workflowPool(fixture({ [`${b}/op-1`]: job(c, { queuedAt: '2026-12-10T05:00:00.000Z' }) }))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const override = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/machine-plan/override', headers: ppc, payload })
      expect((await override({ key: `${b}/op-1`, action: 'Start', expectedStatus: 'Queued', reason: 'Machinist called away' })).statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${b}/op-1`]?.workedBy).toEqual([cm])
      const handed = await app.inject({ method: 'PUT', url: `/api/machine-plan/machines/${c}/settings`, headers: ppc, payload: { revision: 0, machinistId: vm, setupMinutes: 0, status: 'Active' } })
      expect(handed.statusCode).toBe(200)
      expect(handed.json().jobs.find((item: { key: string }) => item.key === `${b}/op-1`)).toMatchObject({ status: 'Running', machinistId: vm, machinistName: 'Vikram' })
      expect((await override({ key: `${b}/op-1`, action: 'Stop', expectedStatus: 'Running', completedPieces: 1, reason: 'Shift change' })).statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${b}/op-1`]?.workedBy).toEqual([cm, vm])
      const plan = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      expect(plan.jobs.find((item: { key: string }) => item.key === `${b}/op-1`).workedBy).toEqual(['Chitra', 'Vikram'])
    } finally { await app.close() }
  })
})

describe('machines take their machinist from older operation records once', () => {
  const crewOf = (state: WorkflowState) => Object.fromEntries((normalizeMachineCrew(state).shopMachines ?? []).map((item) => [item.code, item.machinistId]))
  it('prefers the person on running work, then the one named most often, and only an active skilled person', () => {
    const machines = [machine(v, 'VMC-1', 'VMC'), machine(c, 'CNC-1', 'CNC'), machine(d, 'DRILLING-1', 'Drilling M/C')]
    const old = (machineId: string, machinistId: string, status: MachineJobRecord['status'] = 'Queued') => job(machineId, { machinistId, status })
    expect(crewOf(fixture({ x: old(c, cm), y: old(c, cm), z: old(c, vm, 'Running'), w: old(v, cm), u: old(d, vm) }, machines)))
      .toEqual({ 'VMC-1': undefined, 'CNC-1': vm, 'DRILLING-1': undefined })
    expect(crewOf(fixture({ x: old(c, cm), y: old(c, cm), z: old(c, vm), f: old(v, vm, 'Finished') }, machines))).toMatchObject({ 'CNC-1': cm, 'VMC-1': undefined })
    // A machine PPC cleared stays cleared; a state with nothing to fill is returned as it is.
    const cleared = fixture({ x: old(c, cm) }, [machine(c, 'CNC-1', 'CNC', null)])
    expect(normalizeMachineCrew(cleared)).toBe(cleared)
    const gone = fixture({ x: old(c, cm) }, machines)
    gone.machinists = gone.machinists!.map((person) => person.id === cm ? { ...person, removedAt: '2026-12-01T00:00:00.000Z' } : person)
    expect(crewOf(gone)['CNC-1']).toBeUndefined()
  })

  it('plans every operation on a machine for its machinist, and asks for one when the machine has none', () => {
    const plan = machinePlan(fixture({ [`${a}/op-1`]: job(v), [`${b}/op-1`]: job(c, { machinistId: vm }) }, [machine(v, 'VMC-1', 'VMC', vm), machine(c, 'CNC-1', 'CNC', null)]))
    expect(plan.jobs.find((item) => item.key === `${a}/op-1`)).toMatchObject({ machinistId: vm, machinistName: 'Vikram' })
    expect(plan.jobs.find((item) => item.key === `${b}/op-1`)).toMatchObject({ machinistId: undefined, blocker: 'Assign a machinist to CNC-1 in Machine settings' })
    expect(plan.machines.find((item) => item.id === v)).toMatchObject({ machinistId: vm, machinistName: 'Vikram' })
  })
})
