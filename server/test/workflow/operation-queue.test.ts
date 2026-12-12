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

describe('legacy machinist plan in the workspace', () => {
  const setup = async (extra: Partial<WorkflowState> = {}, status: 'Active' | 'On hold' | 'Completed' = 'Active', more: PartRecord[] = []) => {
    const database = workflowPool(base([part('a', [step('VMC', 'op-1'), step('Lathe', 'op-2'), step('CNC', 'op-3')]), part('b', [step('Welding', 'op-1')]), part('c', [step('Lathe', 'op-1')]), ...more], { machines: [{ code: '5069', name: 'Press', status }], ...extra }))
    const { app } = await testApp({ pool: database.pool })
    const headers = await signIn(app, 'ppc')
    return { app, database, headers }
  }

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
