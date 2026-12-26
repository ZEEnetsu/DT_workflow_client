import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { todayIst } from '../../src/shared/domain/input-rules.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { FakeDrive, FakeMailer, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

/** The India day `days` after `day`. */
const plus = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
// STD parts are bought from Hardware vendors: the directory vendors here are all Hardware, except one Job work shop.
const JOB_SHOP = { code: 'VEN-JOB', name: 'Job Shop', email: 'job@example.test', phone: '', categories: ['Job work'] }
const hardwareVendors = () => [...emptyState().vendors.map((vendor) => ({ ...vendor, categories: [...new Set([...(vendor.categories as string[] | undefined ?? []), 'Hardware'])] })), JOB_SHOP]
const initial = (): WorkflowState => ({ ...emptyState(), vendors: hardwareVendors(), machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdImportedOrders: [], stdCatalog: [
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
  it('keeps an emailed RFQ vendor eligible as winner on a mixed off-system row', async () => {
    const { database, buyer1, purchase, action } = await setup()
    const state = database.getState(), today = todayIst(), due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major', rfqVendorCodes: ['VEN-001'], rfqSentTo: { 'VEN-001': today }, quotes: [{ vendorCode: 'VEN-001', price: '90', expectedAt: due }] } : line) })
    const body = { rows: [{ id: 'line-1', revision: 1, slots: [{ name: 'Counter supplier', requestedDate: today, price: '80', dispatchDays: 3 }], winnerCode: 'VEN-001' }] }
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', purchase, body)).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ chosenVendorCode: 'VEN-001', rfqVendorCodes: ['VEN-001', expect.stringMatching(/^external:/)] })
    expect(database.getState().stdDispatches ?? []).toHaveLength(0)
  })
  it('saves off-system RFQ and PO sheet rows with free-text vendors, row dates and later corrections', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], orderQty: 2, inStock: 0 }
    const { database, buyer1, purchase, other, action, mailer } = await setup(start)
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => ({ ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major' })) })
    const today = todayIst(), yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    const due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const later = new Date(Date.parse(`${today}T00:00:00Z`) + 9 * 86_400_000).toISOString().slice(0, 10)
    const rfq = { rows: [{ id: 'line-1', revision: 1, slots: [{ name: 'Walk-in supplier', requestedDate: yesterday, price: '125.50', dispatchDays: 3, transitDays: 4 }, { name: 'Second RFQ vendor', requestedDate: today, price: '' }], winnerSlot: 0 }] }
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', other, rfq)).statusCode).toBe(403)
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', purchase, { rows: [{ ...rfq.rows[0], slots: [{ ...rfq.rows[0].slots[0], price: 'abc' }] }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', purchase, rfq)).statusCode).toBe(200)
    const first = database.getState().stdLines![0]
    expect(first.rfqSentTo?.[first.chosenVendorCode!]).toBe(yesterday)
    expect(first.rfqSentTo?.[first.rfqVendorCodes![1]]).toBe(today)
    expect(database.getState().stdExternalVendors?.[0].name).toBe('Walk-in supplier')
    const po = { rows: [
      { id: 'line-1', revision: 2, vendorName: 'Walk-in supplier', vendorCode: first.chosenVendorCode, placedDate: yesterday, dispatchDays: 3, transitDays: 4, price: '125.50', reference: '' },
      { id: 'line-2', revision: 1, vendorName: 'Counter B', placedDate: today, dispatchDays: 5, transitDays: 4, price: '80', reference: 'COUNTER-B' },
    ] }
    // Every PO carries a unit price, an off-system record too.
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, { rows: [po.rows[0], { ...po.rows[1], price: '' }] })).json().error).toBe('Every part on a PO needs a unit price.')
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, { rows: [{ ...po.rows[0], revision: 99 }, po.rows[1]] })).statusCode).toBe(409)
    expect(database.getState().stdLines![1].poSentAt).toBeUndefined()
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, po)).statusCode).toBe(200)
    // The vendor's dispatch day is the placed day + its days; the arrival adds our transit.
    expect(database.getState().stdLines![0]).toMatchObject({ poSource: 'manual', poSentAt: yesterday, dispatchDueAt: plus(yesterday, 3), transitDays: 4, expectedAt: plus(yesterday, 7) })
    expect(database.getState().stdLines![1]).toMatchObject({ poSource: 'manual', poSentAt: today, dispatchDueAt: plus(today, 5), transitDays: 4, expectedAt: later, poNumber: 'COUNTER-B' })
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: 3, quantity: 2, receivedAt: today })).statusCode).toBe(200)
    const code = database.getState().stdLines![0].chosenVendorCode!
    const corrected = { rows: [{ id: 'line-1', revision: 4, slots: [{ vendorCode: code, name: 'Walk-in supplier corrected', requestedDate: yesterday, price: '130', dispatchDays: 5, transitDays: 4 }, { vendorCode: first.rfqVendorCodes![1], name: 'Second RFQ vendor', requestedDate: today, price: '' }], winnerSlot: 0 }] }
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', purchase, corrected)).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/off-system/rfqs/save', purchase, { ...corrected, reason: 'Supplier changed delivery promise' })).statusCode).toBe(200)
    const changed = database.getState().stdLines![0]
    expect(changed).toMatchObject({ dispatchDueAt: plus(yesterday, 5), expectedAt: plus(yesterday, 7), revisedExpectedAt: plus(yesterday, 9) })
    expect(changed.chosenVendorCode).not.toBe(code)
    expect(database.getState().stdExternalVendors?.find((vendor) => vendor.code === changed.chosenVendorCode)?.name).toBe('Walk-in supplier corrected')
    // The same lead time keeps the dates; a new one moves them, with a reason.
    const poCorrection = { rows: [{ id: 'line-1', revision: 5, vendorCode: changed.chosenVendorCode, vendorName: 'Walk-in supplier corrected', placedDate: yesterday, dispatchDays: 5, transitDays: 4, price: '130', reference: 'COUNTER-1' }] }
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, { ...poCorrection, rows: [{ ...poCorrection.rows[0], dispatchDays: 2 }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, { ...poCorrection, rows: [{ ...poCorrection.rows[0], dispatchDays: undefined }] })).json().error).toBe('Enter the dispatch days the vendor quoted.')
    expect((await action('POST', 'orders/5069/off-system/pos/save', purchase, poCorrection)).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ poNumber: 'COUNTER-1', revisedExpectedAt: plus(yesterday, 9), receipts: [expect.objectContaining({ quantity: 2 })] })
    expect(mailer.sent).toHaveLength(0)
    expect(database.getState().audit.some((item) => item.reason === 'Supplier changed delivery promise')).toBe(true)
  })
  it('records an off-system RFQ and PO with vendor names typed in the same request', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], orderQty: 2, inStock: 0 }
    const { app, database, buyer1, purchase, other, action } = await setup(start)
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => ({ ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major' })) })
    // A new vendor's transit days set the arrival: dispatch in 3 days, 4 days on the road.
    const vendor = { name: 'Walk-in supplier', email: '', phone: '12345', note: 'Counter purchase', transitDays: 4 }
    const deliveryDate = plus(todayIst(), 7)
    const poBody = { vendor, placedDate: todayIst(), dispatchDays: 3, rows: [{ id: 'line-2', revision: 1, price: '40' }] }
    expect((await action('POST', 'orders/5069/orders/record', purchase, { ...poBody, rows: [{ id: 'line-2', revision: 1, price: '' }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/orders/record', purchase, { ...poBody, vendor: undefined })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/orders/record', purchase, { ...poBody, vendorCode: 'VEN-001' })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/orders/record', other, poBody)).statusCode).toBe(403)
    expect((await action('POST', 'orders/5069/orders/record', purchase, { ...poBody, rows: [{ id: 'line-2', revision: 99, price: '40' }] })).statusCode).toBe(409)
    expect(database.getState().stdExternalVendors ?? []).toHaveLength(0)
    const rfq = await action('POST', 'orders/5069/rfqs/record', purchase, { vendor, requestedDate: todayIst(), rows: [{ id: 'line-1', revision: 1 }] })
    expect(rfq.statusCode, rfq.body).toBe(200)
    const po = await action('POST', 'orders/5069/orders/record', purchase, poBody)
    expect(po.statusCode, po.body).toBe(200)
    const vendors = database.getState().stdExternalVendors!
    expect(vendors.map((item) => item.name)).toEqual(['Walk-in supplier', 'Walk-in supplier'])
    expect(database.getState().stdLines![0].rfqSource?.[vendors[0].code]).toBe('manual')
    expect(database.getState().stdLines![1]).toMatchObject({ chosenVendorCode: vendors[1].code, poSource: 'manual', dispatchDueAt: plus(todayIst(), 3), transitDays: 4, expectedAt: deliveryDate })
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().vendors).toEqual(expect.arrayContaining([expect.objectContaining({ code: vendors[1].code, name: vendor.name })]))
    expect(database.getState().stdDispatches ?? []).toHaveLength(0)
    expect((await action('PATCH', 'lines/line-2/manual-order', purchase, { revision: 2, vendor: { ...vendor, name: 'Corrected supplier' }, placedDate: todayIst(), dispatchDays: 3, reference: '', price: '' })).statusCode).toBe(400)
    expect((await action('PATCH', 'lines/line-2/manual-order', purchase, { revision: 2, vendor: { ...vendor, name: 'Corrected supplier' }, placedDate: todayIst(), dispatchDays: 3, reference: '', price: '40' })).statusCode).toBe(200)
    expect(database.getState().stdExternalVendors!.at(-1)?.name).toBe('Corrected supplier')
  })
  it('records batch work with an external vendor without mail, then tracks receiving and Purchase cancellation', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], orderQty: 2, inStock: 0 }
    const { app, database, buyer1, purchase, other, action } = await setup(start)
    const director = await signIn(app, 'director')
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => ({ ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major' })) })
    const vendorReply = await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Local supplier', email: '', phone: '12345', note: 'Counter order' })
    expect(vendorReply.statusCode, vendorReply.body).toBe(200)
    const vendor = vendorReply.json().vendor
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().vendors).toEqual(expect.arrayContaining([expect.objectContaining({ code: vendor.code, external: true })]))
    const rows = [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }]
    expect((await action('POST', 'orders/5069/rfqs/record', other, { vendorCode: vendor.code, requestedDate: todayIst(), rows })).statusCode).toBe(403)
    const rfq = await action('POST', 'orders/5069/rfqs/record', purchase, { vendorCode: vendor.code, requestedDate: todayIst(), rows })
    expect(rfq.statusCode, rfq.body).toBe(200)
    expect(database.getState().stdLines![0].rfqSource?.[vendor.code]).toBe('manual')
    expect(database.getState().stdDispatches ?? []).toHaveLength(0)
    expect((await action('POST', `lines/line-1/rfq/${encodeURIComponent(vendor.code)}/send`, purchase, { revision: 2 })).statusCode).toBe(409)
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const po = await action('POST', 'orders/5069/orders/record', purchase, { vendorCode: vendor.code, placedDate: todayIst(), dispatchDays: 7, reference: '', rows: [{ id: 'line-1', revision: 2, price: '20' }, { id: 'line-2', revision: 2, price: '25' }] })
    expect(po.statusCode, po.body).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ poSource: 'manual', expectedAt: deliveryDate })
    expect(database.getState().stdLines![0].poNumber).toBeUndefined()
    expect(database.getState().stdLines![0].manualPoId).toBe(database.getState().stdLines![1].manualPoId)
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })).json().lines[0]).toMatchObject({ vendorName: 'Local supplier', poSource: 'manual' })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 3 })).statusCode).toBe(409)
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: 3, quantity: 2, receivedAt: todayIst() })).statusCode).toBe(200)
    expect((await action('PATCH', 'lines/line-1/manual-order', purchase, { revision: 4, vendorCode: vendor.code, placedDate: todayIst(), dispatchDays: 7, reference: 'EXT-1', price: '20' })).statusCode).toBe(409)
    // Purchase cancels its own off-system PO without email; the Director no longer does.
    const offSystemCancel = { kind: 'PO', vendorCode: vendor.code, offSystem: true, lines: [{ id: 'line-2', revision: 3 }], reason: 'Cancelled externally', requestId: randomUUID() }
    expect((await action('POST', 'orders/5069/cancel', director, offSystemCancel)).statusCode).toBe(403)
    expect((await action('POST', 'orders/5069/cancel', purchase, { ...offSystemCancel, lines: [{ id: 'line-1', revision: 4 }] })).json().error).toBe('Parts were already received on this purchase order, so it can no longer be cancelled.')
    expect((await action('POST', 'orders/5069/cancel', purchase, { ...offSystemCancel, offSystem: false })).json().error).toBe('This purchase order was placed off-system.')
    const offCancelled = await action('POST', 'orders/5069/cancel', purchase, offSystemCancel)
    expect(offCancelled.statusCode, offCancelled.body).toBe(200)
    expect(database.getState().stdLines![1].poSentAt).toBeUndefined()
    expect(database.getState().stdLines![1].cancellations).toEqual([expect.objectContaining({ kind: 'PO', vendorCode: vendor.code, offSystem: true, reason: 'Cancelled externally', quantity: 2, by: buyer1.displayName })])
    expect(database.getState().stdDispatches ?? []).toHaveLength(0)
  })

  it('emails an order-scoped external vendor when an address is supplied', async () => {
    const { app, action, database, buyer1, purchase, electrical, mailer } = await setup()
    await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
    await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
    const reply = await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Email supplier', email: 'supplier@example.test', phone: '', note: '' })
    expect(reply.statusCode, reply.body).toBe(200)
    const vendorCode = reply.json().vendor.code
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const source = await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: vendorCode, quotes: [{ vendorCode, price: '40', expectedAt: deliveryDate }] })
    expect(source.statusCode, source.body).toBe(200)
    const order = await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    expect(order.statusCode, order.body).toBe(200)
    expect(database.getState().stdLines![0].poSource).toBeUndefined()
    expect(mailer.sent).toHaveLength(1)
  })
  it('audits corrections to external vendors and off-system RFQ and PO records', async () => {
    const { database, buyer1, purchase, other, action } = await setup()
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => line.id === 'line-1'
      ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major' }
      : line) })
    const first = (await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Counter A', email: '', phone: '', note: '' })).json().vendor
    const second = (await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Counter B', email: '', phone: '', note: '' })).json().vendor
    expect((await action('PATCH', `orders/5069/external-vendors/${first.code}`, other, { revision: 1, name: 'Wrong', email: '', phone: '', note: '' })).statusCode).toBe(403)
    expect((await action('PATCH', `orders/5069/external-vendors/${first.code}`, purchase, { revision: 1, name: 'Counter A corrected', email: '', phone: '98765', note: 'Walk-in' })).statusCode).toBe(200)
    expect((await action('POST', 'orders/5069/rfqs/record', purchase, { vendorCode: first.code, requestedDate: todayIst(), rows: [{ id: 'line-1', revision: 1 }] })).statusCode).toBe(200)
    expect((await action('PATCH', `lines/line-1/manual-rfq/${first.code}`, purchase, { revision: 2, vendorCode: second.code, requestedDate: todayIst() })).statusCode).toBe(200)
    expect(database.getState().stdLines![0].rfqSentTo?.[first.code]).toBeUndefined()
    expect(database.getState().stdLines![0].rfqSource?.[second.code]).toBe('manual')
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    expect((await action('POST', 'orders/5069/orders/record', purchase, { vendorCode: second.code, placedDate: todayIst(), dispatchDays: 7, rows: [{ id: 'line-1', revision: 3, price: '25' }] })).statusCode).toBe(200)
    expect((await action('PATCH', 'lines/line-1/manual-order', purchase, { revision: 4, vendorCode: first.code, placedDate: todayIst(), dispatchDays: 7, reference: 'COUNTER-12', price: '25' })).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ chosenVendorCode: first.code, poNumber: 'COUNTER-12', poSource: 'manual' })
    expect(database.getState().audit.filter((item) => item.partId === 'line-1').map((item) => item.reason)).toEqual(expect.arrayContaining(['Corrected off-system RFQ', 'Corrected off-system PO']))
    expect(database.getState().stdDispatches ?? []).toHaveLength(0)
  })
  it('shows every STD line in the Major overview without granting actions on other routes', async () => {
    const start = initial()
    start.machines.push({ code: '5070', modelCode: '5070', orderNo: 1, name: 'Second machine', status: 'Active', serials: [1] })
    start.stdCatalog!.push({ id: 'catalog-3', modelCode: '5070', partNo: '5070-001-001', assemblyName: 'Controls', category: 'ELEC', description: 'Fuse', modelNo: 'F1', make: 'Maker' })
    start.stdLines!.push({ id: 'line-3', catalogId: 'catalog-3', orderCode: '5070', reqQtyPerMachine: 1, inStock: 0, orderQty: 1, revision: 1 })
    const { app, accounts, database, buyer1, buyer2, purchase, electrical, action } = await setup(start)
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => line.id === 'line-1'
      ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '100', expectedAt: '2026-12-10' }] }
      : line.id === 'line-2' ? { ...line, orderQty: 2, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer2.id, assigneeName: buyer2.displayName, purchaseRoute: 'minor', receipts: [{ id: 'receipt-1', quantity: 1, receivedAt: '2026-11-25T00:00:00Z', actorId: buyer2.id, actor: buyer2.displayName }] }
      : line) })
    const orders = (await app.inject({ url: '/api/std/orders', headers: purchase })).json().orders
    expect(orders.map((order: { code: string }) => order.code)).toEqual(['5069', '5070'])
    const response = await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().lines.map((line: { id: string; canAct: boolean }) => [line.id, line.canAct])).toEqual([['line-1', true], ['line-2', false]])
    expect(response.json().lines[0]).toMatchObject({ vendorName: 'Apex Precision Works', purchaseRoute: 'major' })
    expect(response.json().lines[0]).not.toHaveProperty('quotes')
    expect(response.json().lines[1]).toMatchObject({ purchaseRoute: 'minor', receivedQty: 1 })
    expect((await app.inject({ url: '/api/std/orders/5070/major-overview', headers: purchase })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-3'])
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: electrical })).statusCode).toBe(403)
    await accounts!.identity.createUser({ loginId: 'minor1', displayName: 'Minor One', roles: ['purchase_minor'] }, {}, { cli: true })
    const minor = await signIn(app, 'minor1')
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: minor })).statusCode).toBe(403)
    expect((await action('POST', 'minor/lines/line-2/receive', purchase, { revision: 1 })).statusCode).toBe(403)
    expect((await action('PUT', 'lines/line-2/sourcing', purchase, { revision: 1, sourcing: 'Direct', chosenVendorCode: 'VEN-001' })).statusCode).toBe(403)
  })

  it('keeps an explicit route when the assigned account holds both Purchase roles', async () => {
    const { app, accounts, action, electrical, database } = await setup()
    await accounts!.identity.createUser({ loginId: 'dualbuyer', displayName: 'Dual Buyer', roles: ['purchase', 'purchase_minor'] }, {}, { cli: true })
    const dual = (await accounts!.identity.listUsers()).find((user) => user.loginId === 'dualbuyer')!
    const dualSession = await signIn(app, 'dualbuyer')
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: dual.id, purchaseRoute: 'minor' })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: dualSession })).json().lines).toEqual([])
    expect((await app.inject({ url: '/api/std/minor/lines', headers: dualSession })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1'])
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 3, purchaseUserId: dual.id, purchaseRoute: 'major' })).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ purchaseRoute: 'major', routedAt: expect.any(String) })
    expect((await app.inject({ url: '/api/std/orders/5069', headers: dualSession })).json().lines.map((line: { id: string }) => line.id)).toEqual(['line-1'])
    expect((await app.inject({ url: '/api/std/minor/lines', headers: dualSession })).json().lines).toEqual([])
  })

  it('routes Minor parts across orders, sorts latest routing first, and receives each only once without a PO', async () => {
    const start = initial()
    start.machines.push({ code: '5070', modelCode: '5070', orderNo: 1, name: 'Rotary machine', status: 'Active', serials: [1] })
    start.stdCatalog!.push({ id: 'catalog-3', modelCode: '5070', partNo: '5070-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Fuse', modelNo: 'F1', make: 'Maker' })
    start.stdLines!.push({ id: 'line-3', catalogId: 'catalog-3', orderCode: '5070', reqQtyPerMachine: 2, inStock: 0, orderQty: 2, revision: 1 })
    const { app, accounts, action, electrical, purchase, buyer1, database } = await setup(start)
    await accounts!.identity.createUser({ loginId: 'minor1', displayName: 'Minor One', roles: ['purchase_minor'] }, {}, { cli: true })
    const minorAccount = (await accounts!.identity.listUsers()).find((user) => user.loginId === 'minor1')!
    const minor = await signIn(app, 'minor1')
    const picker = (await app.inject({ url: '/api/std/purchase-accounts', headers: electrical })).json().accounts
    expect(picker).toEqual(expect.arrayContaining([{ id: buyer1.id, name: 'Buyer One', loginId: 'buyer1', purchaseRoute: 'major' }, { id: minorAccount.id, name: 'Minor One', loginId: 'minor1', purchaseRoute: 'minor' }]))
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-3/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: minorAccount.id, purchaseRoute: 'minor' })).statusCode).toBe(200)
    expect((await action('POST', 'orders/5070/lines/batch', electrical, { rows: [{ id: 'line-3', revision: 2, changes: { purchaseUserId: minorAccount.id, purchaseRoute: 'minor' } }] })).statusCode).toBe(200)
    const minorView = (await app.inject({ url: '/api/std/minor/lines', headers: minor })).json().lines
    expect(minorView.map((line: { id: string }) => line.id)).toEqual(['line-3', 'line-1'])
    expect(minorView[0]).not.toHaveProperty('quotes')
    expect(minorView[0]).not.toHaveProperty('rfqVendorCodes')
    expect((await app.inject({ url: '/api/std/minor/lines', headers: purchase })).statusCode).toBe(403)
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines).toEqual([])
    expect((await action('POST', 'minor/lines/line-1/receive', purchase, { revision: 3 })).statusCode).toBe(403)
    expect((await action('PUT', 'lines/line-1/sourcing', minor, { revision: 3, sourcing: 'Direct', chosenVendorCode: 'VEN-001' })).statusCode).toBe(403)
    const received = await action('POST', 'minor/lines/line-1/receive', minor, { revision: 3 })
    expect(received.statusCode, received.body).toBe(200)
    expect(received.json().line.receipts[0]).toMatchObject({ quantity: 5, actor: 'Minor One' })
    expect((await action('POST', 'minor/lines/line-1/receive', minor, { revision: 3 })).statusCode).toBe(409)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 4, purchaseUserId: buyer1.id, purchaseRoute: 'major' })).statusCode).toBe(409)
    expect((await action('POST', 'orders/5069/lines/batch', electrical, { rows: [{ id: 'line-1', revision: 4, changes: { inStock: 2 } }] })).statusCode).toBe(409)
    expect(database.getState().stdLines!.find((line) => line.id === 'line-1')?.receipts).toHaveLength(1)
    expect((await app.inject({ url: '/api/std/minor/lines', headers: minor })).json().lines.find((line: { id: string }) => line.id === 'line-1').receivedQty).toBe(5)
    const director = await signIn(app, 'director')
    const switched = await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: director, payload: { role: 'purchase_minor' } })
    expect(switched.statusCode, switched.body).toBe(200)
    expect((await app.inject({ url: '/api/std/minor/lines', headers: director })).json().lines).toHaveLength(2)
    expect((await action('POST', 'minor/lines/line-3/receive', director, { revision: 3 })).statusCode).toBe(200)
    expect(database.getState().audit[0]).toMatchObject({ actor: switched.json().user.displayName, role: 'Purchase Minor' })
  })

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
    // STD cancellation is Purchase's own, so the Director no longer reads the Purchase sender.
    expect((await app.inject({ url: '/api/std/mail/status', headers: director })).statusCode).toBe(403)
    await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
    await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
    // The vendor's own quotation ref is optional, at most 60 characters, and printed on the PO.
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125', expectedAt: '2026-11-20T14:00', reference: 'x'.repeat(61) }] })).statusCode).toBe(400)
    await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125', expectedAt: '2026-11-20T14:00', reference: '  APX/Q/77, 18 Dec 2026 ' }] })
    expect(database.getState().stdLines![0].quotes?.[0].reference).toBe('APX/Q/77, 18 Dec 2026')
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(senders.purchase.sent[0].text).toContain('Your quotation: APX/Q/77, 18 Dec 2026')
    expect((await action('POST', 'orders/5069/cancel', purchase, { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: 5 }], reason: 'No longer needed', requestId: randomUUID() })).json().status).toBe('sent')
    expect(senders.purchase.sent).toHaveLength(2)
    expect(senders.purchase.sent[0].subject).toMatch(/^Purchase order PO-\d{2}-00001 · 1 item$/)
    expect(senders.purchase.sent[0].html).toContain('R1')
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
    expect(database.getState().audit[0]).toMatchObject({ actorId: switched.json().user.id, actor: switched.json().user.displayName, role: 'Purchase Major' })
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
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets['STD'], { header: 1, defval: '' })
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
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().lines).toEqual([])
    expect((await app.inject({ url: '/api/std/orders/5069', headers: other })).json().lines).toEqual([])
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
    const { app, action, electrical, purchase, buyer1, mailer, database } = await setup()
    expect((await action('POST', 'lines/line-2/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-2/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '' }] })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 5, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '' }] })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })).json().lines[0]).toMatchObject({ readyForPo: false, needs: 'lead' })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 6 })).statusCode).toBe(400)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 6, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '' }] })).statusCode).toBe(200)
    expect(database.getState().stdLines![0].chosenVendorCode).toBeUndefined()
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 7, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '2026-11-21T13:00' }] })).statusCode).toBe(200)
    const ready = (await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })).json().lines[0]
    expect(ready.readyForPo).toBe(true)
    expect(ready.needs).toBeUndefined()
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 8 })).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(2)
    expect(database.getState().stdLines![0].poNumber).toMatch(/^PO-/)
  })

  it('reconciles uncertain mail before retry and requires cancellation before stock correction', async () => {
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
    const register = (await app.inject({ url: '/api/std/register', headers: purchase })).json()
    expect(register.pos).toEqual([expect.objectContaining({ kind: 'PO', scope: 'std', status: 'Delayed', vendorCode: 'VEN-001', lines: [expect.objectContaining({ id: 'line-1', open: true })] })])
    expect((await app.inject({ url: '/api/std/register', headers: director })).statusCode).toBe(403)
    expect((await action('POST', 'orders/5069/cancel', purchase, { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: 5 }], reason: 'Stock discrepancy', requestId: randomUUID() })).json().status).toBe('sent')
    expect((await app.inject({ url: '/api/std/register', headers: purchase })).json().pos).toEqual([expect.objectContaining({ status: 'Cancelled', cancellation: expect.objectContaining({ reason: 'Stock discrepancy', email: expect.objectContaining({ status: 'sent' }) }) })])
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

  it('says a direct order saved with only its delivery date still needs the unit price', async () => {
    const { app, action, electrical, purchase, buyer1, mailer } = await setup()
    expect((await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })).statusCode).toBe(200)
    const due = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const saved = await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: due }] })
    expect(saved.statusCode, saved.body).toBe(200)
    const overview = () => app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase }).then((response) => response.json().lines[0])
    expect(await overview()).toMatchObject({ readyForPo: false, needs: 'price' })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).statusCode).toBe(400)
    expect(mailer.sent).toHaveLength(0)
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 4, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '125', expectedAt: due }] })).statusCode).toBe(200)
    const priced = await overview()
    expect(priced.readyForPo).toBe(true)
    expect(priced.needs).toBeUndefined()
  })

  it('sends one direct PO for two STD lines with a price and delivery date per part', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { app, action, database, electrical, purchase, buyer1, mailer } = await setup(start)
    const approved = await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }] })
    expect(approved.statusCode, approved.body).toBe(200)
    const assigned = await action('POST', 'orders/5069/lines/batch', electrical, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 2, changes: { purchaseUserId: buyer1.id } })) })
    expect(assigned.statusCode, assigned.body).toBe(200)
    const today = todayIst()
    const rows = [{ id: 'line-1', revision: 3, price: '125.50', dispatchDays: 3 }, { id: 'line-2', revision: 3, price: '40', dispatchDays: 5 }]
    // A price and dispatch days for every part; one transit allowance for the vendor.
    expect((await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [rows[0], { ...rows[1], price: '' }] })).json().error).toBe('Every part on a PO needs a unit price.')
    expect((await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [rows[0], { ...rows[1], dispatchDays: undefined }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [rows[0], { ...rows[1], dispatchDays: -1 }] })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', deliveryDate: today, rows })).statusCode).toBe(400)
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', transitDays: 4, rows })
    expect(direct.statusCode, direct.body).toBe(200)
    const sent = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows: direct.json().rows, requestId: randomUUID() })
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().results).toMatchObject([{ status: 'sent', lineIds: ['line-1', 'line-2'] }])
    expect(mailer.sent).toHaveLength(1)
    // STD purchase orders name each item by its Model No.; part numbers, the assembly and the machine model are never mentioned.
    for (const body of [mailer.sent[0].html, mailer.sent[0].text]) for (const partNo of ['5069-001-001', '5069-001-002']) expect(body).not.toContain(partNo)
    expect(mailer.sent[0].text).toContain('Grand total')
    expect(mailer.sent[0].subject).toMatch(/^Purchase order PO-\d{2}-\d{5} · 2 items$/)
    expect(mailer.sent[0].text).toMatch(/1\. R1 · Relay\n   Make: Maker · Qty: 5 · Unit price: ₹125\.50 · Amount: ₹627\.50\n   Dispatch on or before: \d+ \w+ \d{4}/)
    // The vendor is asked for its dispatch only; our transit stays internal.
    expect(mailer.sent[0].text).not.toContain('Deliver on or before')
    expect(mailer.sent[0].text).toContain('Our GSTIN: 03AANFD5415D1ZV')
    expect(mailer.sent[0].text).toContain('Please acknowledge this order within 3 working days by replying to this email, and confirm the delivery dates. Not replied within given time treated as approved PO.')
    expect(mailer.sent[0].attachments ?? []).toEqual([])
    for (const body of [mailer.sent[0].subject, mailer.sent[0].html, mailer.sent[0].text]) for (const word of ['Electrical', 'Assembly', 'Model 5069', 'Model: 5069']) expect(body).not.toContain(word)
    const [first, second] = database.getState().stdLines!
    expect(first.poNumber).toBe(second.poNumber)
    expect(first).toMatchObject({ dispatchDueAt: plus(today, 3), transitDays: 4, expectedAt: plus(today, 7), sentUnitPrice: '125.50' })
    expect(second).toMatchObject({ dispatchDueAt: plus(today, 5), transitDays: 4, expectedAt: plus(today, 9), sentUnitPrice: '40' })
    // Its price came with the PO, so there is nothing to record later.
    expect((await action('PATCH', 'lines/line-1/direct-price', purchase, { revision: first.revision, price: '130' })).statusCode).toBe(409)
    const request = { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: database.getState().stdLines![0].revision }], reason: 'Part no longer needed', note: 'Please confirm', requestId: randomUUID() }
    const preview = await action('POST', 'orders/5069/cancel-preview', purchase, { kind: request.kind, vendorCode: request.vendorCode, lines: request.lines, note: request.note })
    expect(preview.statusCode, preview.body).toBe(200)
    expect(preview.json().text).toContain('remaining 1 item')
    const cancelled = await action('POST', 'orders/5069/cancel', purchase, request)
    expect(cancelled.statusCode, cancelled.body).toBe(200)
    // A second press of the same request sends nothing more.
    expect((await action('POST', 'orders/5069/cancel', purchase, request)).json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.sent[1].text).toContain('Please confirm')
    expect(mailer.sent[1].text).not.toContain('Part no longer needed')
    expect(mailer.sent[1].text).toContain('remaining 1 item')
    expect(mailer.sent[1].text).toContain('1. R1 · Relay\n   Part no.: 5069-001-001')
    for (const body of [mailer.sent[1].html, mailer.sent[1].text]) for (const word of ['Electrical', 'Model 5069', 'Model: 5069']) expect(body).not.toContain(word)
    expect(database.getState().stdLines![1].poNumber).toBe(second.poNumber)
  })

  it('refuses a PO email for a part without a price until the price is saved, and still records a price on an older quantities-only PO', async () => {
    const { action, database, buyer1, purchase, mailer } = await setup()
    const due = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const ready = { approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major' as const, sourcing: 'Direct' as const, rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: due }] }
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, ...ready } : line) })
    const refused = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows: [{ id: 'line-1', revision: 1 }], requestId: randomUUID() })
    expect(refused.json().error).toBe('Every part on a PO needs a unit price.')
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 1 })).json().error).toBe('Every part on a PO needs a unit price.')
    expect(mailer.sent).toHaveLength(0)
    // The mail review saves the typed price first, then sends.
    const priced = await action('PUT', 'orders/5069/sourcing/batch', purchase, { rows: [{ id: 'line-1', revision: 1, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '99', expectedAt: due }] }] })
    expect(priced.statusCode, priced.body).toBe(200)
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows: [{ id: 'line-1', revision: 2 }], requestId: randomUUID() })).statusCode).toBe(200)
    expect(database.getState().stdLines![0]).toMatchObject({ sentUnitPrice: '99' })
    // A PO sent with quantities only before prices became required can still get its price.
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, sentUnitPrice: '', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: due }] } : line) })
    const late = await action('PATCH', 'lines/line-1/direct-price', purchase, { revision: database.getState().stdLines![0].revision, price: '101' })
    expect(late.statusCode, late.body).toBe(200)
    expect(database.getState().stdLines![0].quotes![0].price).toBe('101')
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
    for (const body of [mailer.sent[0].html, mailer.sent[0].text]) expect(body).not.toContain('5069-001-002')
    expect(mailer.sent[0].subject).toMatch(/^RFQ-\d{2}-00001 · Request for quotation · 2 items$/)
    expect(mailer.sent[1].subject).toMatch(/^RFQ-\d{2}-00002 · Request for quotation · 2 items$/)
    expect(database.getState().stdDispatches?.filter((dispatch) => dispatch.kind === 'RFQ').map((dispatch) => dispatch.rfqNumber)).toEqual([expect.stringMatching(/-00001$/), expect.stringMatching(/-00002$/)])
    expect(mailer.sent[0].text.indexOf('1. R1 · Relay')).toBeLessThan(mailer.sent[0].text.indexOf('2. S1 · Switch'))
    for (const body of [mailer.sent[0].subject, mailer.sent[0].html, mailer.sent[0].text]) for (const word of ['Electrical', 'ELECTRICAL', 'Assembly', 'ASSEMBLY', 'Model 5069', 'Model: 5069']) expect(body).not.toContain(word)
    expect(Object.keys(database.getState().stdLines![0].rfqSentTo!)).toEqual(['VEN-001', 'VEN-002'])
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const quotedLine = database.getState().stdLines![0]
    const quoted = await action('PUT', 'orders/5069/sourcing/batch', purchase, { rows: [{ id: quotedLine.id, revision: quotedLine.revision, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [{ vendorCode: 'VEN-002', price: '12.50', expectedAt: deliveryDate }] }] })
    expect(quoted.statusCode, quoted.body).toBe(200)
    const current = database.getState().stdLines![0]
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [{ id: current.id, revision: current.revision, price: '15', dispatchDays: 7 }] })
    expect(direct.statusCode, direct.body).toBe(200)
    expect(database.getState().stdLines![0].rfqSentTo).toMatchObject({ 'VEN-001': expect.any(String), 'VEN-002': expect.any(String) })
    expect(database.getState().audit.find((item) => item.reason === 'Saved STD direct order')?.changes[0].before).toMatchObject({ quotes: [{ vendorCode: 'VEN-002', price: '12.50' }] })
  })

  it('sends separate optional RFQ terms per vendor and rejects invalid batch terms', async () => {
    const { action, database, buyer1, purchase, mailer } = await setup()
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'] } : line) })
    const rows = [{ id: 'line-1', revision: 1 }]
    const payload = (rfqTermsByVendor: Record<string, Record<string, string>>) => ({ kind: 'RFQ', rows, requestId: randomUUID(), rfqTermsByVendor })
    const tooLong = Array.from({ length: 51 }, () => 'word').join(' ')
    expect((await action('POST', 'orders/5069/mail/batch', purchase, payload({ 'VEN-001': { price: tooLong } }))).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/mail/batch', purchase, payload({ 'VEN-999': { price: 'Quote in INR' } }))).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID(), rfqTermsByVendor: { 'VEN-001': { price: 'Quote in INR' } } })).statusCode).toBe(400)
    expect(mailer.sent).toHaveLength(0)
    const terms = { 'VEN-001': { price: '  Quote per piece in INR  ', freight: '  ' }, 'VEN-002': { insurance: 'Buyer & supplier <agree>' } }
    const sent = await action('POST', 'orders/5069/mail/batch', purchase, payload(terms))
    expect(sent.statusCode, sent.body).toBe(200)
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.sent[0].text).toContain('RFQ terms\nPrice: Quote per piece in INR')
    expect(mailer.sent[0].text).not.toContain('Freight:')
    expect(mailer.sent[0].text).not.toContain('Insurance:')
    expect(mailer.sent[1].text).toContain('Insurance: Buyer & supplier <agree>')
    expect(mailer.sent[1].html).toContain('Buyer &amp; supplier &lt;agree&gt;')
    expect(database.getState().stdDispatches!.map((dispatch) => dispatch.rfqTerms)).toEqual([{ price: 'Quote per piece in INR' }, { insurance: 'Buyer & supplier <agree>' }])
  })

  it('accepts RFQ terms on the single-line endpoint and retains them for a failed retry', async () => {
    const { action, database, buyer1, purchase, mailer } = await setup()
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'] } : line) })
    expect((await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 1, rfqTerms: { validity: 'word '.repeat(51) } })).statusCode).toBe(400)
    mailer.failFor.add('quotes@apexprecision.example')
    const first = await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 1, rfqTerms: { validity: ' 30 days ' } })
    expect(first.json().status).toBe('uncertain')
    const dispatch = database.getState().stdDispatches![0]
    expect(dispatch.rfqTerms).toEqual({ validity: '30 days' })
    expect((await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 1, rfqTerms: { validity: '30 days' } })).statusCode).toBe(409)
    expect((await action('POST', `dispatches/${dispatch.id}/reconcile`, purchase, { mailboxChecked: true, delivery: 'not-sent' })).json().status).toBe('failed')
    mailer.failFor.clear()
    const retried = await action('POST', 'lines/line-1/rfq/VEN-001/send', purchase, { revision: 1, rfqTerms: { validity: '30 days' } })
    expect(retried.json().status).toBe('sent')
    expect(database.getState().stdDispatches![0].id).toBe(dispatch.id)
    expect(mailer.sent[0].text).toContain('Validity: 30 days')
  })

  it('sends optional remarks per vendor with an RFQ, quoted as written', async () => {
    const { action, database, buyer1, purchase, mailer } = await setup()
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'] } : line) })
    const rows = [{ id: 'line-1', revision: 1 }]
    const payload = (rfqTermsByVendor: Record<string, Record<string, string>>) => ({ kind: 'RFQ', rows, requestId: randomUUID(), rfqTermsByVendor })
    expect((await action('POST', 'orders/5069/mail/batch', purchase, payload({ 'VEN-001': { remarks: 'x'.repeat(501) } }))).statusCode).toBe(400)
    const sent = await action('POST', 'orders/5069/mail/batch', purchase, payload({ 'VEN-001': { remarks: '  Quote with GST shown separately.\nDelivery to Pune <plant 2>  ' }, 'VEN-002': { remarks: '   ' } }))
    expect(sent.statusCode, sent.body).toBe(200)
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.sent[0].text).toContain('Remarks\nQuote with GST shown separately.\nDelivery to Pune <plant 2>')
    expect(mailer.sent[0].html).toContain('Delivery to Pune &lt;plant 2&gt;')
    expect(mailer.sent[0].text).not.toContain('RFQ terms')
    expect(mailer.sent[1].text).not.toContain('Remarks')
    expect(database.getState().stdDispatches!.map((dispatch) => dispatch.rfqTerms)).toEqual([{ remarks: 'Quote with GST shown separately.\nDelivery to Pune <plant 2>' }, {}])
  })

  it('reconciles and retries one uncertain combined PO without changing its number', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { action, database, electrical, purchase, buyer1, mailer } = await setup(start)
    await action('POST', 'orders/5069/lines/approve-batch', electrical, { rows: [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }] })
    await action('POST', 'orders/5069/lines/batch', electrical, { rows: ['line-1', 'line-2'].map((id) => ({ id, revision: 2, changes: { purchaseUserId: buyer1.id } })) })
    const deliveryDate = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const direct = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [{ id: 'line-1', revision: 3, price: '10', dispatchDays: 7 }, { id: 'line-2', revision: 3, price: '12', dispatchDays: 7 }] })
    const rows = direct.json().rows
    mailer.failFor.add('quotes@apexprecision.example')
    const poTermsByVendor = { 'VEN-001': { paymentTerms: 'Net 30', freight: 'Included' } }
    const uncertain = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID(), poTermsByVendor })
    expect(uncertain.statusCode, uncertain.body).toBe(200)
    expect(uncertain.json().results).toMatchObject([{ status: 'uncertain', lineIds: ['line-1', 'line-2'] }])
    const dispatch = database.getState().stdDispatches![0]
    expect(dispatch.poTerms).toEqual(poTermsByVendor['VEN-001'])
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID() })).statusCode).toBe(409)
    expect((await action('POST', `dispatches/${dispatch.id}/reconcile`, purchase, { mailboxChecked: true, delivery: 'not-sent' })).json().status).toBe('failed')
    mailer.failFor.clear()
    const retried = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID(), poTermsByVendor })
    expect(retried.json().results).toMatchObject([{ status: 'sent', poNumber: dispatch.poNumber }])
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0].text).toContain('Payment: Net 30')
    expect(database.getState().stdLines!.map((line) => line.poNumber)).toEqual([dispatch.poNumber, dispatch.poNumber])
  })

  it('calculates GST per vendor and refuses the whole send while one vendor\'s part has no price', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], inStock: 0, orderQty: 2 }
    const { action, database, buyer1, purchase, mailer } = await setup(start)
    const due = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const priced = (second: string) => database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line, index) => ({ ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major' as const, sourcing: 'Direct' as const, chosenVendorCode: index ? 'VEN-002' : 'VEN-001', quotes: [{ vendorCode: index ? 'VEN-002' : 'VEN-001', price: index ? second : '1.01', expectedAt: due }] })) })
    priced('')
    const rows = [{ id: 'line-1', revision: 1 }, { id: 'line-2', revision: 1 }]
    const poTermsByVendor = { 'VEN-001': { paymentTerms: 'Net 30' }, 'VEN-002': { freight: 'At actuals' } }
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID(), poTermsByVendor })).json().error).toBe('Every part on a PO needs a unit price.')
    expect(mailer.sent).toHaveLength(0)
    priced('3')
    const sent = await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows, requestId: randomUUID(), poTermsByVendor })
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().results).toHaveLength(2)
    expect(mailer.sent).toHaveLength(2)
    expect(mailer.sent[0].text).toContain('Subtotal: ₹5.05\nGST 18%: ₹0.91\nGrand total: ₹5.96')
    expect(mailer.sent[0].text).toContain('Payment: Net 30')
    expect(mailer.sent[0].text).not.toContain('Freight:')
    expect(mailer.sent[1].text).toContain('Subtotal: ₹6.00\nGST 18%: ₹1.08\nGrand total: ₹7.08')
    expect(mailer.sent[1].text).toContain('Freight: At actuals')
    expect(database.getState().stdDispatches!.map((dispatch) => dispatch.poTerms)).toEqual([poTermsByVendor['VEN-001'], poTermsByVendor['VEN-002']])
  })

  it('limits each PO term to 50 words and applies terms to the single-line endpoint', async () => {
    const { action, database, buyer1, purchase, mailer } = await setup()
    const due = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major', sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '10', expectedAt: due }] } : line) })
    const fifty = Array.from({ length: 50 }, (_, index) => `word${index}`).join(' ')
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 1, poTerms: { warranty: `${fifty} extra` } })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/mail/batch', purchase, { kind: 'ORDER', rows: [{ id: 'line-1', revision: 1 }], requestId: randomUUID(), poTermsByVendor: { 'VEN-001': { delivery: `${fifty} extra` } } })).statusCode).toBe(400)
    expect(mailer.sent).toHaveLength(0)
    const sent = await action('POST', 'lines/line-1/order/send', purchase, { revision: 1, poTerms: { warranty: `  ${fifty}  `, packingAndForwarding: ' Included ' } })
    expect(sent.statusCode, sent.body).toBe(200)
    expect(database.getState().stdDispatches![0].poTerms).toEqual({ warranty: fifty, packingAndForwarding: 'Included' })
    expect(mailer.sent[0].text).toContain('GST 18%: ₹9')
    expect(mailer.sent[0].text).toContain(`Warranty: ${fifty}`)
    expect(mailer.sent[0].text).toContain('Packing and forwarding: Included')
  })
})

describe('one STD part\'s quotations from its details', () => {
  async function quoted() {
    const context = await setup()
    const { database, buyer1 } = context
    const state = database.getState(), today = todayIst(), due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => line.id === 'line-1' ? { ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': today }, quotes: [{ vendorCode: 'VEN-001', price: '90', expectedAt: '' }] } : line) })
    const save = (payload: unknown, headers = context.purchase) => context.action('PUT', 'orders/5069/lines/line-1/quotations', headers, payload)
    return { ...context, today, due, save, line: () => context.database.getState().stdLines!.find((line) => line.id === 'line-1')! }
  }

  it('saves the emailed vendors\' prices and an off-system RFQ in one step, with one revision', async () => {
    const { save, line, today, due, database } = await quoted()
    const result = await save({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: due }], offSystem: [{ name: 'Counter supplier', requestedDate: today, price: '80', dispatchDays: 4 }] })
    expect(result.statusCode).toBe(200)
    expect(result.json()).toMatchObject({ updated: 1, revision: 2 })
    const saved = line()
    expect(saved.revision).toBe(2)
    expect(saved.rfqVendorCodes).toEqual(['VEN-001', 'VEN-002', expect.stringMatching(/^external:/)])
    expect(saved.quotes).toEqual([{ vendorCode: 'VEN-001', price: '85', expectedAt: due }, { vendorCode: expect.stringMatching(/^external:/), price: '80', expectedAt: '', dispatchDays: 4, transitDays: 0 }])
    expect(saved.rfqSource).toEqual({ [saved.rfqVendorCodes![2]]: 'manual' })
    expect(database.getState().audit.map((entry) => entry.reason)).toEqual(expect.arrayContaining(['Saved STD quotation sheet', 'Saved off-system RFQ sheet', 'Added off-system RFQ vendor']))
    // The recorded RFQ is corrected later from the same details; it can't be dropped.
    expect((await save({ revision: 2, quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: due }], offSystem: [] })).statusCode).toBe(409)
    expect((await save({ revision: 2, quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: due }], offSystem: [{ vendorCode: saved.rfqVendorCodes![2], name: 'Counter supplier', requestedDate: today, price: '78' }] })).statusCode).toBe(200)
    expect(line().quotes![1]).toEqual({ vendorCode: saved.rfqVendorCodes![2], price: '78', expectedAt: '' })
  })

  it('saves nothing when the off-system part is refused, and keeps the sheet\'s rules', async () => {
    const { save, line, today, due, other } = await quoted()
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    expect((await save({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: '' }], offSystem: [{ name: 'Counter supplier', requestedDate: tomorrow, price: '80' }] })).statusCode).toBe(400)
    expect(line()).toMatchObject({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: '90', expectedAt: '' }] })
    // A price only from a vendor who had the RFQ, valid money, the current revision and the assigned buyer.
    expect((await save({ revision: 1, quotes: [{ vendorCode: 'VEN-002', price: '70', expectedAt: '' }] })).statusCode).toBe(400)
    expect((await save({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: 'abc', expectedAt: '' }] })).statusCode).toBe(400)
    expect((await save({ revision: 0, quotes: [{ vendorCode: 'VEN-001', price: '70', expectedAt: '' }] })).statusCode).toBe(409)
    expect((await save({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: '70', expectedAt: due }] }, other)).statusCode).toBe(403)
    expect((await save({ revision: 1, quotes: [{ vendorCode: 'VEN-001', price: '70', expectedAt: due }] })).statusCode).toBe(200)
    expect(line().quotes).toEqual([{ vendorCode: 'VEN-001', price: '70', expectedAt: due }])
    // Six vendors are refused, as on the sheet.
    const many = Array.from({ length: 4 }, (_, index) => ({ name: `Supplier ${index}`, requestedDate: today, price: '' }))
    expect((await save({ revision: 2, quotes: [{ vendorCode: 'VEN-001', price: '70', expectedAt: due }], offSystem: many })).statusCode).toBe(400)
  })
})

describe('the quotation sheet\'s one save, with the prices noted in the part details', () => {
  async function sheet() {
    const context = await setup()
    const { database, buyer1 } = context
    const state = database.getState(), today = todayIst(), due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => ({ ...line, orderQty: 3, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, assigneeName: buyer1.displayName, purchaseRoute: 'major', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': today }, quotes: [] })) })
    const save = (payload: unknown) => context.action('PUT', 'orders/5069/sourcing/batch', context.purchase, payload)
    const row = (id: string, change: Record<string, unknown> = {}) => ({ id, revision: 1, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [], ...change })
    return { ...context, today, due, save, row, line: (id: string) => context.database.getState().stdLines!.find((line) => line.id === id)! }
  }

  it('saves several parts\' prices, winners and off-system RFQs together', async () => {
    const { save, row, line, today, due, database } = await sheet()
    const result = await save({ rows: [
      row('line-1', { quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: due }], chosenVendorCode: 'VEN-001' }),
      row('line-2', { offSystem: [{ name: 'Counter supplier', requestedDate: today, price: '80', dispatchDays: 4, transitDays: 2 }] }),
    ] })
    expect(result.statusCode, result.body).toBe(200)
    expect(line('line-1')).toMatchObject({ revision: 2, chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '85', expectedAt: due }] })
    const second = line('line-2')
    expect(second.revision).toBe(2)
    expect(second.rfqVendorCodes).toEqual(['VEN-001', 'VEN-002', expect.stringMatching(/^external:/)])
    expect(second.rfqSource).toEqual({ [second.rfqVendorCodes![2]]: 'manual' })
    expect(database.getState().audit.map((entry) => entry.reason)).toEqual(expect.arrayContaining(['Saved STD quotation sheet', 'Saved off-system RFQ sheet', 'Added off-system RFQ vendor']))
  })

  it('keeps every rule of a part\'s own save, and saves nothing when one part is refused', async () => {
    const { save, row, line, today, due } = await sheet()
    const good = row('line-2', { quotes: [{ vendorCode: 'VEN-001', price: '60', expectedAt: '' }] })
    // A price only after the RFQ went out.
    expect((await save({ rows: [good, row('line-1', { quotes: [{ vendorCode: 'VEN-002', price: '70', expectedAt: '' }] })] })).json().error).toBe('Send the RFQ before recording its quotation.')
    // A winner needs a price.
    expect((await save({ rows: [good, row('line-1', { quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: due }], chosenVendorCode: 'VEN-001' })] })).statusCode).toBe(400)
    // An off-system RFQ can't be dated in the future.
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    expect((await save({ rows: [good, row('line-1', { offSystem: [{ name: 'Later shop', requestedDate: tomorrow, price: '' }] })] })).statusCode).toBe(400)
    expect(line('line-2')).toMatchObject({ revision: 1, quotes: [] })
    // A recorded RFQ stays.
    expect((await save({ rows: [row('line-1', { offSystem: [{ name: 'Counter supplier', requestedDate: today, price: '' }] })] })).statusCode).toBe(200)
    const recorded = line('line-1')
    expect((await save({ rows: [{ ...row('line-1', { rfqVendorCodes: recorded.rfqVendorCodes, quotes: recorded.quotes }), revision: 2, offSystem: [] }] })).statusCode).toBe(409)
  })
})

describe('Receiving\'s one save of new due dates', () => {
  it('moves several parts\' due dates with one reason, only on sent POs', async () => {
    const start = initial()
    start.stdLines![1] = { ...start.stdLines![1], orderQty: 2, inStock: 0 }
    const { database, buyer1, purchase, other, action } = await setup(start)
    const today = todayIst(), due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
    const later = new Date(Date.parse(`${today}T00:00:00Z`) + 12 * 86_400_000).toISOString().slice(0, 10)
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => ({ ...line, approvedAt: '2026-11-20T00:00:00Z', assigneeId: buyer1.id, purchaseRoute: 'major' as const, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '10', expectedAt: due }], poNumber: 'PO-1', poSentAt: '2026-12-01T05:00:00Z', expectedAt: due })) })
    const rows = [{ id: 'line-1', revision: 1, revisedExpectedAt: later }, { id: 'line-2', revision: 1, revisedExpectedAt: later }]
    expect((await action('POST', 'orders/5069/expected/batch', purchase, { rows })).statusCode).toBe(400)
    expect((await action('POST', 'orders/5069/expected/batch', other, { rows, reason: 'Vendor update' })).statusCode).toBe(403)
    expect((await action('POST', 'orders/5069/expected/batch', purchase, { rows: [rows[0], { ...rows[1], revision: 9 }], reason: 'Vendor update' })).statusCode).toBe(409)
    expect(database.getState().stdLines![0].revisedExpectedAt).toBeUndefined()
    const saved = await action('POST', 'orders/5069/expected/batch', purchase, { rows, reason: 'Vendor update' })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(database.getState().stdLines!.map((line) => [line.revisedExpectedAt, line.revision])).toEqual([[later, 2], [later, 2]])
    expect(database.getState().audit.filter((entry) => entry.reason === 'Vendor update')).toHaveLength(2)
    // Not before the PO is sent.
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-2' ? { ...line, poSentAt: undefined } : line) })
    expect((await action('POST', 'orders/5069/expected/batch', purchase, { rows: [{ id: 'line-2', revision: 2, revisedExpectedAt: due }], reason: 'Vendor update' })).statusCode).toBe(400)
  })
})

describe('STD vendors are Hardware vendors', () => {
  const due = () => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  async function ready() {
    const context = await setup()
    await context.action('POST', 'lines/line-1/approve', context.electrical, { revision: 1 })
    await context.action('POST', 'lines/line-1/assign', context.electrical, { revision: 2, purchaseUserId: context.buyer1.id })
    return context
  }
  const refused = (reply: { statusCode: number; body: string }) => {
    expect(reply.statusCode, reply.body).toBe(400)
    expect(reply.json().error).toBe('Only Hardware vendors can be chosen for STD parts. Job Shop is not marked Hardware.')
  }

  it('says which directory vendors are Hardware in the sheet', async () => {
    const { app, purchase } = await ready()
    const vendors = (await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().vendors
    expect(vendors).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'VEN-001', hardware: true }), expect.objectContaining({ code: 'VEN-JOB', hardware: false })]))
  })

  it('refuses a vendor of another type for RFQ, direct order and off-system records', async () => {
    const { action, purchase, database } = await ready()
    refused(await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-JOB'], quotes: [] }))
    refused(await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-JOB', quotes: [{ vendorCode: 'VEN-JOB', price: '40', expectedAt: due() }] }))
    refused(await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-JOB', rows: [{ id: 'line-1', revision: 3, price: '40', dispatchDays: 7 }] }))
    refused(await action('POST', 'orders/5069/rfqs/record', purchase, { vendorCode: 'VEN-JOB', requestedDate: todayIst(), rows: [{ id: 'line-1', revision: 3 }] }))
    refused(await action('POST', 'orders/5069/orders/record', purchase, { vendorCode: 'VEN-JOB', placedDate: todayIst(), dispatchDays: 7, reference: '', rows: [{ id: 'line-1', revision: 3, price: '40' }] }))
    expect(database.getState().stdLines![0]).toMatchObject({ revision: 3 })
    // A Hardware vendor and this order's own external vendor are fine.
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], quotes: [] })).statusCode).toBe(200)
    const external = (await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Counter shop', email: '', phone: '', note: '' })).json().vendor
    expect((await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 4, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', external.code], quotes: [] })).statusCode).toBe(200)
  })

  it('keeps a vendor of another type that the part already has', async () => {
    const { action, purchase, database } = await ready()
    const state = database.getState()
    database.setState({ ...state, stdLines: state.stdLines!.map((line) => line.id === 'line-1' ? { ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-JOB'] } : line) })
    const kept = await action('PUT', 'lines/line-1/sourcing', purchase, { revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-JOB', 'VEN-001'], quotes: [] })
    expect(kept.statusCode, kept.body).toBe(200)
    expect(database.getState().stdLines![0].rfqVendorCodes).toEqual(['VEN-JOB', 'VEN-001'])
  })
})

