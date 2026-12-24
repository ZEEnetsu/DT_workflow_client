import { describe, expect, it } from 'vitest'
import { assertOperationPlanClearAllowed, clearOperationPlan, inspectOperationPlan, purgeOperationHistoryRows, startsAfterClear } from '../../src/modules/workflow/application/clear-operation-plan.js'
import { emptyState, usedStepIds, withLockedState, type MachineJobRecord, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333'
const vmc = '44444444-4444-4444-8444-444444444444', cnc = '55555555-5555-4555-8555-555555555555', worker = '66666666-6666-4666-8666-666666666666'
const part = (id: string, machineCode: string, partNo: string, steps: { id: string; type: 'CNC' | 'VMC'; hoursPerPiece: string }[]): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: `Plate ${partNo}`, assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '',
  drawnBy: 'Designer', revision: 3, drawing: { id: `${partNo}.pdf`, name: `${partNo}.pdf`, type: 'PDF', attachedAt: '2026-12-01' },
  ppc: { route: 'In-house', material: { supplier: 'Steel', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: '' }, operations: steps },
} as PartRecord)
const job = (machineId: string, extra: Partial<MachineJobRecord> = {}): MachineJobRecord => ({ machineId, status: 'Queued', completedPieces: 0, actualSeconds: 0, queuedAt: '2026-12-20T05:00:00Z', ...extra })

const state = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5069', modelCode: '5069', orderNo: 1, name: 'Press', status: 'Active', serials: [1] },
    { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Press', status: 'Active', serials: [2] },
  ],
  shopMachines: [
    { id: cnc, code: 'CNC-01', type: 'CNC', status: 'Active', machinistId: worker, revision: 0, createdAt: '2026-12-01', createdBy: 'Director' },
    { id: vmc, code: 'VMC-01', type: 'VMC', status: 'Active', machinistId: worker, revision: 0, workedSeconds: 500, createdAt: '2026-12-01', createdBy: 'Director' },
  ],
  machinists: [{ id: worker, code: 'MCH-001', name: 'Ravi', skills: ['VMC', 'CNC'], addedAt: '', addedBy: '' }],
  parts: [
    part(A, '5069', '5069-001-001', [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }, { id: 'op-2', type: 'VMC', hoursPerPiece: '0:15' }]),
    part(B, '5069', '5069-001-002', []),
    part(C, '5069-2', '5069-001-001', [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }]),
  ],
  machineJobs: { [`${A}/op-1`]: job(cnc), [`${A}/op-2`]: job(vmc), [`${C}/op-1`]: job(cnc, { status: 'Finished', completedPieces: 2, actualSeconds: 3600 }) },
  machinePriorities: { [cnc]: { edges: [{ before: `${C}/op-1`, after: `${A}/op-1` }], updatedAt: '2026-12-20', updatedBy: 'PPC' } },
  operationQueues: {
    '5069': { revision: 4, items: [{ partId: A, stepId: 'op-1' }, { partId: A, stepId: 'op-2' }] },
    '5069-2': { revision: 1, items: [{ partId: C, stepId: 'op-1' }] },
  },
  machineWorkEvents: [{ id: 'e1', key: `${C}/op-1`, action: 'Done', at: '2026-12-21T10:00:00Z', actorId: 'u1', actor: 'Ravi', machineId: cnc, completedPieces: 2, elapsedSeconds: 3600 }],
})

describe('clearing one order\'s operation planning', () => {
  it('lists the order\'s parts with operations or machine jobs, and allows planning that has no shop-floor work', () => {
    const preview = inspectOperationPlan(state(), '5069')
    expect(preview.parts.map((item) => [item.part.partNo, item.steps.length, item.jobs, item.machines, item.worked, item.inQuality])).toEqual([['5069-001-001', 2, 2, ['CNC-01', 'VMC-01'], 0, false]])
    expect(() => assertOperationPlanClearAllowed(preview)).not.toThrow()
    expect(() => inspectOperationPlan(state(), '5099')).toThrow('Order 5099 does not exist. Orders: 5069, 5069-2.')
  })

  it('never clears shop-floor work or pieces with Quality: no override, nothing changes', () => {
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(state(), '5069-2'))).toThrow('Machine work was already recorded on 5069-001-001. No data changed.')
    const paused = state()
    paused.machineJobs![`${A}/op-2`] = job(vmc, { status: 'Paused', completedPieces: 1, actualSeconds: 600 })
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(paused, '5069'))).toThrow('Machine work is running or paused on 5069-001-001. No data changed.')
    const stopped = state()
    stopped.machineJobs![`${A}/op-1`] = job(cnc, { status: 'Stopped' })
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(stopped, '5069'))).toThrow('Machine work was already recorded on 5069-001-001.')
    const handed = state()
    handed.parts[0] = { ...handed.parts[0], quality: { revision: 1, reworks: [], issues: [], lots: [{ id: 'lot-1', round: 1, source: 'In-house machining', qty: 2, deliveredAt: '2026-12-21', deliveredBy: 'Ravi' }] } } as PartRecord
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(handed, '5069'))).toThrow('(pieces are with Quality)')
  })

  it('empties operations, queued jobs, queue places and job order of that order only', () => {
    const before = state()
    const after = clearOperationPlan(before, inspectOperationPlan(before, '5069'), 'Production server script', 'Operation planning cleared by server script', '2026-12-24T10:00:00Z')
    const a = after.parts.find((item) => item.id === A)!
    expect(a.ppc).toMatchObject({ route: 'In-house', operations: [], material: before.parts[0].ppc.material })
    expect(a.revision).toBe(4)
    expect(a.retiredStepIds).toEqual(['op-1', 'op-2'])
    expect(usedStepIds(after, a)).toEqual(['op-1', 'op-2'])
    // 5069-2 keeps its finished work, its place in the CNC's queue and its operations.
    expect(after.machineJobs).toEqual({ [`${C}/op-1`]: before.machineJobs![`${C}/op-1`] })
    expect(after.machinePriorities![cnc].edges).toEqual([])
    expect(after.operationQueues).toEqual({ '5069': { revision: 5, items: [] }, '5069-2': before.operationQueues!['5069-2'] })
    expect(after.parts.filter((item) => item.id !== A)).toEqual(before.parts.filter((item) => item.id !== A))
    // Machine totals and the work log are untouched: the CNC's hour came from 5069-2's finished job.
    expect(after.shopMachines!.map((machine) => [machine.code, machine.workedSeconds, machine.machinistId])).toEqual([['CNC-01', 3600, worker], ['VMC-01', 500, worker]])
    expect(after.machineWorkEvents).toEqual(before.machineWorkEvents)
    expect(after.audit[0]).toMatchObject({ partId: A, actor: 'Production server script', role: 'Admin', changes: [{ field: 'Operation planning', before: 'OP1 CNC 0:30 · OP2 VMC 0:15', after: 'Cleared' }] })
    expect(inspectOperationPlan(after, '5069').parts).toEqual([])
  })

  it('with history, removes a received part\'s work, work log, operation history and machine time; Quality keeps its lot', () => {
    const before = state()
    const lot = { id: 'lot-1', round: 1, source: 'In-house machining', qty: 2, deliveredAt: '2026-12-21', deliveredBy: 'Ravi' }
    before.parts[2] = { ...before.parts[2], quality: { revision: 1, reworks: [], issues: [], lots: [lot] } } as PartRecord
    const plan = (status: string, operations: unknown[]) => JSON.stringify({ route: 'In-house', material: { supplier: 'Steel', status }, operations })
    const op = [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }]
    before.audit = [
      { id: 'h1', partId: C, role: 'PPC', at: '2026-12-21T09:00:00Z', changes: [{ field: 'Operation 1 machine', before: 'No machine', after: 'CNC-01' }] },
      { id: 'h2', partId: C, role: 'PPC', at: '2026-12-20T09:00:00Z', changes: [{ field: 'ppc', before: plan('Received', []), after: plan('Received', op) }] },
      { id: 'h3', partId: C, role: 'PPC', at: '2026-12-19T09:00:00Z', changes: [{ field: 'ppc', before: plan('Ordered', []), after: plan('Received', op) }] },
      { id: 'h4', partId: C, role: 'Designer', at: '2026-12-18T09:00:00Z', changes: [{ field: 'Part name', before: 'Plate', after: 'Plate 5069-001-001' }] },
      { id: 'h5', partId: C, role: 'Admin', at: '2026-12-17T09:00:00Z', changes: [{ field: 'Operation planning', before: 'OP1 VMC', after: 'Cleared' }] },
      { id: 'h6', partId: A, role: 'PPC', at: '2026-12-21T09:00:00Z', changes: [{ field: 'Operation 1 machine', before: 'No machine', after: 'CNC-01' }] },
    ]
    const inspection = inspectOperationPlan(before, '5069-2', 'history')
    expect(inspection.wipeIds).toEqual([C])
    expect(inspection.parts.map((item) => [item.part.partNo, item.wipe, item.worked, item.inQuality, item.workLog, item.history])).toEqual([['5069-001-001', true, 1, true, 1, 4]])
    expect(() => assertOperationPlanClearAllowed(inspection)).not.toThrow()
    const after = clearOperationPlan(before, inspection, 'Production server script', 'Operation planning cleared by server script', '2026-12-24T10:00:00Z')
    const c = after.parts.find((item) => item.id === C)!
    expect(c.ppc).toEqual({ ...before.parts[2].ppc, operations: [] })
    expect([c.revision, c.retiredStepIds, c.quality?.lots]).toEqual([4, ['op-1'], [lot]])
    expect(after.machineJobs).toEqual({ [`${A}/op-1`]: before.machineJobs![`${A}/op-1`], [`${A}/op-2`]: before.machineJobs![`${A}/op-2`] })
    expect(after.operationQueues).toEqual({ '5069': before.operationQueues!['5069'], '5069-2': { revision: 2, items: [] } })
    // The CNC's hour was this finished job's; the VMC's time is another order's.
    expect(after.shopMachines!.map((machine) => [machine.code, machine.workedSeconds])).toEqual([['CNC-01', 0], ['VMC-01', 500]])
    expect(after.machineWorkEvents).toEqual([])
    // Receiving stays in history without the operations; the rest of C's operation history goes and no line is added.
    expect(after.audit.map((event) => event.id)).toEqual(['h3', 'h4', 'h6'])
    expect(after.audit[0].changes).toEqual([{ field: 'ppc', before: JSON.stringify({ route: 'In-house', material: { supplier: 'Steel', status: 'Ordered' } }), after: JSON.stringify({ route: 'In-house', material: { supplier: 'Steel', status: 'Received' } }) }])
    expect(after.parts.filter((item) => item.id !== C)).toEqual(before.parts.filter((item) => item.id !== C))
    expect(inspectOperationPlan(after, '5069-2', 'history').parts).toEqual([])
  })

  it('with history, takes each job\'s time off the machines it ran on', () => {
    const before = state()
    before.shopMachines = before.shopMachines!.map((machine) => ({ ...machine, workedSeconds: machine.id === cnc ? 4000 : 2000 }))
    // Started on the CNC, stopped, moved to the VMC and worked there; one action on the VMC was undone.
    before.machineJobs![`${C}/op-1`] = job(vmc, { status: 'Stopped', completedPieces: 1, actualSeconds: 5000 })
    before.machineWorkEvents = [
      { id: 'e3', key: `${C}/op-1`, action: 'Undo', at: '2026-12-22T10:00:00Z', actorId: 'u1', actor: 'Ravi', machineId: vmc, completedPieces: 1 },
      { id: 'e2', key: `${C}/op-1`, action: 'Stop', at: '2026-12-22T09:59:50Z', actorId: 'u1', actor: 'Ravi', machineId: vmc, completedPieces: 1, elapsedSeconds: 999, undoneAt: '2026-12-22T10:00:00Z' },
      { id: 'e1', key: `${C}/op-1`, action: 'Stop', at: '2026-12-21T10:00:00Z', actorId: 'u1', actor: 'Ravi', machineId: cnc, completedPieces: 0, elapsedSeconds: 3600 },
      { id: 'e0', key: `${A}/op-1`, action: 'Record', at: '2026-12-21T09:00:00Z', actorId: 'u1', actor: 'Ravi', machineId: cnc, completedPieces: 0, elapsedSeconds: 0 },
    ]
    const after = clearOperationPlan(before, inspectOperationPlan(before, '5069-2', 'history'), 'Production server script', 'Cleared')
    expect(after.shopMachines!.map((machine) => [machine.code, machine.workedSeconds])).toEqual([['CNC-01', 400], ['VMC-01', 600]])
    expect(after.machineWorkEvents!.map((event) => event.id)).toEqual(['e0'])
  })

  it('with history, removes running work of received parts and keeps work of parts whose material is not received', () => {
    const running = state()
    running.shopMachines = running.shopMachines!.map((machine) => ({ ...machine, workedSeconds: machine.id === cnc ? 1000 : 500 }))
    // 600 seconds counted before a pause; the time since it started again never reached the machine.
    running.machineJobs![`${C}/op-1`] = job(cnc, { status: 'Running', completedPieces: 1, actualSeconds: 600, startedAt: '2026-12-24T09:00:00Z' })
    running.machineWorkEvents = []
    const live = inspectOperationPlan(running, '5069-2', 'history')
    expect(live.parts.map((item) => [item.running, item.wipe])).toEqual([[1, true]])
    expect(() => assertOperationPlanClearAllowed(live)).not.toThrow()
    const cleared = clearOperationPlan(running, live, 'Production server script', 'Cleared')
    expect(cleared.machineJobs![`${C}/op-1`]).toBeUndefined()
    expect(cleared.shopMachines!.map((machine) => [machine.code, machine.workedSeconds])).toEqual([['CNC-01', 400], ['VMC-01', 500]])
    // A planning clear still keeps running work.
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(running, '5069-2'))).toThrow('Machine work is running or paused on 5069-001-001. No data changed.')
    const paused = state()
    paused.machineJobs![`${C}/op-1`] = job(cnc, { status: 'Paused', actualSeconds: 600, holdReason: 'Shift end' })
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(paused, '5069-2', 'history'))).not.toThrow()
    const ordered = state()
    ordered.parts[2] = { ...ordered.parts[2], ppc: { ...ordered.parts[2].ppc, material: { ...(ordered.parts[2].ppc.material as object), status: 'Ordered' } } } as PartRecord
    const inspection = inspectOperationPlan(ordered, '5069-2', 'history')
    expect([inspection.wipeIds, inspection.parts[0].wipe]).toEqual([[], false])
    expect(() => assertOperationPlanClearAllowed(inspection)).toThrow('Its raw material is not marked Received, so its shop-floor work is kept')
    expect(() => assertOperationPlanClearAllowed(inspectOperationPlan(state(), '5069-2'))).toThrow('rerun with --with-history')
    // A received part left with only operation history is listed with history, and not for a planning clear.
    const leftover = state()
    leftover.audit = [{ id: 'h1', partId: B, role: 'Admin', at: '2026-12-20', changes: [{ field: 'Operation planning', before: 'OP1 CNC', after: 'Cleared' }] }]
    expect(inspectOperationPlan(leftover, '5069', 'history').parts.map((item) => [item.part.partNo, item.history])).toEqual([['5069-001-001', 0], ['5069-001-002', 1]])
    expect(inspectOperationPlan(leftover, '5069').parts.map((item) => item.part.partNo)).toEqual(['5069-001-001'])
  })

  it('names the other jobs that start by themselves once the clear frees their machine', async () => {
    const held = state()
    // A stopped job holds the CNC; 5069's OP1 waits behind it.
    held.machineJobs![`${C}/op-1`] = job(cnc, { status: 'Stopped', completedPieces: 1, actualSeconds: 900 })
    const inspection = inspectOperationPlan(held, '5069-2', 'history')
    const inShift = new Date('2026-12-24T05:00:00Z'), afterShift = new Date('2026-12-24T14:00:00Z')
    expect(await startsAfterClear(held, 0, inspection, inShift)).toEqual({ shiftOpen: true, jobs: [{ key: `${A}/op-1`, partNo: '5069-001-001', orderCode: '5069', op: 1, machine: 'CNC-01' }] })
    expect(await startsAfterClear(held, 0, inspection, afterShift)).toEqual({ shiftOpen: false, jobs: [] })
    // A dry run: nothing in the state moved.
    expect(held.machineJobs![`${A}/op-1`].status).toBe('Queued')
  })

  it('takes operation lines out of the history table: entries with nothing else go, mixed ones are shortened', async () => {
    const rows = [
      { id: 'r1', changes: [{ field: 'OP 1 machine work', before: 'Running', after: 'Done by Ravi · CNC-01 · 2/2 pcs · sent to Quality' }] },
      { id: 'r2', changes: [{ field: 'Machine work', before: 'Running', after: 'On hold · Shift end' }] },
      { id: 'r3', changes: [{ field: 'OP 2 Deburring', before: 'Running', after: 'Done' }, { field: 'Quality handoff', before: 'Awaiting inspection', after: 'Superseded' }] },
      { id: 'r4', changes: [{ field: 'Part name', before: 'Plate', after: 'Base plate' }] },
      { id: 'r5', changes: 'not a list' },
    ]
    const queries: [string, unknown[] | undefined][] = []
    const db = { query: async (text: string, values?: unknown[]) => { queries.push([text, values]); return { rows: text.startsWith('select') ? rows : [] } } }
    expect(await purgeOperationHistoryRows(db, [])).toEqual({ deleted: 0, shortened: 0 })
    expect(queries).toEqual([])
    expect(await purgeOperationHistoryRows(db, [C])).toEqual({ deleted: 2, shortened: 1 })
    expect(queries).toEqual([
      ['select id, changes from workflow_events where part_id = any($1::text[])', [[C]]],
      ['delete from workflow_events where id = $1', ['r1']],
      ['delete from workflow_events where id = $1', ['r2']],
      ['update workflow_events set changes = $2::jsonb where id = $1', ['r3', JSON.stringify([{ field: 'Quality handoff', before: 'Awaiting inspection', after: 'Superseded' }])]],
    ])
  })

  it('refuses a page opened before the clear, then plans afresh with new operation ids', async () => {
    // No working days: the app never starts work by itself here, whatever the time of day.
    const database = workflowPool({ ...state(), shopCalendar: { start: '09:00', end: '18:00', days: [] } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const { revision } = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      await withLockedState(database.pool, async (current) => {
        const inspection = inspectOperationPlan(current, '5069')
        assertOperationPlanClearAllowed(inspection)
        return { state: clearOperationPlan(current, inspection, 'Production server script', 'Operation planning cleared by server script'), result: null }
      })
      // The old page still shows OP1 and OP2 at the part's old revision: its save cannot bring them back.
      const stale = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc, payload: { revision, parts: [{ partId: A, partRevision: 3,
        steps: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30', machineId: cnc }, { id: 'op-2', type: 'VMC', hoursPerPiece: '0:15', machineId: vmc }] }] } })
      expect(stale.statusCode, stale.body).toBe(409)
      expect(database.getState().parts.find((item) => item.id === A)!.ppc.operations).toEqual([])
      const fresh = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      expect(fresh.jobs.map((item: { key: string }) => item.key)).toEqual([`${C}/op-1`])
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc, payload: { revision: fresh.revision, parts: [{ partId: A, partRevision: 4,
        steps: [{ type: 'VMC', hoursPerPiece: '1:00', machineId: vmc }] }] } })
      expect(saved.statusCode, saved.body).toBe(200)
      const replanned = database.getState()
      expect(replanned.parts.find((item) => item.id === A)!.ppc.operations).toEqual([{ id: 'op-3', type: 'VMC', hoursPerPiece: '1:00' }])
      expect(replanned.machineJobs![`${A}/op-3`]).toMatchObject({ machineId: vmc, status: 'Queued', completedPieces: 0 })
      expect(replanned.machineJobs![`${C}/op-1`]).toEqual(state().machineJobs![`${C}/op-1`])
    } finally { await app.close() }
  })

  it('after a clear with history, PPC plans the received part again while Quality keeps its lot', async () => {
    const start = state()
    start.parts[2] = { ...start.parts[2], quality: { revision: 1, reworks: [], issues: [], lots: [{ id: 'lot-1', round: 1, source: 'In-house machining', qty: 2, deliveredAt: '2026-12-21', deliveredBy: 'Ravi' }] } } as PartRecord
    const database = workflowPool({ ...start, shopCalendar: { start: '09:00', end: '18:00', days: [] } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      await withLockedState(database.pool, async (current) => {
        const inspection = inspectOperationPlan(current, '5069-2', 'history')
        assertOperationPlanClearAllowed(inspection)
        return { state: clearOperationPlan(current, inspection, 'Production server script', 'Operation planning cleared by server script'), result: null }
      })
      const plan = (await app.inject({ method: 'GET', url: '/api/machine-plan', headers: ppc })).json()
      expect(plan.jobs.map((item: { key: string }) => item.key)).toEqual([`${A}/op-1`, `${A}/op-2`])
      const saved = await app.inject({ method: 'POST', url: '/api/operation-sheet/save', headers: ppc, payload: { revision: plan.revision, parts: [{ partId: C, partRevision: 4,
        steps: [{ type: 'CNC', hoursPerPiece: '0:45', machineId: cnc }] }] } })
      expect(saved.statusCode, saved.body).toBe(200)
      const replanned = database.getState(), c = replanned.parts.find((item) => item.id === C)!
      expect(c.ppc.operations).toEqual([{ id: 'op-2', type: 'CNC', hoursPerPiece: '0:45' }])
      expect(replanned.machineJobs![`${C}/op-2`]).toMatchObject({ machineId: cnc, status: 'Queued', completedPieces: 0, actualSeconds: 0 })
      expect(c.quality?.lots.map((lot) => [lot.id, lot.voidedAt, lot.supersededAt])).toEqual([['lot-1', undefined, undefined]])
    } finally { await app.close() }
  })
})
