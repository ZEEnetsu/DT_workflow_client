import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { todayIst } from '../../src/shared/domain/input-rules.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { FakeDrive, FakeMailer, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const initial = (): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdImportedOrders: [], stdCatalog: [
  { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' },
  { id: 'catalog-2', modelCode: '5069', partNo: '5069-001-002', assemblyName: 'Electrical', category: 'ELEC', description: 'Switch', modelNo: 'S1', make: 'Maker' },
], stdLines: [
  { id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 1 },
  { id: 'line-2', catalogId: 'catalog-2', orderCode: '5069', reqQtyPerMachine: 1, inStock: 2, orderQty: 0, revision: 1 },
] })

async function setup(start = initial(), senders?: { ppc: FakeMailer; purchase: FakeMailer }) {
  const database = workflowPool(start)
  const result = await testApp({ pool: database.pool, ...(senders ? { mail: { mode: 'google', mailer: senders.ppc, drive: new FakeDrive(), fromAddress: 'ppc@example.test', sender: async () => 'ppc@example.test' } as const, purchaseMail: { mode: 'google', mailer: senders.purchase, fromAddress: 'purchase@example.test', sender: async () => 'purchase@example.test' } as const } : {}) })
  apps.push(result.app)
  await result.accounts!.identity.createUser({ loginId: 'buyer1', displayName: 'Buyer One', roles: ['purchase'] }, {}, { cli: true })
  await result.accounts!.identity.createUser({ loginId: 'buyer2', displayName: 'Buyer Two', roles: ['purchase'] }, {}, { cli: true })
  const buyer1 = (await result.accounts!.identity.listUsers()).find((user) => user.loginId === 'buyer1')!
  const buyer2 = (await result.accounts!.identity.listUsers()).find((user) => user.loginId === 'buyer2')!
  const electrical = await signIn(result.app, 'electrical')
  const purchase = await signIn(result.app, 'buyer1')
  const other = await signIn(result.app, 'buyer2')
  const action = (method: 'POST' | 'PUT' | 'PATCH', path: string, headers: Record<string, string>, payload: unknown) => result.app.inject({ method, url: `/api/std/${path}`, headers, payload })
  return { ...result, database, buyer1, buyer2, electrical, purchase, other, action }
}

describe('STD role and purchasing HTTP flow', () => {
  it('allows a blank Description and zero required quantity but does not route a zero-order part', async () => {
    const { action, electrical, buyer1, database } = await setup()
    const added = await action('POST', 'orders/5069/lines', electrical, { assemblyName: 'Electrical', category: 'ELEC', description: '', modelNo: 'Z0', make: 'Maker', reqQtyPerMachine: 0, inStock: 0 })
    expect(added.statusCode, added.body).toBe(200)
    expect(added.json().part.description).toBe('')
    expect(added.json().line.orderQty).toBe(0)
    const line = added.json().line
    expect((await action('POST', `lines/${line.id}/approve`, electrical, { revision: line.revision })).statusCode).toBe(200)
    expect((await action('POST', `lines/${line.id}/assign`, electrical, { revision: line.revision + 1, purchaseUserId: buyer1.id })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: line.id, revision: line.revision + 1, changes: { purchaseUserId: buyer1.id } }] })).statusCode).toBe(400)
    expect(database.getState().stdLines?.find((item) => item.id === line.id)?.assigneeId).toBeUndefined()
  })

  it('keeps manual Make required while a blank imported Make can be approved and routed', async () => {
    const start = initial()
    start.stdCatalog![0] = { ...start.stdCatalog![0], make: '' }
    const { app, action, electrical, purchase, buyer1 } = await setup(start)
    expect((await action('POST', 'orders/5069/lines', electrical, { assemblyName: 'Electrical', category: 'ELEC', description: 'Fuse', modelNo: 'F1', make: '', reqQtyPerMachine: 2, inStock: 0 })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { make: '' } }], reason: 'Check Make' })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines[0].part.make).toBe('')
  })

  it('uses the shared Purchase sender for STD orders and cancellations', async () => {
    const senders = { ppc: new FakeMailer(), purchase: new FakeMailer() }
    const start = initial()
    start.stdCatalog![0] = { ...start.stdCatalog![0], description: '' }
    const { app, action, electrical, purchase, buyer1, database } = await setup(start, senders)
    const director = await signIn(app, 'director')
    expect((await app.inject({ url: '/api/std/mail/status', headers: purchase })).json()).toMatchObject({ mode: 'google', account: 'purchase@example.test' })
    expect((await app.inject({ url: '/api/std/mail/status', headers: director })).statusCode).toBe(200)
    await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
    await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
    await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125', expectedAt: '2026-11-20T14:00' }] })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect((await action('POST', 'lines/line-1/cancel', director, { revision: 5, reason: 'No longer needed' })).json().status).toBe('sent')
    expect(senders.purchase.sent).toHaveLength(2)
    expect(senders.purchase.sent[0].subject).toContain('R1')
    expect(senders.purchase.sent[1].html).toContain('R1')
    expect(senders.ppc.sent).toHaveLength(0)
    expect(database.getState().stdDispatches?.map((dispatch) => dispatch.senderMailbox)).toEqual(['purchase@example.test', 'purchase@example.test'])
  })
  it('lets a Director in Purchase mode work across assignments while retaining Director history', async () => {
    const { app, database, buyer1, buyer2, purchase } = await setup()
    const director = await signIn(app, 'director')
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line, index) => ({ ...line, orderQty: Math.max(1, line.orderQty), assigneeId: index ? buyer2.id : buyer1.id, assigneeName: index ? buyer2.displayName : buyer1.displayName, approvedAt: '2026-11-20T00:00:00Z', poSentAt: '2026-11-20T01:00:00Z', poNumber: 'PO-26-00001' })) })
    expect((await app.inject({ url: '/api/std/orders/5069', headers: director })).statusCode).toBe(403)
    const switched = await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: director, payload: { role: 'purchase' } })
    expect(switched.statusCode, switched.body).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: director })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1', 'line-2'])
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1'])
    const receipt = await app.inject({ method: 'POST', url: '/api/std/lines/line-2/receipts', headers: director, payload: { revision: 1, quantity: 1, receivedAt: '2026-11-20', reason: 'Checked delivery' } })
    expect(receipt.statusCode, receipt.body).toBe(200)
    expect(database.getState().stdLines![1]).toMatchObject({ assigneeId: buyer2.id, receipts: [{ actorId: switched.json().user.id, actor: switched.json().user.displayName }] })
    expect(database.getState().audit[0]).toMatchObject({ actorId: switched.json().user.id, actor: switched.json().user.displayName, role: 'Purchase' })
  })
  it('keeps order stock local and blocks catalogue corrections while another order has a sent PO', async () => {
    const start = initial()
    start.machines.push({ code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt press', status: 'Active', serials: [3] })
    start.stdLines!.push({ id: 'other-order', catalogId: 'catalog-1', orderCode: '5069-2', reqQtyPerMachine: 3, inStock: 0, orderQty: 3, revision: 1, poNumber: 'PO-26-00001', poSentAt: '2026-11-20T00:00:00Z' })
    const { electrical, action, database } = await setup(start)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { description: 'New relay' } }], reason: 'Corrected description' })).statusCode).toBe(409)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { inStock: 2 } }], reason: 'Counted stock' })).statusCode).toBe(200)
    expect(database.getState().stdLines!.find((line) => line.id === 'line-1')?.orderQty).toBe(4)
    expect(database.getState().stdLines!.find((line) => line.id === 'other-order')?.orderQty).toBe(3)
  })

  it('edits optional labels after RFQ and PO send without changing procurement or approvals', async () => {
    const start = initial()
    start.machines.push({ code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt press', status: 'Active', serials: [3] })
    start.stdLines![0] = { ...start.stdLines![0], approvedBy: 'Head', approvedAt: '2026-11-19T00:00:00Z', poSentAt: '2026-11-20T00:00:00Z', poNumber: 'PO-26-00001' }
    start.stdLines!.push({ id: 'other-order', catalogId: 'catalog-1', orderCode: '5069-2', reqQtyPerMachine: 3, inStock: 0, orderQty: 3, revision: 1, approvedBy: 'Head', approvedAt: '2026-11-19T00:00:00Z', rfqSentTo: { 'VEN-001': '2026-11-20T00:00:00Z' } })
    const { app, electrical, action, database } = await setup(start)
    const updated = await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { shortForm: '#R1', remarks: 'Check / 42' } }] })
    expect(updated.statusCode, updated.body).toBe(200)
    expect(database.getState().stdCatalog![0]).toMatchObject({ shortForm: '#R1', remarks: 'Check / 42', modelNo: 'R1' })
    expect(database.getState().stdLines![0]).toMatchObject({ approvedBy: 'Head', poNumber: 'PO-26-00001', revision: 2, orderQty: 5 })
    expect(database.getState().stdLines!.find((line) => line.id === 'other-order')).toMatchObject({ approvedBy: 'Head', rfqSentTo: { 'VEN-001': '2026-11-20T00:00:00Z' }, revision: 2 })
    expect(database.getState().audit.some((event) => event.reason === 'STD labels updated')).toBe(true)
    const clear = await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 2, changes: { shortForm: '', remarks: '' } }] })
    expect(clear.statusCode, clear.body).toBe(200)
    expect(database.getState().stdCatalog![0]).toMatchObject({ shortForm: '', remarks: '' })
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 3, changes: { modelNo: 'R2' } }], reason: 'Correction' })).statusCode).toBe(409)
    const template = await app.inject({ url: '/api/std/orders/5069/template', headers: electrical })
    expect(template.statusCode).toBe(200)
    const book = XLSX.read(template.rawPayload, { type: 'buffer' })
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['BOP LIST'], { header: 1, defval: '' })
    expect(rows[0]).toEqual(['ASSY NAME', 'REMARKS', 'MECH/ELEC/PNEU', 'PART NO.', 'LABEL NO.', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK', 'APPROVED BY'])
  })

  it('adds, batch edits, approves, routes, archives, and restores order STD rows with stable numbers', async () => {
    const { app, database, electrical, purchase, buyer1, action } = await setup()
    const add = await action('POST', 'orders/5069/lines', electrical, { assemblyName: 'Electrical', category: 'ELEC', description: 'Fuse', modelNo: 'F1', make: 'Maker', reqQtyPerMachine: 2, inStock: 0 })
    expect(add.statusCode, add.body).toBe(200)
    expect(add.json().part.partNo).toBe('5069-001-003')
    expect(add.json().line.orderQty).toBe(4)
    expect(database.getState().stdImportedOrders).toEqual([])
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { description: 'Power relay' } }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { reqQtyPerMachine: 4 } }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { inStock: 2 } }] })).statusCode).toBe(200)
    const edited = await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 2, changes: { reqQtyPerMachine: 4, description: 'Power relay' } }], reason: 'Verified STD list' })
    expect(edited.statusCode, edited.body).toBe(200)
    expect(database.getState().stdLines![0].orderQty).toBe(6)
    expect(database.getState().stdCatalog![0].description).toBe('Power relay')
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 1, changes: { inStock: 3 } }], reason: 'Stale count' })).statusCode).toBe(409)
    const current = database.getState().stdLines![0]
    expect((await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: current.revision }, { id: 'line-2', revision: 1 }] })).statusCode).toBe(200)
    const afterApproval = database.getState().stdLines![0]
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: afterApproval.revision, changes: { purchaseUserId: buyer1.id } }] })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1'])
    const line2 = database.getState().stdLines![1]
    const archived = await app.inject({ method: 'DELETE', url: '/api/std/lines/line-2', headers: electrical, payload: { revision: line2.revision, reason: 'Removed from this order' } })
    expect(archived.statusCode, archived.body).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: electrical })).json().lines.map((line: { id: string }) => line.id)).not.toContain('line-2')
    const restored = await action('POST', 'orders/5069/lines', electrical, { assemblyName: 'Electrical', category: 'ELEC', description: 'Switch', modelNo: 'S1', make: 'Maker', reqQtyPerMachine: 1, inStock: 2 })
    expect(restored.statusCode, restored.body).toBe(200)
    expect(restored.json().line.id).toBe('line-2')
    expect(restored.json().part.partNo).toBe('5069-001-002')
  })

  it('approves and routes to one active buyer, isolates rows, and records a direct PO and partial deliveries', async () => {
    const { app, database, accounts, buyer1, buyer2, electrical, purchase, other, action, mailer } = await setup()
    expect((await app.inject({ url: '/api/std/orders/5069', headers: await signIn(app, 'designer') })).statusCode).toBe(403)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).statusCode).toBe(404)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: other })).statusCode).toBe(404)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: electrical })).json().lines).toHaveLength(2)
    await accounts!.identity.setStatus(buyer2.id, 'disabled', {}, { cli: true })
    expect((await app.inject({ url: '/api/std/purchase-accounts', headers: electrical })).json().accounts.map((user: { id: string }) => user.id)).toEqual([buyer1.id])
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer2.id })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: other })).statusCode).toBe(401)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1'])
    expect((await action('PUT', 'lines/line-1/sourcing', other, { revision: 3, sourcing: 'Direct', chosenVendorCode: 'VEN-001' })).statusCode).toBe(401)
    const source = await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125.00', expectedAt: '2026-11-20T14:00' }] })
    expect(source.statusCode, source.body).toBe(200)
    const order = await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    expect(order.statusCode, order.body).toBe(200)
    expect(order.json()).toMatchObject({ status: 'sent', poNumber: expect.stringMatching(/^PO-\d{2}-\d{5}$/) })
    expect(mailer.sent).toHaveLength(1)
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 5, purchaseUserId: buyer1.id })).statusCode).toBe(409)
    expect((await action('PATCH', 'lines/line-1/expected', purchase, { revision: 5, revisedExpectedAt: '2026-11-22T11:00', reason: 'Vendor update' })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: 6, quantity: 2, receivedAt: '2026-11-22T15:00' })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: 7, quantity: 3, receivedAt: '2026-11-23T10:00' })).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ orderQty: 5, expectedAt: '2026-11-20T08:30:00.000Z', revisedExpectedAt: '2026-11-22T05:30:00.000Z', receipts: [{ quantity: 2 }, { quantity: 3 }] })
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines[0].receivedQty).toBe(5)
  })

  it('blocks zero shortage routing and supports RFQ before choosing a quotation', async () => {
    const { action, electrical, purchase, buyer1, mailer, database } = await setup()
    expect((await action('POST', 'lines/line-2/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-2/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '' }] })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 5, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '2026-11-21T13:00' }] })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 6 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(2)
    expect(database.getState().stdLines![0].poNumber).toMatch(/^PO-/)
  })

  it('reconciles uncertain mail before retry and requires Director cancellation before stock correction', async () => {
    const { app, action, electrical, purchase, buyer1, mailer, database } = await setup()
    const director = await signIn(app, 'director')
    await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
    await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
    await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125', expectedAt: '2026-11-20T14:00' }] })
    mailer.failFor.add('quotes@apexprecision.example')
    const uncertain = await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    expect(uncertain.json().status).toBe('uncertain')
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).statusCode).toBe(409)
    expect((await action('POST', 'dispatches/' + database.getState().stdDispatches![0].id + '/reconcile', purchase, { mailboxChecked: true, delivery: 'not-sent' })).json().status).toBe('failed')
    mailer.failFor.clear()
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect((await action('PATCH', 'lines/line-1/stock', electrical, { revision: 5, inStock: 2, reason: 'Count corrected' })).statusCode).toBe(409)
    expect((await app.inject({ url: '/api/std/cancellable', headers: director })).json().lines).toHaveLength(1)
    expect((await action('POST', 'lines/line-1/cancel', director, { revision: 5, reason: 'Stock discrepancy' })).json().status).toBe('sent')
    expect((await action('PATCH', 'lines/line-1/stock', electrical, { revision: 6, inStock: 2 })).statusCode).toBe(200)
    expect(database.getState().stdLines![0].orderQty).toBe(4)
    expect(database.getState().stdLines![0].approvedAt).toBeUndefined()
    expect(database.getState().stdLines![0].poSentAt).toBeUndefined()
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 7 })).statusCode).toBe(200)
  })

  it('moves a sent PO to another active buyer when the original account is disabled', async () => {
    const { app, accounts, action, electrical, purchase, other, buyer1, buyer2, database } = await setup()
    await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
    await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
    await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '100', expectedAt: '2026-11-20T14:00' }] })
    await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    const poNumber = database.getState().stdLines![0].poNumber
    await accounts!.identity.setStatus(buyer1.id, 'disabled', {}, { cli: true })
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).statusCode).toBe(401)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 5, purchaseUserId: buyer2.id })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: other })).json().lines[0].poNumber).toBe(poNumber)
    expect((await action('POST', 'lines/line-1/receipts', other, { revision: 6, quantity: 5, receivedAt: '2026-11-21T11:00' })).statusCode).toBe(200)
  })

  it('sends one quantities-only direct PO for two STD lines and keeps its sent price snapshot', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { app, action, database, electrical, purchase, buyer1, mailer } = await setup(start)
    const approved = await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }] })
    expect(approved.statusCode, approved.body).toBe(200)
    const assigned = await action('POST', 'orders/5069/lines/batch', electrical, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 2, changes: { purchaseUserId: buyer1.id } })) })
    expect(assigned.statusCode, assigned.body).toBe(200)
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', deliveryDate, rows: [{ id: 'line-1', revision: 3, price: '' }, { id: 'line-2', revision: 3, price: '' }] })
    expect(direct.statusCode, direct.body).toBe(200)
    const sent = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows: direct.json().rows, requestId: randomUUID() })
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().results).toMatchObject([{ status: 'sent', lineIds: ['line-1', 'line-2'] }])
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0].text).toContain('5069-001-001')
    expect(mailer.sent[0].text).toContain('5069-001-002')
    const [first, second] = database.getState().stdLines!
    expect(first.poNumber).toBe(second.poNumber)
    expect(first).toMatchObject({ expectedAt: deliveryDate, sentUnitPrice: '' })
    const price = await action('PATCH', 'lines/line-1/direct-price', purchase, { revision: first.revision, price: '125.50' })
    expect(price.statusCode, price.body).toBe(200)
    expect(database.getState().stdLines![0].sentUnitPrice).toBe('')
    expect(database.getState().stdLines![0].quotes![0].price).toBe('125.50')
    expect(mailer.sent).toHaveLength(1)
    const director = await signIn(app, 'director')
    const cancelled = await action('POST', 'lines/line-1/cancel', director, { revision: database.getState().stdLines![0].revision, reason: 'Part no longer needed' })
    expect(cancelled.statusCode, cancelled.body).toBe(200)
    expect(mailer.sent[1].text).toContain('remaining 1 item')
    expect(database.getState().stdLines![1].poNumber).toBe(second.poNumber)
  })

  it('combines RFQs by vendor for several STD lines and preserves their RFQ history for a later direct order', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { action, database, electrical, purchase, buyer1, mailer } = await setup(start)
    await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }] })
    await action('POST', 'orders/5069/lines/batch', electrical, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 2, changes: { purchaseUserId: buyer1.id } })) })
    const sourced = await action('PUT', 'orders/5069/sourcing/batch', purchase, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [] })) })
    expect(sourced.statusCode, sourced.body).toBe(200)
    const rfqs = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'RFQ', rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 4 })), requestId: randomUUID() })
    expect(rfqs.statusCode, rfqs.body).toBe(200)
    expect(rfqs.json().results.map((item: { status: string }) => item.status)).toEqual(['sent', 'sent'])
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.sent[0].text).toContain('5069-001-002')
    expect(Object.keys(database.getState().stdLines![0].rfqSentTo!)).toEqual(['VEN-001', 'VEN-002'])
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const quotedLine = database.getState().stdLines![0]
    const quoted = await action('PUT', 'orders/5069/sourcing/batch', purchase, { rows: [{ id: quotedLine.id, revision: quotedLine.revision, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [{ vendorCode: 'VEN-002', price: '12.50', expectedAt: deliveryDate }] }] })
    expect(quoted.statusCode, quoted.body).toBe(200)
    const current = database.getState().stdLines![0]
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', deliveryDate, rows: [{ id: current.id, revision: current.revision, price: '' }] })
    expect(direct.statusCode, direct.body).toBe(200)
    expect(database.getState().stdLines![0].rfqSentTo).toMatchObject({ 'VEN-001': expect.any(String), 'VEN-002': expect.any(String) })
    expect(database.getState().audit.find((item) => item.reason === 'Saved STD direct order')?.changes[0].before).toMatchObject({ quotes: [{ vendorCode: 'VEN-002', price: '12.50' }] })
  })

  it('reconciles and retries one uncertain combined PO without changing its number', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { action, database, electrical, purchase, buyer1, mailer } = await setup(start)
    await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }] })
    await action('POST', 'orders/5069/lines/batch', electrical, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 2, changes: { purchaseUserId: buyer1.id } })) })
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', deliveryDate, rows: [{ id: 'line-1', revision: 3 }, { id: 'line-2', revision: 3 }] })
    const rows = direct.json().rows
    mailer.failFor.add('quotes@apexprecision.example')
    const uncertain = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID() })
    expect(uncertain.statusCode, uncertain.body).toBe(200)
    expect(uncertain.json().results).toMatchObject([{ status: 'uncertain', lineIds: ['line-1', 'line-2'] }])
    const dispatch = database.getState().stdDispatches![0]
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID() })).statusCode).toBe(409)
    expect((await action('POST', `dispatches/${dispatch.id}/reconcile`, purchase, { mailboxChecked: true, delivery: 'not-sent' })).json().status).toBe('failed')
    mailer.failFor.clear()
    const retried = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID() })
    expect(retried.json().results).toMatchObject([{ status: 'sent', poNumber: dispatch.poNumber }])
    expect(mailer.sent).toHaveLength(1)
    expect(database.getState().stdLines!.map((line) => line.poNumber)).toEqual([dispatch.poNumber, dispatch.poNumber])
  })
})
