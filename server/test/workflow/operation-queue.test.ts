import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import type { OperationQueue } from '../../src/modules/workflow/application/operation-queue.js'
import { emptyState, type MachinistRecord, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const material = { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' }
type Step = { id?: string; type: string; hoursPerPiece: string }
const step = (type: string, id?: string): Step => ({ ...(id ? { id } : {}), type, hoursPerPiece: '' })
const part = (id: string, operations: Step[], machineCode = '5069'): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: `${machineCode}-001-${String(id.charCodeAt(0)).padStart(3, '0')}`, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: `${id}.pdf`, name: `${id}.pdf`, type: 'PDF', attachedAt: '' },
  ppc: { route: 'In-house', material, ...(operations.length ? { operations } : {}) }, revision: 0,
})
const person = (id: string, code: string, name: string, skills: string[], removed = false): MachinistRecord =>
  ({ id, code, name, skills, addedAt: '2026-12-01T00:00:00.000Z', addedBy: 'PPC', ...(removed ? { removedAt: '2026-12-02T00:00:00.000Z', removedBy: 'PPC' } : {}) })
const machinists = [person('m1', 'MCH-001', 'Sanjay Kumar', ['VMC', 'CNC']), person('m2', 'MCH-002', 'Neha Joshi', ['Lathe', 'Welding']), person('m3', 'MCH-003', 'Imran Shaikh', ['Lathe'], true)]
const base = (parts: PartRecord[], extra: Partial<WorkflowState> = {}): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' }], machinists, parts, ...extra })
const order = (state: WorkflowState, code = '5069') => (state.operationQueues?.[code]?.items ?? []).map((item) => `${item.partId}/${item.stepId}${item.pin ? `:${item.pin}` : ''}`)

describe('machinist plan: keeping in line with the parts', () => {
  it('gives legacy operations ids and lists every batch operation in sheet order, once', () => {
    const state = normalizeState(base([part('a', [step('VMC'), step('Lathe')]), part('b', [step('Welding')]), { ...part('v', [step('CNC')]), ppc: { route: 'Vendor' } }, { ...part('s', [step('CNC')]), drawing: undefined }]))
    expect((state.parts[0].ppc.operations as Step[]).map((item) => item.id)).toEqual(['op-1', 'op-2'])
    expect(order(state)).toEqual(['a/op-1', 'a/op-2', 'b/op-1'])
    expect(state.operationQueues?.['5069']?.revision).toBe(0)
    // Deterministic and settled: normalizing again changes nothing, down to the same object.
    expect(normalizeState(state)).toBe(state)
  })

  it('adds new operations above the bottom pins, after a pinned-bottom predecessor, and drops removed ones', () => {
    const queue: OperationQueue = { revision: 4, items: [{ partId: 'b', stepId: 'op-1', pin: 'top' }, { partId: 'a', stepId: 'op-1', machinistId: 'm1' }, { partId: 'c', stepId: 'op-1', pin: 'bottom' }, { partId: 'gone', stepId: 'op-1' }] }
    const state = normalizeState(base([
      part('a', [step('VMC', 'op-1'), step('Lathe', 'op-2')]), part('b', [step('Welding', 'op-1')]),
      part('c', [step('CNC', 'op-1'), step('Tapping', 'op-2')]), part('d', [step('VMC', 'op-1')]),
    ], { operationQueues: { '5069': queue } }))
    expect(order(state)).toEqual(['b/op-1:top', 'a/op-1', 'a/op-2', 'd/op-1', 'c/op-1:bottom', 'c/op-2:bottom'])
    expect(state.operationQueues?.['5069']).toMatchObject({ revision: 4, items: expect.arrayContaining([{ partId: 'a', stepId: 'op-1', machinistId: 'm1' }]) })
  })

  it('repairs a stored list that breaks the layout or a part\'s route order, pins staying in place', () => {
    const queue: OperationQueue = { revision: 1, items: [{ partId: 'a', stepId: 'op-2', machinistId: 'm2' }, { partId: 'b', stepId: 'op-1', pin: 'top' }, { partId: 'a', stepId: 'op-1', machinistId: 'm1' }] }
    const state = normalizeState(base([part('a', [step('VMC', 'op-1'), step('Lathe', 'op-2')]), part('b', [step('Welding', 'op-1')])], { operationQueues: { '5069': queue } }))
    expect(state.operationQueues?.['5069']?.items).toEqual([{ partId: 'b', stepId: 'op-1', pin: 'top' }, { partId: 'a', stepId: 'op-1', machinistId: 'm1' }, { partId: 'a', stepId: 'op-2', machinistId: 'm2' }])
  })
})

describe('machinist plan over HTTP', () => {
  const setup = async (extra: Partial<WorkflowState> = {}, status: 'Active' | 'On hold' | 'Completed' = 'Active', more: PartRecord[] = []) => {
    const database = workflowPool(base([part('a', [step('VMC', 'op-1'), step('Lathe', 'op-2'), step('CNC', 'op-3')]), part('b', [step('Welding', 'op-1')]), part('c', [step('Lathe', 'op-1')]), ...more], { machines: [{ code: '5069', name: 'Press', status }], ...extra }))
    const { app } = await testApp({ pool: database.pool })
    const headers = await signIn(app, 'ppc')
    const revision = () => database.getState().operationQueues?.['5069']?.revision ?? 0
    const send = (payload: Record<string, unknown>, as = headers) => app.inject({ method: 'POST', url: '/api/projects/5069/operation-queue', headers: as, payload: { revision: revision(), ...payload } })
    return { app, database, headers, send, revision }
  }

  it('lets only PPC change the plan, and only on an Active batch', async () => {
    const { app, send } = await setup()
    try {
      for (const role of ['director', 'designer', 'quality', 'assembly']) expect((await send({ action: 'move', key: 'b/op-1', to: 1 }, await signIn(app, role))).statusCode).toBe(403)
    } finally { await app.close() }
    for (const status of ['On hold', 'Completed'] as const) {
      const held = await setup({}, status)
      try { expect((await held.send({ action: 'move', key: 'b/op-1', to: 1 })).statusCode).toBe(409) } finally { await held.app.close() }
    }
  })

  it('moves within the rules, records the move, and refuses stale or misplaced moves', async () => {
    const { app, database, send, revision } = await setup()
    try {
      // a1 a2 a3 b1 c1 → c1 to #1.
      const moved = await send({ action: 'move', key: 'c/op-1', to: 1 })
      expect(moved.statusCode).toBe(200)
      expect(moved.json().queue.revision).toBe(1)
      expect(order(database.getState())).toEqual(['c/op-1', 'a/op-1', 'a/op-2', 'a/op-3', 'b/op-1'])
      expect(database.getState().audit[0]).toMatchObject({ partId: 'c', queue: '5069', role: 'PPC', changes: [{ field: 'Operation 1 order', before: '#5', after: '#1' }] })
      // A part's operations stay in route order.
      const before = await send({ action: 'move', key: 'a/op-3', to: 2 })
      expect(before.statusCode).toBe(400)
      expect(before.json().error).toContain('Op 3 must stay after Op 2 (#3). Choose #4–5.')
      // Stale revision.
      const stale = await app.inject({ method: 'POST', url: '/api/projects/5069/operation-queue', headers: await signIn(app, 'ppc'), payload: { action: 'move', key: 'b/op-1', to: 1, revision: 0 } })
      expect(stale.statusCode).toBe(409)
      expect((await send({ action: 'move', key: 'zzz/op-1', to: 1 })).statusCode).toBe(404)
      expect((await send({ action: 'move', key: 'b/op-1', to: 0 })).statusCode).toBe(400)
      expect((await send({ action: 'shuffle', key: 'b/op-1' })).statusCode).toBe(400)
      expect(revision()).toBe(1)
    } finally { await app.close() }
  })

  it('pins and unpins with the route rules, and keeps unpinned rows away from the pins', async () => {
    const { app, database, send } = await setup()
    try {
      expect((await send({ action: 'pin', key: 'b/op-1', pin: 'top' })).statusCode).toBe(200)
      expect(order(database.getState())).toEqual(['b/op-1:top', 'a/op-1', 'a/op-2', 'a/op-3', 'c/op-1'])
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Operation 1 pin', before: 'None', after: 'Top' }, { field: 'Operation 1 order', before: '#4', after: '#1' }])
      expect((await send({ action: 'pin', key: 'a/op-2', pin: 'top' })).json().error).toContain('Pin Op 1 to the top first.')
      expect((await send({ action: 'pin', key: 'c/op-1', pin: 'bottom' })).statusCode).toBe(200)
      expect((await send({ action: 'move', key: 'a/op-1', to: 1 })).json().error).toContain('#1 is pinned to the top.')
      expect((await send({ action: 'pin', key: 'b/op-1', pin: null })).statusCode).toBe(200)
      expect(order(database.getState())).toEqual(['b/op-1', 'a/op-1', 'a/op-2', 'a/op-3', 'c/op-1:bottom'])
    } finally { await app.close() }
  })

  it('assigns only active machinists with the operation\'s skill, and keeps a later-deleted one flagged', async () => {
    const { app, database, send } = await setup()
    try {
      const assigned = await send({ action: 'assign', key: 'a/op-2', machinistId: 'm2' })
      expect(assigned.statusCode).toBe(200)
      expect(database.getState().operationQueues?.['5069']?.items[1]).toEqual({ partId: 'a', stepId: 'op-2', machinistId: 'm2' })
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Operation 2 machinist', before: 'Unassigned', after: 'Neha Joshi (MCH-002)' }])
      // The part itself is untouched: no revision bump, so open sheets never conflict.
      expect(database.getState().parts[0].revision).toBe(0)
      expect((await send({ action: 'assign', key: 'a/op-1', machinistId: 'm2' })).json().error).toContain('Neha Joshi has no VMC skill.')
      expect((await send({ action: 'assign', key: 'c/op-1', machinistId: 'm3' })).json().error).toContain('Choose an active machinist')
      expect((await send({ action: 'assign', key: 'a/op-2', machinistId: 'm2' })).json().error).toContain('Nothing changed.')
      // Deleting the machinist keeps the assignment for PPC to see and change.
      const directory = await app.inject({ method: 'DELETE', url: '/api/machinists/m2', headers: await signIn(app, 'ppc') })
      expect(directory.statusCode).toBe(200)
      expect(database.getState().operationQueues?.['5069']?.items[1].machinistId).toBe('m2')
      expect((await send({ action: 'assign', key: 'a/op-2', machinistId: null })).statusCode).toBe(200)
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Operation 2 machinist', before: 'Neha Joshi (MCH-002)', after: 'Unassigned' }])
    } finally { await app.close() }
  })

  it('keeps a plan row with its operation when the Operation planning sheet changes the machine, and drops removed ones', async () => {
    const { app, database, send, headers } = await setup()
    try {
      await send({ action: 'assign', key: 'a/op-2', machinistId: 'm2' })
      await send({ action: 'move', key: 'c/op-1', to: 1 })
      const saved = database.getState().parts[0]
      const operations = [(saved.ppc.operations as Step[])[1], (saved.ppc.operations as Step[])[2]].map((item, index) => index === 0 ? { ...item, type: 'Welding' } : item)
      const reply = await app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...saved, ppc: { ...saved.ppc, operations } }], reason: '' } })
      expect(reply.statusCode).toBe(200)
      expect(order(database.getState())).toEqual(['c/op-1', 'a/op-2', 'a/op-3', 'b/op-1'])
      expect(database.getState().operationQueues?.['5069']?.items[1]).toEqual({ partId: 'a', stepId: 'op-2', machinistId: 'm2' })
    } finally { await app.close() }
  })

  it('sends each published batch\'s plan with the workspace', async () => {
    const draft = part('x', [step('VMC', 'op-1')], '6000')
    const { app, headers, database } = await setup({ machines: [{ code: '5069', name: 'Press', status: 'Active' }, { code: '6000', name: 'Draft', status: 'Draft' }] }, 'Active', [draft])
    try {
      const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers })).json()
      expect(Object.keys(workspace.operationQueues)).toEqual(['5069'])
      expect(workspace.operationQueues['5069'].items).toHaveLength(5)
      // The draft has a plan of its own, kept back until the order is published.
      expect(database.getState().parts.some((item) => item.id === 'x')).toBe(true)
    } finally { await app.close() }
  })
})
