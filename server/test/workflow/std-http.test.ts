import { afterEach, describe, expect, it } from 'vitest'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const initial = (): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdCatalog: [
  { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' },
  { id: 'catalog-2', modelCode: '5069', partNo: '5069-001-002', assemblyName: 'Electrical', category: 'ELEC', description: 'Switch', modelNo: 'S1', make: 'Maker' },
], stdLines: [
  { id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 1 },
  { id: 'line-2', catalogId: 'catalog-2', orderCode: '5069', reqQtyPerMachine: 1, inStock: 2, orderQty: 0, revision: 1 },
] })

async function setup() {
  const database = workflowPool(initial())
  const result = await testApp({ pool: database.pool })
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

  it('blocks zero shortage sourcing and supports RFQ before choosing a quotation', async () => {
    const { action, electrical, purchase, buyer1, mailer, database } = await setup()
    expect((await action('POST', 'lines/line-2/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-2/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    expect((await action('PUT', 'lines/line-2/sourcing', purchase, { revision: 3, sourcing: 'Direct', chosenVendorCode: 'VEN-001', rfqVendorCodes: [], quotes: [] })).statusCode).toBe(409)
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
    expect((await action('PATCH', 'lines/line-1/stock', electrical, { revision: 6, inStock: 2, reason: 'Count corrected' })).statusCode).toBe(200)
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
})
