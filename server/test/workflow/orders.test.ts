import { afterEach, describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const at = '2026-10-01T00:00:00Z'
const client = (company: string) => ({ name: 'Alex', company, email: 'alex@client.test', phone: '+91 9876543210', gst: '', address: '' })
const part = (id: string, partNo: string): PartRecord => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: `pdf-${id}`, name: `${id}.pdf`, type: 'PDF', attachedAt: at }, ppc: { route: 'Unassigned' }, revision: 1,
})
/** Model 5069 with its parts list and order #1 (Tata, 2 machines); model 5070 without parts. */
const world = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5069', name: 'Bolt Press Machine', status: 'Active', revision: 1, serials: [1, 2], client: client('Tata Motors'), publishedAt: at },
    { code: '5070', name: 'Rotary Indexing Station', status: 'Active', revision: 1, client: client('Bajaj'), publishedAt: at },
  ],
  parts: [part('a', '5069-001-001'), part('b', '5069-002-001')],
})
async function setup() {
  const db = workflowPool(world()); const test = await testApp({ pool: db.pool }); apps.push(test.app)
  return { ...test, db, director: await signIn(test.app, 'director') }
}
/** Delivery dates are new on each order, so they must lie ahead: two months from today. */
const delivery = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)
const order = { name: 'ignored for an existing model', expectedDeliveryDate: delivery, estimatedBudget: '900000', client: client('Mahindra') }

describe('orders of a model', () => {
  it('numbers a new order of an existing model, continues its serials and gives it its own copy of the parts list', async () => {
    const test = await setup()
    const created = await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '5069', modelMode: 'existing', machineCount: 3 } })
    expect(created.statusCode, created.body).toBe(200)
    expect(created.json()).toMatchObject({ code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt Press Machine', status: 'Draft', serials: [3, 4, 5], machineNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, serialPrefix: 'BPM' })
    const state = test.db.getState()
    expect(state.models!.find((model) => model.code === '5069')).toMatchObject({ lastOrderNo: 2, lastSerial: 5 })
    const copies = state.parts.filter((item) => item.machineCode === '5069-2')
    expect(copies.map((item) => [item.partNo, item.designId, item.ppc.route, item.units])).toEqual([['5069-001-001', 'a', 'Unassigned', 3], ['5069-002-001', 'b', 'Unassigned', 3]])
    expect(copies.every((item) => !['a', 'b'].includes(item.id))).toBe(true)
    // A draft stays with the Director; publishing tells PPC the order is ready to plan.
    const ppc = await signIn(test.app, 'ppc')
    expect((await test.app.inject({ url: '/api/workspace', headers: ppc })).json().machines.map((item: { code: string }) => item.code)).toEqual(['5070', '5069'])
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/5069-2/publish', headers: test.director, payload: { revision: 1 } })).json().status).toBe('Active')
    expect(test.db.getNotifications()).toMatchObject([{ role: 'ppc', type: 'project-published', machine_code: '5069-2', title: 'New order 5069 · #2 · Bolt Press Machine' }, { role: 'electrical', type: 'std-import-requested', machine_code: '5069-2' }])
    const workspace = (await test.app.inject({ url: '/api/workspace', headers: ppc })).json()
    // One line per batch, newest first: the order just published, then the two published together (higher model first).
    expect(workspace.machines).toEqual([
      { code: '5069-2', name: 'Bolt Press Machine', status: 'Active', modelCode: '5069', orderNo: 2, firstSerial: '3-BPM5069', serialNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, since: expect.any(String), company: 'Mahindra' },
      { code: '5070', name: 'Rotary Indexing Station', status: 'Active', modelCode: '5070', orderNo: 1, firstSerial: '1-RIS5070', serialNames: ['1-RIS5070'], machineCount: 1, since: at, company: 'Bajaj' },
      { code: '5069', name: 'Bolt Press Machine', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BPM5069', serialNames: ['1-BPM5069', '2-BPM5069'], machineCount: 2, since: at, company: 'Tata Motors' },
    ])
    expect(workspace.parts.filter((item: PartRecord) => item.machineCode === '5069-2')).toHaveLength(2)
    // One Designer change reaches both open orders.
    const designer = await signIn(test.app, 'designer')
    const model = (await test.app.inject({ url: '/api/workspace', headers: designer })).json().designParts.find((item: PartRecord) => item.id === 'a')
    expect((await test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', reason: 'Revised', parts: [{ ...model, quantity: 3 }] } })).statusCode).toBe(200)
    expect(test.db.getState().parts.filter((item) => item.designId === 'a').map((item) => [item.machineCode, item.quantity])).toEqual([['5069', 3], ['5069-2', 3]])
  })

  it('creates a new model with its first order, prefix and machines, and lists models with their orders', async () => {
    const test = await setup()
    const taken = await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '6100', name: 'Bracket Press Machine', serialPrefix: 'bpm' } })
    expect(taken.json().error).toBe('Serial prefix BPM is already used by another model.')
    expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '5070', name: 'Again' } })).json().error).toBe('This model code is already in use.')
    expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '9999', modelMode: 'existing' } })).statusCode).toBe(404)
    const created = await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '6100', name: 'Bracket Press Machine', machineCount: 2 } })
    expect(created.json()).toMatchObject({ code: '6100', orderNo: 1, serials: [1, 2], serialPrefix: 'BPM2', machineNames: ['1-BPM26100', '2-BPM26100'] })
    const models = (await test.app.inject({ url: '/api/models', headers: test.director })).json().models
    expect(models.map((model: { code: string; serialPrefix: string; nextOrderNo: number; orders: { code: string }[] }) => [model.code, model.serialPrefix, model.nextOrderNo, model.orders.map((item) => item.code)])).toEqual([
      ['5069', 'BPM', 2, ['5069']], ['5070', 'RIS', 2, ['5070']], ['6100', 'BPM2', 2, ['6100']],
    ])
    expect((await test.app.inject({ url: '/api/models', headers: await signIn(test.app, 'ppc') })).statusCode).toBe(403)
  })

  it('keeps an order with its model, renames the model for every order, and fixes the prefix once a machine is building', async () => {
    const test = await setup()
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '5069', modelMode: 'existing' } })
    const edit = (key: string, revision: number, change: Record<string, unknown>) => test.app.inject({ method: 'PATCH', url: `/api/projects/${key}`, headers: test.director, payload: { ...order, code: '5069', name: 'Bolt Press Machine', revision, ...change } })
    expect((await edit('5069-2', 1, { code: '5071' })).json().error).toBe('An order keeps its model. Create the order under the other model instead.')
    expect((await edit('5069-2', 1, { name: 'Bolt Press Mk II', serialPrefix: 'BPX' })).statusCode).toBe(200)
    const state = test.db.getState()
    expect(state.models!.find((model) => model.code === '5069')).toMatchObject({ name: 'Bolt Press Mk II', serialPrefix: 'BPX' })
    expect(state.machines.filter((item) => item.modelCode === '5069').map((item) => item.name)).toEqual(['Bolt Press Mk II', 'Bolt Press Mk II'])
    expect(test.db.getState().audit[0].changes).toContainEqual({ field: 'serialPrefix', before: 'BPM', after: 'BPX' })
    test.db.setState({ ...state, assemblyBuilds: { '5069:001:1': { machineCode: '5069', assemblyCode: '001', serial: 1, status: 'In build', startedAt: at, startedBy: 'Asha', revision: 1 } } })
    expect((await edit('5069-2', 2, { name: 'Bolt Press Mk II', serialPrefix: 'BPY' })).json().error).toBe('Machines of this model are being built, so its serial prefix can no longer change.')
  })

  it('tells the Designer an order completed only when its model has no open order left', async () => {
    const test = await setup()
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '5069', modelMode: 'existing', publish: true } })
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/5069/complete', headers: test.director, payload: { revision: 1 } })).json().status).toBe('Completed')
    expect(test.db.getNotifications().filter((notice) => notice.type === 'project-completed').map((notice) => notice.role)).toEqual(['ppc'])
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/5069-2/complete', headers: test.director, payload: { revision: 1 } })).json().status).toBe('Completed')
    expect(test.db.getNotifications().filter((notice) => notice.type === 'project-completed').map((notice) => notice.role)).toEqual(['ppc', 'designer', 'ppc'])
  })

  it('starts a variant as a new model from a copy of another model’s parts list, renumbered, with the same drawings', async () => {
    const test = await setup()
    const created = await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.director, payload: { ...order, code: '5081', name: 'Bolt Press Machine XL', copyFrom: '5069' } })
    expect(created.statusCode, created.body).toBe(200)
    expect(created.json()).toMatchObject({ code: '5081', serialPrefix: 'BPMX', machineNames: ['1-BPMX5081'] })
    const state = test.db.getState()
    expect(state.models!.find((model) => model.code === '5081')).toMatchObject({ copiedFrom: '5069', lastSerial: 1 })
    const designs = state.designParts!.filter((item) => item.modelCode === '5081')
    expect(designs.map((item) => [item.partNo, item.drawing?.id, item.revision])).toEqual([['5081-001-001', 'pdf-a', 1], ['5081-002-001', 'pdf-b', 1]])
    expect(state.parts.filter((item) => item.machineCode === '5081').map((item) => item.partNo)).toEqual(['5081-001-001', '5081-002-001'])
    // The copy is its own list: the original model is untouched and the new one has no import yet.
    expect(state.designParts!.filter((item) => item.modelCode === '5069').map((item) => item.partNo)).toEqual(['5069-001-001', '5069-002-001'])
    expect(state.importedFiles['5081']).toBeUndefined()
    expect(state.audit[0].changes).toContainEqual({ field: 'copiedFrom', before: null, after: '5069 · Bolt Press Machine' })
  })
})
