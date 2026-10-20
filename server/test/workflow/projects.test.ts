import { afterEach, describe, expect, it } from 'vitest'
import { emptyState } from '../../src/modules/workflow/application/state.js'
import { testApp, signIn } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const draft = { code: '6100', name: 'Inspection Station', client: { name: '', company: '', email: '', phone: '', gst: '', address: '' } }
const ready = { ...draft, expectedDeliveryDate: '2026-12-15', estimatedBudget: '125000.50', client: { ...draft.client, name: 'Alex', company: 'Acme', email: 'alex@acme.test', phone: '+91 9876543210' } }
async function setup() {
  const db = workflowPool(emptyState()); const test = await testApp({ pool: db.pool }); apps.push(test.app)
  const headers = await signIn(test.app, 'director')
  return { ...test, db, headers }
}
describe('Director projects', () => {
  it('protects project APIs and does not grant Director imports or part edits', async () => {
    const test = await setup()
    expect((await test.app.inject({ url: '/api/projects' })).statusCode).toBe(401)
    const designer = await signIn(test.app, 'designer')
    expect((await test.app.inject({ url: '/api/projects', headers: designer })).statusCode).toBe(403)
    expect((await test.app.inject({ method: 'POST', url: '/api/machines/6100/imports/preview?kind=MFG', headers: test.headers })).statusCode).toBe(403)
    expect((await test.app.inject({ url: '/api/workspace', headers: test.headers })).statusCode).toBe(403)
  })
  it('creates a draft, validates publishing, and exposes only published summaries to Designer', async () => {
    const test = await setup()
    let response = await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: draft })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ code: '6100', status: 'Draft', revision: 1 })
    const designer = await signIn(test.app, 'designer')
    expect((await test.app.inject({ url: '/api/workspace', headers: designer })).json().machines).toEqual([])
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/6100/publish', headers: test.headers, payload: { revision: 1 } })).statusCode).toBe(400)
    response = await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...ready, revision: 1 } })
    expect(response.statusCode).toBe(200)
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/6100/publish', headers: test.headers, payload: { revision: 2 } })).json().status).toBe('Active')
    const workspace = (await test.app.inject({ url: '/api/workspace', headers: designer })).json()
    // Other teams see which client an order is for by its company, and nothing more of the client.
    expect(workspace.machines).toEqual([{ code: '6100', name: ready.name, status: 'Active', company: 'Acme' }])
    expect(JSON.stringify(workspace)).not.toContain('alex@acme.test')
    expect(JSON.stringify(workspace)).not.toContain('Alex')
    expect(test.db.getEvents()).toHaveLength(3)
    expect(test.db.getNotifications()).toMatchObject([{ role: 'designer', kind: 'update', type: 'project-published', link: '/designer', machine_code: '6100', title: 'New project 6100 · #1 · Inspection Station' }])
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/6100/complete', headers: test.headers, payload: { revision: 3 } })).json().status).toBe('Completed')
    expect(test.db.getNotifications().slice(1).map((notice) => [notice.role, notice.type])).toEqual([['designer', 'project-completed'], ['ppc', 'project-completed']])
  })
  it('rejects invalid fields, duplicates, and stale edits', async () => {
    const test = await setup()
    for (const patch of [{ code: '61' }, { estimatedBudget: '-5' }, { expectedDeliveryDate: '2026-02-30' }, { client: { ...ready.client, email: 'bad' } }, { client: { ...ready.client, gst: 'bad' } }]) expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, ...patch } })).statusCode).toBe(400)
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: ready })
    expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: ready })).statusCode).toBe(409)
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...ready, revision: 0 } })).statusCode).toBe(409)
  })
  it('requires code-change confirmation, retains identity/history and locks after import', async () => {
    const test = await setup()
    const first = (await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: ready })).json()
    const update = { ...ready, code: '6101', revision: 1 }
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: update })).statusCode).toBe(400)
    const changed = (await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...update, confirmCodeChange: true } })).json()
    expect(changed.projectId).toBe(first.projectId)
    const state = test.db.getState(); state.importedFiles['6101'] = { MFG: 'list.xlsx' }; test.db.setState(state)
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6101', headers: test.headers, payload: { ...ready, code: '6102', revision: 2, confirmCodeChange: true } })).statusCode).toBe(409)
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6101', headers: test.headers, payload: { ...ready, code: '6101', name: 'Updated machine', revision: 2 } })).statusCode).toBe(200)
    // The project is order #1 of its model: the code change moved the model, the rename renamed it.
    expect(test.db.getState().models).toEqual([expect.objectContaining({ code: '6101', name: 'Updated machine', serialPrefix: 'IS' })])
    expect(test.db.getState().machines).toEqual([expect.objectContaining({ code: '6101', modelCode: '6101', orderNo: 1, serials: [1], name: 'Updated machine' })])
  })
  it('starts without automatic sample machines', () => { expect(emptyState().machines).toEqual([]); expect(emptyState().parts).toEqual([]) })
  it('creates and publishes atomically and compares client values independently of JSONB key order', async () => {
    const test = await setup()
    expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...draft, publish: true } })).statusCode).toBe(400)
    expect(test.db.getState().machines).toHaveLength(0)
    expect((await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, publish: true } })).json().status).toBe('Active')
    const response = await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...ready, name: 'Renamed station', revision: 1 } })
    expect(response.statusCode).toBe(200)
    expect((test.db.getState().audit[0].changes as { field: string }[]).map((change) => change.field)).toEqual(['name'])
  })
})
