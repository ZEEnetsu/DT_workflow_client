import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'
import { pieceLedger } from '../../src/modules/workflow/application/quality.js'
import { qualityBoardPart } from '../../src/modules/workflow/application/quality-views.js'

const a = '11111111-1111-4111-8111-111111111111', b = '66666666-6666-4666-8666-666666666666', v = '22222222-2222-4222-8222-222222222222', c = '33333333-3333-4333-8333-333333333333'
const vm = '44444444-4444-4444-8444-444444444444', cm = '55555555-5555-4555-8555-555555555555'
const part: PartRecord = { id: a, machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'drawing', name: 'plate.pdf', type: 'PDF', attachedAt: '' },
  ppc: { route: 'In-house', material: { supplier: 'Steel', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: '' },
    operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30' }] }, revision: 0 }
const fixture = () => ({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' as const }], parts: [part],
  shopMachines: [
    { id: v, code: 'VMC-1', type: 'VMC' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' },
    { id: c, code: 'CNC-1', type: 'CNC' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' },
  ], machinists: [
    { id: vm, code: 'MCH-001', name: 'VMC worker', skills: ['VMC', 'CNC'], accountLoginId: 'mechanist', addedAt: '', addedBy: '' },
    { id: cm, code: 'MCH-002', name: 'CNC worker', skills: ['CNC'], accountLoginId: 'other-mechanist', addedAt: '', addedBy: '' },
  ] })

describe('physical machine planning and work', () => {
  it('appends a whole-batch operation after work starts without changing prior jobs', async () => {
    const base = fixture()
    const old = { machineId: v, machinistId: vm, status: 'Running' as const, completedPieces: 0, actualSeconds: 37, startedAt: new Date().toISOString() }
    const database = workflowPool({ ...base, machineJobs: { [`${a}/op-1`]: old } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const { revision } = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      const steps = [
        { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm },
        { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: null, machinistId: null },
        { type: 'CNC', hoursPerPiece: '0:15', machineId: c, machinistId: cm },
      ]
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { revision, parts: [{ partId: a, partRevision: 0, steps }] } })
      expect(saved.statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations?.map((step) => step.id)).toEqual(['op-1', 'op-2', 'op-3'])
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toEqual(old)
      expect(database.getState().machineJobs?.[`${a}/op-3`]).toMatchObject({ status: 'Queued', machineId: c, machinistId: cm })
      expect(saved.json().plan.jobs.find((job: { stepId: string }) => job.stepId === 'op-3').previousKey).toBe(`${a}/op-2`)
    } finally { await app.close() }
  })

  it('supersedes an all-OK Quality handoff when appending after the former final step', async () => {
    const base = fixture()
    const lot = { id: 'old-quality', round: 1, source: 'In-house machining' as const, qty: 2, deliveredAt: '2026-12-08T10:00:00.000Z', deliveredBy: 'Worker',
      verdict: { counts: { ok: 2, rework: 0, reject: 0 }, findings: {}, at: '2026-12-08T11:00:00.000Z', by: 'Quality', byId: 'quality' } }
    const database = workflowPool({ ...base, parts: [{ ...part, quality: { revision: 1, lots: [lot], reworks: [], issues: [] } }],
      machineJobs: { [`${a}/op-1`]: { machineId: v, machinistId: vm, status: 'Finished' as const, completedPieces: 2, actualSeconds: 7200 },
        [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Finished' as const, completedPieces: 2, actualSeconds: 1800 } } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const { revision } = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      const steps = [
        { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm },
        { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm },
        { type: 'VMC', hoursPerPiece: '0:15', machineId: v, machinistId: vm },
      ]
      const save = (reinspect?: { qualityRevision: number }) => app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { revision, parts: [{ partId: a, partRevision: 0, steps, ...(reinspect ? { reinspect } : {}) }] } })
      // Withdrawing Quality's approved lot needs PPC's review, at the Quality revision PPC saw.
      const unreviewed = await save()
      expect(unreviewed.statusCode).toBe(409)
      expect(unreviewed.json().error).toContain('reinspection')
      expect((await save({ qualityRevision: 0 })).statusCode).toBe(409)
      expect(database.getState().parts[0].quality?.lots[0].supersededAt).toBeUndefined()
      const saved = await save({ qualityRevision: 1 })
      expect(saved.statusCode).toBe(200)
      const updated = database.getState().parts[0]
      expect(updated.quality?.lots[0].supersededAt).toEqual(expect.any(String))
      expect(updated.quality?.revision).toBe(2)
      expect(pieceLedger(updated).ok).toBe(0)
      expect(qualityBoardPart(database.getState(), updated).supersededLots?.[0].verdict?.counts.ok).toBe(2)
      const worker = await signIn(app, 'mechanist')
      const start = await app.inject({ method: 'POST', url: '/api/my-work/action', headers: worker,
        payload: { revision: saved.json().plan.revision, key: `${a}/op-3`, action: 'Start' } })
      expect(start.statusCode).toBe(200)
      const finish = await app.inject({ method: 'POST', url: '/api/my-work/action', headers: worker,
        payload: { revision: start.json().revision, key: `${a}/op-3`, action: 'Finish' } })
      expect(finish.statusCode).toBe(200)
      expect(database.getState().parts[0].quality?.lots).toHaveLength(2)
      expect(database.getState().parts[0].quality?.lots[1]).toMatchObject({ source: 'In-house machining', qty: 2 })
    } finally { await app.close() }
  })

  it('rejects an append with Quality rework or an Assembly build without saving another part', async () => {
    const lot = { id: 'old-quality', round: 1, source: 'In-house machining' as const, qty: 2, deliveredAt: '2026-12-08T10:00:00.000Z', deliveredBy: 'Worker',
      verdict: { counts: { ok: 2, rework: 0, reject: 0 }, findings: {}, at: '2026-12-08T11:00:00.000Z', by: 'Quality', byId: 'quality' } }
    const extra = { ...part, id: b, partNo: '5069-001-002', ppc: { ...part.ppc, operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:30' }] } }
    for (const blocked of ['rework', 'assembly'] as const) {
      const base = fixture()
      const badLot = blocked === 'rework' ? { ...lot, verdict: { ...lot.verdict, counts: { ok: 1, rework: 1, reject: 0 } } } : lot
      const database = workflowPool({ ...base, parts: [{ ...part, quality: { revision: 1, lots: [badLot], reworks: [], issues: [] } }, extra],
        assemblyBuilds: blocked === 'assembly' ? { '5069:001:1': { machineCode: '5069', assemblyCode: '001', serial: 1, status: 'In build' as const,
          startedAt: '2026-12-08T12:00:00.000Z', startedBy: 'Assembler', revision: 0 } } : {},
        machineJobs: { [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Finished' as const, completedPieces: 2, actualSeconds: 1800 } } })
      const { app } = await testApp({ pool: database.pool })
      try {
        const ppc = await signIn(app, 'ppc')
        const { revision } = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
        const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
          payload: { revision, parts: [
            { partId: b, partRevision: 0, reinspect: { qualityRevision: 1 }, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:30', machineId: null, machinistId: null },
              { type: 'VMC', hoursPerPiece: '0:15', machineId: v, machinistId: vm }] },
            { partId: a, partRevision: 0, reinspect: { qualityRevision: 1 }, steps: [
              { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: null, machinistId: null },
              { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm },
              { type: 'VMC', hoursPerPiece: '0:15', machineId: v, machinistId: vm }] },
          ] } })
        expect(saved.statusCode).toBe(409)
        expect(saved.json().error).toContain(blocked === 'assembly' ? 'Assembly' : 'Quality')
        expect(database.getState().parts[1].ppc.operations).toHaveLength(1)
        expect(database.getState().parts[0].quality?.lots[0].supersededAt).toBeUndefined()
      } finally { await app.close() }
    }
  })
  it('saves route cells and assignments atomically, including a newly numbered step', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const revision = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json().revision
      const steps = [
        { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm },
        { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm },
        { type: 'CNC', hoursPerPiece: '0:45', machineId: c, machinistId: cm },
      ]
      const body = { revision, parts: [{ partId: a, partRevision: 0, steps }] }
      const mechanist = await signIn(app, 'mechanist')
      expect((await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: mechanist, payload: body })).statusCode).toBe(403)
      const invalid = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { ...body, parts: [{ ...body.parts[0], steps: [steps[0], { ...steps[1], machineId: v }, steps[2]] }] } })
      expect(invalid.statusCode).toBe(400)
      expect(database.getState().parts[0].ppc.operations).toHaveLength(2)
      expect(database.getState().machineJobs ?? {}).toEqual({})
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc, payload: body })
      expect(saved.statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations?.map((step) => step.id)).toEqual(['op-1', 'op-2', 'op-3'])
      expect(database.getState().machineJobs?.[`${a}/op-3`]).toMatchObject({ machineId: c, machinistId: cm })
      expect(Date.parse(database.getState().machineJobs?.[`${a}/op-3`]?.queuedAt ?? '')).not.toBeNaN()
      // The route change and the assignment change are both in the part's history, and the part revision moves once.
      expect(database.getState().audit).toHaveLength(2)
      expect(database.getState().audit.flatMap((event) => (event.changes as { field: string }[]).map((change) => change.field))).toContain('Operation 1 machine')
      expect(database.getState().parts[0].revision).toBe(1)
    } finally { await app.close() }
  })

  it('reorders queued cards without losing assignments and rejects a route with work history', async () => {
    const base = fixture()
    const jobs = {
      [`${a}/op-1`]: { machineId: v, machinistId: vm, queuedAt: '2026-12-07T08:00:00.000Z', status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 },
      [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 },
    }
    const database = workflowPool({ ...base, machineJobs: jobs })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const revision = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json().revision
      const steps = [
        { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm },
        { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm },
      ]
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { revision, parts: [{ partId: a, partRevision: 0, steps }] } })
      expect(saved.statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations?.map((step) => step.id)).toEqual(['op-2', 'op-1'])
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toMatchObject({ machineId: v, machinistId: vm })
      expect(database.getState().machineJobs?.[`${a}/op-1`]?.queuedAt).toBe('2026-12-07T08:00:00.000Z')
      const started = database.getState()
      started.machineJobs![`${a}/op-1`].status = 'Running'
      database.setState(started)
      const blocked = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { revision: saved.json().plan.revision, parts: [{ partId: a, partRevision: 1, steps: [...steps].reverse() }] } })
      expect(blocked.statusCode).toBe(409)
      expect(database.getState().parts[0].ppc.operations?.map((step) => step.id)).toEqual(['op-2', 'op-1'])
    } finally { await app.close() }
  })
  it('saves multiple parts in one assignment revision and rejects an invalid set without partial changes', async () => {
    const second: PartRecord = { ...part, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { ...part.ppc,
      operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:45' }] } }
    const base = fixture()
    const database = workflowPool({ ...base, parts: [part, second] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const parts = [
        { partId: a, partRevision: 0, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm }] },
        { partId: b, partRevision: 0, steps: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:45', machineId: c, machinistId: cm }] },
      ]
      const save = (payload: unknown) => app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc, payload })
      const invalid = await save({ parts: [parts[0], { ...parts[1], steps: [{ ...parts[1].steps[0], machineId: v }] }] })
      expect(invalid.statusCode).toBe(400)
      expect(database.getState().machineJobs ?? {}).toEqual({})
      const saved = await save({ parts })
      expect(saved.statusCode).toBe(200)
      expect(Object.keys(database.getState().machineJobs ?? {})).toHaveLength(3)
      expect(database.getState().machineJobs?.[`${b}/op-1`]?.queuedAt).toEqual(expect.any(String))
      // Each part's revision guards its assignments: a second save from the same old view is refused.
      const stale = await save({ parts: [{ ...parts[1], steps: [{ ...parts[1].steps[0], machinistId: vm }] }] })
      expect(stale.statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('treats a direct machine reassignment as a new queue arrival', async () => {
    const oldArrival = '2026-12-07T08:00:00.000Z'
    const secondVmc = '77777777-7777-4777-8777-777777777777'
    const base = fixture()
    const database = workflowPool({ ...base, shopMachines: [...base.shopMachines,
      { id: secondVmc, code: 'VMC-2', type: 'VMC' as const, status: 'Active' as const, revision: 0, createdAt: '', createdBy: '' }],
    machineJobs: { [`${a}/op-1`]: { machineId: v, machinistId: vm, queuedAt: oldArrival, status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 } } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const save = (partRevision: number, machineId: string) => app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { parts: [{ partId: a, partRevision, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId, machinistId: vm }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: null, machinistId: null }] }] } })
      const same = await save(0, v)
      expect(same.statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-1`]?.queuedAt).toBe(oldArrival)
      expect(database.getState().parts[0].revision ?? 0).toBe(0)
      const moved = await save(0, secondVmc)
      expect(moved.statusCode).toBe(200)
      expect(Date.parse(database.getState().machineJobs?.[`${a}/op-1`]?.queuedAt ?? '')).toBeGreaterThan(Date.parse(oldArrival))
    } finally { await app.close() }
  })

  it('adds a newly planned batch part after older ready work when its operation sheet is saved', async () => {
    const older: PartRecord = { ...part, quantity: 1, ppc: { ...part.ppc, operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '2:00' }] } }
    const newer: PartRecord = { ...older, id: b, partNo: '5069-001-002', partName: 'New plate', ppc: { ...older.ppc,
      operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:10' }] } }
    const base = fixture()
    const database = workflowPool({ ...base, parts: [older, newer], machineJobs: {
      [`${a}/op-1`]: { machineId: v, machinistId: vm, queuedAt: '2026-12-07T08:00:00.000Z', status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 },
    } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const revision = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json().revision
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { revision, parts: [{ partId: b, partRevision: 0, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:10', machineId: v, machinistId: vm }] }] } })
      expect(saved.statusCode).toBe(200)
      const jobs = saved.json().plan.jobs
      const first = jobs.find((job: { partId: string }) => job.partId === a)
      const added = jobs.find((job: { partId: string }) => job.partId === b)
      expect(added.startMinutes).toBe(first.finishMinutes)
      expect(saved.json().plan.machines.find((machine: { id: string }) => machine.id === v).queueClearMinutes).toBe(130)
      expect(database.getState().machineJobs?.[`${b}/op-1`]?.queuedAt).toEqual(expect.any(String))
    } finally { await app.close() }
  })

  it('requires the first automatically scheduled job to start before a later job', async () => {
    const second: PartRecord = { ...part, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { ...part.ppc,
      operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '3:00' }] } }
    const base = fixture()
    const database = workflowPool({ ...base, parts: [part, second], machineJobs: {
      [`${a}/op-1`]: { machineId: v, machinistId: vm, status: 'Queued', completedPieces: 0, actualSeconds: 0 },
      [`${b}/op-1`]: { machineId: v, machinistId: vm, status: 'Queued', completedPieces: 0, actualSeconds: 0 },
    } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const worker = await signIn(app, 'mechanist')
      const own = (await app.inject({ method: 'GET', url: '/api/my-work', headers: worker })).json()
      const later = own.jobs.find((job: { key: string }) => job.key === `${b}/op-1`)
      expect(later.startMinutes).toBeGreaterThan(0)
      const attempted = await app.inject({ method: 'POST', url: '/api/my-work/action', headers: worker,
        payload: { revision: own.revision, key: later.key, action: 'Start' } })
      expect(attempted.statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('previews sequence damage without saving and enforces a saved PPC priority at Start', async () => {
    const second: PartRecord = { ...part, id: b, partNo: '5069-001-002', partName: 'Shaft', ppc: { ...part.ppc,
      operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '3:00' }] } }
    const base = fixture()
    const database = workflowPool({ ...base, parts: [part, second], machinists: [
      { ...base.machinists[0], accountLoginId: 'other-mechanist' }, { ...base.machinists[1], accountLoginId: 'mechanist' },
    ], machineJobs: {
      [`${a}/op-1`]: { machineId: v, machinistId: vm, status: 'Queued', completedPieces: 0, actualSeconds: 0 },
      [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Queued', completedPieces: 0, actualSeconds: 0 },
      [`${b}/op-1`]: { machineId: c, machinistId: cm, status: 'Queued', completedPieces: 0, actualSeconds: 0 },
    } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc'), worker = await signIn(app, 'mechanist')
      const original = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      const token = original.machines.find((item: { code: string }) => item.code === 'CNC-1').queueToken
      const move = { token, key: `${a}/op-2`, before: `${b}/op-1` }
      // A token from before the queue changed is refused.
      expect((await app.inject({ method: 'POST', url: '/api/machine-plan/preview', headers: ppc, payload: { ...move, token: 'old' } })).statusCode).toBe(409)
      const preview = await app.inject({ method: 'POST', url: '/api/machine-plan/preview', headers: ppc, payload: move })
      expect(preview.statusCode).toBe(200)
      const before = preview.json().before.machines.find((item: { code: string }) => item.code === 'CNC-1')
      const after = preview.json().after.machines.find((item: { code: string }) => item.code === 'CNC-1')
      expect(after.idleMinutes).toBeGreaterThan(before.idleMinutes)
      expect(database.getState().machinePriorities).toBeUndefined()
      const saved = await app.inject({ method: 'POST', url: '/api/machine-plan/move', headers: ppc, payload: move })
      expect(saved.statusCode).toBe(200)
      const attempted = await app.inject({ method: 'POST', url: '/api/my-work/action', headers: worker,
        payload: { revision: saved.json().revision, key: `${b}/op-1`, action: 'Start' } })
      expect(attempted.statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('keeps PPC assignments private, enforces operation precedence and hands the final batch to Quality', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc'), mechanist = await signIn(app, 'mechanist')
      expect((await app.inject({ method: 'GET', url: '/api/machine-plan', headers: mechanist })).statusCode).toBe(403)
      const plan = () => app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })
      const first = (await plan()).json()
      expect(first.jobs.map((job: { type: string }) => job.type)).toEqual(['VMC', 'CNC'])
      const assigned = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { parts: [{ partId: a, partRevision: 0, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: vm }] }] } })
      expect(assigned.statusCode).toBe(200)
      const own = (await app.inject({ method: 'GET', url: '/api/my-work', headers: mechanist })).json()
      expect(own.jobs.map((job: { key: string }) => job.key)).toEqual([`${a}/op-1`, `${a}/op-2`])
      const action = async (revision: number, key: string, name: string, completedPieces?: number) => app.inject({ method: 'POST', url: '/api/my-work/action', headers: mechanist,
        payload: { revision, key, action: name, ...(completedPieces === undefined ? {} : { completedPieces }) } })
      expect((await action(own.revision, `${a}/op-2`, 'Start')).statusCode).toBe(409)
      const started = await action(own.revision, `${a}/op-1`, 'Start')
      expect(started.statusCode).toBe(200)
      const paused = await action(started.json().revision, `${a}/op-1`, 'Pause')
      expect(paused.statusCode).toBe(200)
      const stopped = await action(paused.json().revision, `${a}/op-1`, 'Stop', 1)
      expect(stopped.statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toMatchObject({ status: 'Stopped', completedPieces: 1 })
      const restarted = await action(stopped.json().revision, `${a}/op-1`, 'Start')
      const finished = await action(restarted.json().revision, `${a}/op-1`, 'Finish')
      expect(finished.statusCode).toBe(200)
      expect(database.getState().parts[0].quality?.lots ?? []).toHaveLength(0)
      expect((await plan()).json().jobs.find((job: { stepId: string }) => job.stepId === 'op-2').startMinutes).toBe(0)
      const secondStarted = await action(finished.json().revision, `${a}/op-2`, 'Start')
      expect(secondStarted.statusCode).toBe(200)
      const secondFinished = await action(secondStarted.json().revision, `${a}/op-2`, 'Finish')
      expect(secondFinished.statusCode).toBe(200)
      expect(database.getState().parts[0].quality?.lots[0]).toMatchObject({ source: 'In-house machining', qty: 2 })
      expect(database.getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'quality', title: expect.stringContaining('Machining complete') })]))
    } finally { await app.close() }
  })

  it('lets pieces flow to the next operation, records progress and keeps shop-floor actions free of unrelated writes', async () => {
    const base = fixture()
    const database = workflowPool({ ...base, parts: [{ ...part, quantity: 3 }], machineJobs: {
      [`${a}/op-1`]: { machineId: v, machinistId: vm, status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 },
      [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Queued' as const, completedPieces: 0, actualSeconds: 0 },
    } })
    const { app } = await testApp({ pool: database.pool })
    // The harness has one Mechanist login: hand it from the VMC worker to the CNC worker and back.
    const linkTo = (id: string) => { const next = database.getState(); next.machinists = next.machinists!.map((person) => ({ ...person, accountLoginId: person.id === id ? 'mechanist' : 'nobody' })); database.setState(next) }
    try {
      const worker = await signIn(app, 'mechanist')
      const act = (key: string, action: string, extra: Record<string, unknown> = {}) =>
        app.inject({ method: 'POST', url: '/api/my-work/action', headers: worker, payload: { key, action, ...extra } })
      expect((await act(`${a}/op-1`, 'Start', { revision: 0 })).statusCode).toBe(200)
      // An unrelated write elsewhere does not refuse a stale page's action.
      database.setState({ ...database.getState(), audit: [{ id: 'other-write' }] })
      const recorded = await act(`${a}/op-1`, 'Record', { completedPieces: 1, revision: 0, expectedStatus: 'Running' })
      expect(recorded.statusCode).toBe(200)
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toMatchObject({ status: 'Running', completedPieces: 1 })
      // The job's own status still guards a stale action.
      expect((await act(`${a}/op-1`, 'Pause', { expectedStatus: 'Paused' })).statusCode).toBe(409)
      linkTo(cm)
      // OP2 starts on the finished piece while OP1 keeps running: no waiting for the whole batch.
      expect((await act(`${a}/op-2`, 'Start')).statusCode).toBe(200)
      expect((await act(`${a}/op-2`, 'Record', { completedPieces: 2 })).json().error).toContain('Only 1 pieces')
      expect((await act(`${a}/op-2`, 'Finish')).json().error).toContain('OP 1 must finish')
      linkTo(vm)
      expect((await act(`${a}/op-1`, 'Finish')).statusCode).toBe(200)
      linkTo(cm)
      expect((await act(`${a}/op-2`, 'Finish')).statusCode).toBe(200)
      expect(database.getState().parts[0].quality?.lots[0]).toMatchObject({ source: 'In-house machining', qty: 3 })
      // Shop-floor history goes to the part's history, and each machine keeps its worked total.
      expect(database.getEvents().filter((event) => (event as unknown[])[4] === 'Mechanist')).toHaveLength(5)
      expect(database.getState().shopMachines?.every((machine) => typeof machine.workedSeconds === 'number')).toBe(true)
      expect(database.getState().machineWorkEvents).toHaveLength(5)
    } finally { await app.close() }
  })

  it('refuses to delete or complete an order with machine work on it, and a stranded job holds no machine', async () => {
    const second: PartRecord = { ...part, id: b, machineCode: '5070', partNo: '5070-001-001', ppc: { ...part.ppc, operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }] } }
    const base = fixture()
    const running = { machineId: v, machinistId: vm, status: 'Running' as const, completedPieces: 0, actualSeconds: 0, startedAt: new Date().toISOString() }
    const database = workflowPool({ ...base, machines: [...base.machines, { code: '5070', name: 'Old', status: 'Deleted' as const }], parts: [part, second],
      machineJobs: { [`${a}/op-1`]: running, [`${b}/op-1`]: { ...running, machinistId: cm } } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      for (const action of ['delete', 'complete']) {
        const refused = await app.inject({ method: 'POST', url: `/api/projects/5069/${action}`, headers: director, payload: { revision: 0, ...(action === 'delete' ? { reason: 'Customer cancelled the order' } : {}) } })
        expect(refused.statusCode).toBe(409)
        expect(refused.json().error).toContain('Machine work is running or paused on 5069-001-001')
      }
      // The job stranded on deleted order 5070 neither holds VMC-1 nor the CNC worker.
      const state = database.getState()
      state.machineJobs![`${a}/op-1`] = { machineId: v, machinistId: vm, status: 'Queued', completedPieces: 0, actualSeconds: 0 }
      database.setState(state)
      const started = await app.inject({ method: 'POST', url: '/api/my-work/action', headers: await signIn(app, 'mechanist'), payload: { key: `${a}/op-1`, action: 'Start' } })
      expect(started.statusCode).toBe(200)
    } finally { await app.close() }
  })

  it('refuses assignment changes on an order on hold and never hands a removed operation id to a new one', async () => {
    const base = fixture()
    const database = workflowPool({ ...base, machines: [{ ...base.machines[0], status: 'On hold' as const }],
      machineJobs: { [`${a}/op-2`]: { machineId: c, machinistId: cm, status: 'Queued' as const, completedPieces: 0, actualSeconds: 0, queuedAt: '2026-12-07T08:00:00.000Z' } } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const held = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { parts: [{ partId: a, partRevision: 0, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: v, machinistId: vm }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: c, machinistId: cm }] }] } })
      expect(held.statusCode).toBe(409)
      expect(held.json().error).toContain('on hold')
      expect(database.getState().machineJobs?.[`${a}/op-1`]).toBeUndefined()
      database.setState({ ...database.getState(), machines: [{ ...base.machines[0], status: 'Active' }] })
      // Remove OP2, then add an operation: it gets op-3, not op-2 with the old job's queue place.
      const removed = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { parts: [{ partId: a, partRevision: 0, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: null, machinistId: null }] }] } })
      expect(removed.statusCode).toBe(200)
      const added = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc,
        payload: { parts: [{ partId: a, partRevision: 1, steps: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: null, machinistId: null }, { type: 'CNC', hoursPerPiece: '0:30', machineId: null, machinistId: null }] }] } })
      expect(added.statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations?.map((step) => step.id)).toEqual(['op-1', 'op-3'])
    } finally { await app.close() }
  })
})
