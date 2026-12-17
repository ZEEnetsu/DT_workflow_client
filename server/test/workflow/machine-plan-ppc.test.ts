import { describe, expect, it } from 'vitest'
import { emptyState, type MachineJobRecord, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const a = '11111111-1111-4111-8111-111111111111', b = '66666666-6666-4666-8666-666666666666', v = '22222222-2222-4222-8222-222222222222', c = '33333333-3333-4333-8333-333333333333'
const vm = '44444444-4444-4444-8444-444444444444', cm = '55555555-5555-4555-8555-555555555555'
const part: PartRecord = { id: a, machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'drawing', name: 'plate.pdf', type: 'PDF', attachedAt: '' },
  ppc: { route: 'In-house', material: { supplier: 'Steel', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: '' },
    operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30' }] }, revision: 0 }
const queued = (machineId: string, machinistId: string, extra: Partial<MachineJobRecord> = {}): MachineJobRecord => ({ machineId, machinistId, status: 'Queued', completedPieces: 0, actualSeconds: 0, ...extra })
const fixture = (machineJobs: Record<string, MachineJobRecord> = {}, parts: PartRecord[] = [part]) => ({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' as const }], parts,
  shopMachines: [
    { id: v, code: 'VMC-1', type: 'VMC' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' },
    { id: c, code: 'CNC-1', type: 'CNC' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' },
  ], machinists: [
    { id: vm, code: 'MCH-001', name: 'VMC worker', skills: ['VMC', 'CNC'] as ('VMC' | 'CNC')[], accountLoginId: 'mechanist', addedAt: '', addedBy: '' },
    { id: cm, code: 'MCH-002', name: 'CNC worker', skills: ['CNC'] as ('VMC' | 'CNC')[], accountLoginId: 'other-mechanist', addedAt: '', addedBy: '' },
  ], machineJobs })
type Job = { key: string; material?: string; partRevision: number; queuedAt?: string; arriveMinutes?: number; status: string }

describe('PPC machine planning sheet', () => {
  it('gives each planned job its material, part revision, queue arrival and time until a piece reaches it', async () => {
    const database = workflowPool(fixture({ [`${a}/op-1`]: queued(v, vm, { queuedAt: '2026-12-10T05:00:00.000Z' }), [`${a}/op-2`]: queued(c, cm) }))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const plan = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      const [first, second] = plan.jobs as Job[]
      expect(first).toMatchObject({ material: 'EN8', partRevision: 0, queuedAt: '2026-12-10T05:00:00.000Z', arriveMinutes: 0 })
      // OP 2 can start once OP 1 has machined its first piece: one hour per piece.
      expect(second.arriveMinutes).toBe(60)
      expect(plan.machines.every((machine: { sequence?: unknown }) => machine.sequence === undefined)).toBe(true)
      // A piece OP 1 already finished is ready at OP 2 now.
      database.setState(fixture({ [`${a}/op-1`]: queued(v, vm, { status: 'Paused', completedPieces: 1, actualSeconds: 3600 }), [`${a}/op-2`]: queued(c, cm) }))
      const flowing = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      expect(flowing.jobs.find((job: Job) => job.key === `${a}/op-2`).arriveMinutes).toBe(0)
    } finally { await app.close() }
  })

  it('lets PPC start or stop one job in an emergency, with a reason and the shop-floor rules', async () => {
    const second: PartRecord = { ...part, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { ...part.ppc, operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '3:00' }] } }
    const database = workflowPool(fixture({ [`${a}/op-1`]: queued(v, vm), [`${a}/op-2`]: queued(c, cm), [`${b}/op-1`]: queued(v, vm) }, [part, second]))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc'), worker = await signIn(app, 'mechanist')
      const override = (headers: Record<string, string>, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/machine-plan/override', headers, payload })
      const start = { key: `${a}/op-1`, action: 'Start', expectedStatus: 'Queued', reason: 'Shop screen is down' }
      expect((await override(worker, start)).statusCode).toBe(403)
      // Piece flow: OP 2 has nothing to work on yet.
      expect((await override(ppc, { ...start, key: `${a}/op-2` })).json().error).toContain('Wait for OP 1')
      // The plan's order still holds: the shorter job is first on VMC-1, so the shaft cannot jump it.
      expect((await override(ppc, { ...start, key: `${b}/op-1` })).statusCode).toBe(409)
      expect((await override(ppc, { ...start, expectedStatus: 'Running' })).statusCode).toBe(409)
      const started = await override(ppc, { key: `${a}/op-1`, action: 'Start', expectedStatus: 'Queued' })
      expect(started.statusCode).toBe(200)
      expect(started.json().jobs.find((job: Job) => job.key === `${a}/op-1`).status).toBe('Running')
      expect((await override(ppc, { key: `${a}/op-1`, action: 'Stop', expectedStatus: 'Running' })).statusCode).toBe(400)
      const stopped = await override(ppc, { key: `${a}/op-1`, action: 'Stop', expectedStatus: 'Running', completedPieces: 1, reason: 'Spindle alarm on VMC-1' })
      expect(stopped.statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toMatchObject({ status: 'Stopped', completedPieces: 1, updatedBy: expect.any(String) })
      expect(database.getState().machineWorkEvents?.find((event) => event.key === `${a}/op-1` && event.action === 'Stop')).toMatchObject({ action: 'Stop', reason: 'Spindle alarm on VMC-1' })
      const [, partId, , , role, reason, changes] = database.getEvents().findLast((event) => (event as string[])[1] === a && (event as string[])[4] === 'PPC') as string[]
      expect({ partId, role, reason }).toEqual({ partId: a, role: 'PPC', reason: 'Spindle alarm on VMC-1' })
      expect(changes).toContain('Emergency stop by PPC for VMC worker')
      // Blocked work does not start, even in an emergency.
      database.setState(fixture({ [`${a}/op-1`]: queued(v, vm), [`${a}/op-2`]: queued(c, cm) }, [{ ...part, ppc: { ...part.ppc, material: { ...part.ppc.material!, status: 'Ordered' } } }]))
      expect((await override(ppc, start)).json().error).toBe('Waiting for material')
    } finally { await app.close() }
  })

  it('assigns one operation to a machine from the drawer with the operation sheet checks, guarded by the part revision', async () => {
    const database = workflowPool(fixture({ [`${a}/op-1`]: queued(v, vm) }))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const assign = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/machine-plan/assign', headers: ppc, payload })
      expect((await assign({ key: `${a}/op-2`, partRevision: 0, machineId: v })).json().error).toContain('active CNC machine')
      // A machinist is never chosen per operation: the machine's machinist runs it.
      expect((await assign({ key: `${a}/op-2`, partRevision: 0, machineId: c, machinistId: cm })).statusCode).toBe(400)
      expect((await assign({ key: `${a}/op-2`, partRevision: 0, machineId: c })).statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-2`]).toMatchObject({ machineId: c, status: 'Queued', queuedAt: expect.any(String) })
      expect(database.getState().parts[0].revision).toBe(1)
      // VMC-1 took its machinist from its older operation; CNC-1 has none yet.
      const plan = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      expect(plan.jobs.find((job: Job) => job.key === `${a}/op-1`)).toMatchObject({ machinistId: vm })
      expect(plan.jobs.find((job: Job) => job.key === `${a}/op-2`).blocker).toBe('Assign a machinist to CNC-1 in Machine settings')
      // The planner's view is now out of date.
      expect((await assign({ key: `${a}/op-2`, partRevision: 0, machineId: null })).statusCode).toBe(409)
      const saved = await assign({ key: `${a}/op-2`, partRevision: 1, machineId: null })
      expect(saved.statusCode).toBe(200)
      expect(saved.json().jobs.find((job: Job) => job.key === `${a}/op-2`)).toMatchObject({ partRevision: 2, blocker: 'Assign a physical machine' })
      const [, , , , role, , changes] = database.getEvents().at(-1) as string[]
      expect(role).toBe('PPC')
      expect(JSON.parse(changes)).toEqual([{ field: 'Operation 2 machine', before: 'CNC-1', after: 'No machine' }])
      expect((await assign({ key: `${a}/op-2`, partRevision: 2, machineId: null })).json().error).toContain('different machine')
    } finally { await app.close() }
  })

  it('shows a saved sequence on its machine and puts the machine back on automatic ranking after review', async () => {
    const second: PartRecord = { ...part, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { ...part.ppc, operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '3:00' }] } }
    const database = workflowPool(fixture({ [`${a}/op-1`]: queued(v, vm), [`${a}/op-2`]: queued(c, cm), [`${b}/op-1`]: queued(c, cm) }, [part, second]))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const cnc = (plan: { machines: { id: string; queueToken: string; sequence?: { by: string } }[] }) => plan.machines.find((machine) => machine.id === c)!
      const plan = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      const reset = (url: string, token: string) => app.inject({ method: 'POST', url, headers: ppc, payload: { machineId: c, token } })
      expect((await reset('/api/machine-plan/reset/preview', cnc(plan).queueToken)).json().error).toContain('automatic ranking')
      const moved = (await app.inject({ method: 'POST', url: '/api/machine-plan/move', headers: ppc, payload: { token: cnc(plan).queueToken, key: `${a}/op-2`, before: `${b}/op-1` } })).json()
      expect(cnc(moved).sequence?.by).toEqual(expect.any(String))
      expect((await reset('/api/machine-plan/reset/preview', cnc(plan).queueToken)).statusCode).toBe(409)
      const preview = await reset('/api/machine-plan/reset/preview', cnc(moved).queueToken)
      expect(preview.statusCode).toBe(200)
      expect(cnc(preview.json().after).sequence).toBeUndefined()
      expect(database.getState().machinePriorities?.[c]).toBeDefined()
      const saved = await reset('/api/machine-plan/reset', cnc(moved).queueToken)
      expect(saved.statusCode).toBe(200)
      expect(database.getState().machinePriorities?.[c]).toBeUndefined()
      expect(cnc(saved.json()).sequence).toBeUndefined()
    } finally { await app.close() }
  })
})
