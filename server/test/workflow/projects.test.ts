import { afterEach, describe, expect, it } from 'vitest'
import { emptyState } from '../../src/modules/workflow/application/state.js'
import { testApp, signIn } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
/** A day `days` after today in India, as a delivery date. */
const ahead = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)
const draft = { code: '6100', name: 'Inspection Station', client: { name: '', company: '', email: '', phone: '', gst: '', address: '' } }
const ready = { ...draft, expectedDeliveryDate: ahead(60), estimatedBudget: '125000.50', client: { ...draft.client, name: 'Alex', company: 'Acme', email: 'alex@acme.test', phone: '+91 9876543210' } }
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
    // Other teams see the order as a batch, with the client's company and nothing more of the client.
    expect(workspace.machines).toEqual([{ code: '6100', name: ready.name, status: 'Active', modelCode: '6100', orderNo: 1, firstSerial: '1-IS6100', serialNames: ['1-IS6100'], machineCount: 1, since: expect.any(String), company: 'Acme' }])
    expect(JSON.stringify(workspace)).not.toContain('alex@acme.test')
    expect(JSON.stringify(workspace)).not.toContain('Alex')
    expect(test.db.getEvents()).toHaveLength(3)
    expect(test.db.getNotifications()).toMatchObject([{ role: 'designer', kind: 'update', type: 'project-published', link: '/designer', machine_code: '6100', title: 'New project 6100 · #1 · Inspection Station' }, { role: 'electrical', type: 'std-import-requested', link: '/electrical', machine_code: '6100' }])
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/6100/complete', headers: test.headers, payload: { revision: 3 } })).json().status).toBe('Completed')
    expect(test.db.getNotifications().slice(2).map((notice) => [notice.role, notice.type])).toEqual([['designer', 'project-completed'], ['ppc', 'project-completed']])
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
    // The confirmed change also needs a reason in words for the history.
    const unexplained = await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...update, confirmCodeChange: true } })
    expect(unexplained.json().error).toBe('Reason for the code change is required.')
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...update, confirmCodeChange: true, reason: 'x' } })).json().error).toBe('Write a short reason for the code change in words (at least 4 characters).')
    const changed = (await test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...update, confirmCodeChange: true, reason: '  Client renumbered   the series ' } })).json()
    expect(changed.projectId).toBe(first.projectId)
    expect(test.db.getState().audit[0]).toMatchObject({ reason: 'Model code changed: Client renumbered the series', changes: [{ field: 'code', before: '6100', after: '6101' }] })
    const state = test.db.getState(); state.importedFiles['6101'] = { MFG: 'list.xlsx' }; test.db.setState(state)
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6101', headers: test.headers, payload: { ...ready, code: '6102', revision: 2, confirmCodeChange: true, reason: 'Client renumbered the series' } })).statusCode).toBe(409)
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6101', headers: test.headers, payload: { ...ready, code: '6101', name: 'Updated machine', revision: 2 } })).statusCode).toBe(200)
    // The project is order #1 of its model: the code change moved the model, the rename renamed it.
    expect(test.db.getState().models).toEqual([expect.objectContaining({ code: '6101', name: 'Updated machine', serialPrefix: 'IS' })])
    expect(test.db.getState().machines).toEqual([expect.objectContaining({ code: '6101', modelCode: '6101', orderNo: 1, serials: [1], name: 'Updated machine' })])
  })
  it('publishes a client order with a name and a phone or email, and an internal order with no client at all', async () => {
    const test = await setup()
    const create = (payload: Record<string, unknown>) => test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, publish: true, ...payload } })
    // Company, GST and address are optional; a client name needs a phone or an email beside it.
    expect((await create({ client: { ...draft.client, name: 'Alex' } })).json().error).toBe('Required before publishing: Client phone or email.')
    expect((await create({ client: { ...draft.client, phone: '+91 9876543210' } })).json().error).toBe('Required before publishing: Client name.')
    const published = await create({ client: { ...draft.client, name: 'Alex', phone: '+91 9876543210' } })
    expect(published.statusCode, published.body).toBe(200)
    expect(published.json().client).toEqual({ ...draft.client, name: 'Alex', phone: '+91 9876543210' })
    // An internal order needs delivery and budget only; whatever client details came along are dropped.
    expect((await create({ code: '6200', expectedDeliveryDate: '', estimatedBudget: '', client: { kind: 'internal' } })).json().error).toBe('Required before publishing: Expected delivery date, Estimated budget.')
    const internal = await create({ code: '6200', name: 'Test Rig', client: { ...ready.client, kind: 'internal' } })
    expect(internal.statusCode, internal.body).toBe(200)
    expect(internal.json()).toMatchObject({ status: 'Active', client: { kind: 'internal', name: '', company: '', email: '', phone: '', gst: '', address: '' } })
    const workspace = (await test.app.inject({ url: '/api/workspace', headers: await signIn(test.app, 'ppc') })).json()
    expect(workspace.machines.map((machine: { code: string; company?: string; internal?: boolean }) => [machine.code, machine.company, machine.internal])).toEqual([['6200', undefined, true], ['6100', undefined, undefined]])
    expect((await test.app.inject({ url: '/api/models', headers: test.headers })).json().models.find((model: { code: string }) => model.code === '6200').orders).toEqual([{ code: '6200', orderNo: 1, status: 'Active', company: '', internal: true, machines: 1 }])
  })
  it('keeps an active order publishable when it is edited, and lets the Director switch it between client and internal', async () => {
    const test = await setup()
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, publish: true } })
    const edit = (revision: number, client: Record<string, unknown>) => test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...ready, client, revision } })
    const refused = await edit(1, { ...ready.client, email: '', phone: '' })
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error).toBe('An active order needs: Client phone or email.')
    expect((await edit(1, { kind: 'internal' })).json().client).toMatchObject({ kind: 'internal', name: '' })
    expect(test.db.getState().audit[0].changes).toEqual([{ field: 'client', before: ready.client, after: { kind: 'internal', name: '', company: '', email: '', phone: '', gst: '', address: '' } }])
    // Back to a client: the details are asked for again.
    expect((await edit(2, { kind: 'client' })).json().error).toBe('An active order needs: Client name, Client phone or email.')
    expect((await edit(2, { kind: 'client', name: 'Priya', email: 'priya@acme.test' })).json().client).toEqual({ name: 'Priya', company: '', email: 'priya@acme.test', phone: '', gst: '', address: '' })
    // A draft may be saved incomplete.
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...draft, code: '6300' } })
    expect((await test.app.inject({ method: 'PATCH', url: '/api/projects/6300', headers: test.headers, payload: { ...draft, code: '6300', revision: 1 } })).statusCode).toBe(200)
  })
  it('holds every order field to the input standard and names the field in each message', async () => {
    const test = await setup()
    const create = (patch: Record<string, unknown>) => test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, ...patch } })
    const refused = async (patch: Record<string, unknown>, message: string) => {
      const response = await create(patch)
      expect(response.statusCode, JSON.stringify(patch)).toBe(400)
      expect(response.json().error).toBe(message)
    }
    await refused({ code: '0000' }, 'Model code must be four digits, from 0001 to 9999.')
    await refused({ code: '61a0' }, 'Model code must be four digits, from 0001 to 9999.')
    await refused({ name: 'X' }, 'Model name needs at least 2 characters.')
    await refused({ name: 'M'.repeat(121) }, 'Model name can be at most 120 characters.')
    await refused({ name: 'Press\u200b line' }, 'Model name contains hidden characters. Retype it.')
    await refused({ serialPrefix: '9X' }, 'Use 2 to 6 letters or digits for the serial prefix, starting with a letter.')
    await refused({ machineCount: 0 }, 'Machine count must be from 1 to 99.')
    await refused({ machineCount: 100 }, 'Machine count must be from 1 to 99.')
    await refused({ machineCount: 2.5 }, 'Machine count must be a whole number.')
    await refused({ expectedDeliveryDate: '2026-02-30' }, 'Expected delivery date must be a real date.')
    await refused({ expectedDeliveryDate: ahead(-1) }, 'Expected delivery date cannot be in the past.')
    await refused({ expectedDeliveryDate: ahead(4 * 366) }, 'Expected delivery date is more than three years ahead.')
    await refused({ estimatedBudget: '0' }, 'Estimated budget must be more than zero.')
    await refused({ estimatedBudget: '12.345' }, 'Enter the estimated budget as a number with up to two decimals, like 1250.50.')
    await refused({ estimatedBudget: '1000000000000.01' }, 'Estimated budget is too large.')
    await refused({ client: { ...ready.client, name: 'A' } }, 'Client name needs at least 2 characters.')
    await refused({ client: { ...ready.client, company: '\u202eemca' } }, 'Company name contains hidden characters. Retype it.')
    await refused({ client: { ...ready.client, email: 'alex@acme' } }, 'Enter a valid email address, like name@company.com.')
    await refused({ client: { ...ready.client, phone: '12345' } }, 'Enter a valid phone number (7 to 15 digits).')
    await refused({ client: { ...ready.client, gst: '27AAPFU0939F1ZX' } }, 'This GST number fails its check character. Check it for typing mistakes.')
    await refused({ client: { ...ready.client, address: 'a'.repeat(601) } }, 'Address can be at most 600 characters.')
    // Unknown keys are refused, never stored.
    expect((await create({ status: 'Active' })).statusCode).toBe(400)
    expect((await create({ client: { ...ready.client, notes: 'Call first' } })).statusCode).toBe(400)
    expect(test.db.getState().machines).toEqual([])
    // What is stored is cleaned: single spaces, the email domain in lower case, the GST number without spaces.
    const saved = await create({ name: '  Inspection   Station ', serialPrefix: ' is ', client: { name: ' Alex  Rao ', company: 'Acme\tWorks', email: ' Alex@ACME.Test ', phone: ' +91 98765 43210 ', gst: '27aapfu 0939f1zv', address: ' Plot 4,  \r\nMIDC \n' } })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(saved.json()).toMatchObject({ name: 'Inspection Station', serialPrefix: 'IS', client: { name: 'Alex Rao', company: 'Acme Works', email: 'Alex@acme.test', phone: '+91 98765 43210', gst: '27AAPFU0939F1ZV', address: 'Plot 4,\nMIDC' } })
  })
  it('checks the delivery date only when it is new or changed, so an order saved long ago still saves', async () => {
    const test = await setup()
    await test.app.inject({ method: 'POST', url: '/api/projects', headers: test.headers, payload: { ...ready, publish: true } })
    // An order whose delivery date has passed since it was saved.
    const state = test.db.getState(); state.machines[0] = { ...state.machines[0], expectedDeliveryDate: '2025-01-15' }; test.db.setState(state)
    const edit = (patch: Record<string, unknown>) => test.app.inject({ method: 'PATCH', url: '/api/projects/6100', headers: test.headers, payload: { ...ready, expectedDeliveryDate: '2025-01-15', revision: 1, ...patch } })
    const renamed = await edit({ name: 'Inspection Station Mk II' })
    expect(renamed.statusCode, renamed.body).toBe(200)
    expect(renamed.json()).toMatchObject({ name: 'Inspection Station Mk II', expectedDeliveryDate: '2025-01-15' })
    expect((await edit({ revision: 2, expectedDeliveryDate: '2025-02-01' })).json().error).toBe('Expected delivery date cannot be in the past.')
    expect((await edit({ revision: 2, expectedDeliveryDate: ahead(30) })).statusCode).toBe(200)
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
