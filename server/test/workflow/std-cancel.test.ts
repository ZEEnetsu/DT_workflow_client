import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { todayIst } from '../../src/shared/domain/input-rules.js'
import { emptyState, type StdOrderLine, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

const due = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
const sentAt = '2026-12-20T05:00:00.000Z'
const catalog = ['Relay', 'Switch', 'Fuse'].map((description, index) => ({ id: `catalog-${index + 1}`, modelCode: '5069', partNo: `5069-001-00${index + 1}`, assemblyName: 'Electrical', category: 'ELEC', description, modelNo: `M${index + 1}`, make: 'Maker' }))

async function setup(lines: (buyer: string) => StdOrderLine[]) {
  const start: WorkflowState = {
    ...emptyState(), vendors: emptyState().vendors.map((vendor) => ({ ...vendor, categories: ['Hardware'] })),
    machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdImportedOrders: [], stdCatalog: catalog, stdLines: [],
  }
  const database = workflowPool(start)
  const result = await testApp({ pool: database.pool })
  apps.push(result.app)
  await result.accounts!.identity.createUser({ loginId: 'buyer1', displayName: 'Buyer One', roles: ['purchase'] }, {}, { cli: true })
  await result.accounts!.identity.createUser({ loginId: 'buyer2', displayName: 'Buyer Two', roles: ['purchase'] }, {}, { cli: true })
  const buyer = (await result.accounts!.identity.listUsers()).find((user) => user.loginId === 'buyer1')!
  database.setState({ ...database.getState(), stdLines: lines(buyer.id) })
  const purchase = await signIn(result.app, 'buyer1')
  const other = await signIn(result.app, 'buyer2')
  const cancel = (headers: Record<string, string>, payload: Record<string, unknown>) => result.app.inject({ method: 'POST', url: '/api/std/orders/5069/cancel', headers, payload: { requestId: randomUUID(), reason: 'Not needed any more', ...payload } })
  return { ...result, database, purchase, other, cancel }
}

const base = (id: string, buyer: string, extra: Partial<StdOrderLine> = {}): StdOrderLine => ({
  id, catalogId: `catalog-${id.slice(-1)}`, orderCode: '5069', reqQtyPerMachine: 2, inStock: 0, orderQty: 4, revision: 3,
  approvedAt: '2026-12-19T00:00:00Z', approvedBy: 'Head', assigneeId: buyer, assigneeName: 'Buyer One', purchaseRoute: 'major', ...extra,
})
const onPo = (id: string, buyer: string, extra: Partial<StdOrderLine> = {}) => base(id, buyer, {
  sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '50', expectedAt: due }],
  poNumber: 'PO-26-00007', poSentAt: sentAt, expectedAt: due, sentUnitPrice: '50', ...extra,
})

describe('Purchase cancels its own STD vendor work', () => {
  it('cancels picked lines of one PO with one email; the rest stays on order and the cancelled lines go back to Electrical Head', async () => {
    const { app, database, purchase, other, cancel, mailer } = await setup((buyer) => [onPo('line-1', buyer), onPo('line-2', buyer), onPo('line-3', buyer)])
    const lines = [{ id: 'line-1', revision: 3 }, { id: 'line-2', revision: 3 }]
    expect((await cancel(other, { kind: 'PO', vendorCode: 'VEN-001', lines })).statusCode).toBe(403)
    expect((await cancel(purchase, { kind: 'PO', vendorCode: 'VEN-001', lines, reason: 'x' })).json().error).toBe('Write a short reason in words (at least 4 characters).')
    expect((await cancel(purchase, { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: 2 }] })).statusCode).toBe(409)
    const done = await cancel(purchase, { kind: 'PO', vendorCode: 'VEN-001', lines, note: 'Sorry for the change' })
    expect(done.statusCode, done.body).toBe(200)
    expect(done.json().status).toBe('sent')
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0].subject).toBe('Order cancelled · PO-26-00007 · stop all work')
    expect(mailer.sent[0].text).toContain('remaining 1 item')
    expect(mailer.sent[0].text).toContain('Sorry for the change')
    expect(mailer.sent[0].text).not.toContain('Not needed any more')
    const [first, second, third] = database.getState().stdLines!
    for (const line of [first, second]) {
      expect(line.poSentAt).toBeUndefined()
      expect(line.approvedAt).toBeUndefined()
    }
    for (const line of [first, second]) expect(line).toMatchObject({ cancelledBy: 'Buyer One', cancellations: [expect.objectContaining({ kind: 'PO', poNumber: 'PO-26-00007', quantity: 4, reason: 'Not needed any more', note: 'Sorry for the change' })] })
    expect(first.cancellations![0].id).toBe(second.cancellations![0].id)
    expect(third).toMatchObject({ poNumber: 'PO-26-00007', approvedAt: '2026-12-19T00:00:00Z' })
    const register = (await app.inject({ url: '/api/std/register', headers: purchase })).json()
    expect(register.pos.map((doc: { status: string; lines: unknown[] }) => [doc.status, doc.lines.length])).toEqual(expect.arrayContaining([['Ordered', 1], ['Cancelled', 2]]))
    expect(register.pos).toHaveLength(2)
    // Another account sees none of these lines.
    expect((await app.inject({ url: '/api/std/register', headers: other })).json()).toEqual({ pos: [], rfqs: [] })
  })

  it('withdraws an emailed RFQ with a notice and an off-system one without; the vendor stops being chosen', async () => {
    const { app, database, purchase, cancel, mailer } = await setup((buyer) => [
      base('line-1', buyer, { sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': sentAt, 'VEN-002': sentAt }, quotes: [{ vendorCode: 'VEN-001', price: '40', expectedAt: due }], chosenVendorCode: 'VEN-001' }),
      base('line-2', buyer, { sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'external:x'], rfqSentTo: { 'VEN-001': sentAt, 'external:x': sentAt }, rfqSource: { 'external:x': 'manual' } }),
    ])
    const emailed = await cancel(purchase, { kind: 'RFQ', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: 3 }, { id: 'line-2', revision: 3 }] })
    expect(emailed.statusCode, emailed.body).toBe(200)
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0].subject).toBe('Quotation request withdrawn')
    const [first, second] = database.getState().stdLines!
    expect(first.chosenVendorCode).toBeUndefined()
    expect(first).toMatchObject({ rfqVendorCodes: ['VEN-002'], rfqSentTo: { 'VEN-002': sentAt }, quotes: [], approvedAt: '2026-12-19T00:00:00Z', cancellations: [expect.objectContaining({ kind: 'RFQ', vendorCode: 'VEN-001', dispatchId: expect.any(String) })] })
    expect(second.rfqSentTo).toEqual({ 'external:x': sentAt })

    expect((await cancel(purchase, { kind: 'RFQ', vendorCode: 'external:x', lines: [{ id: 'line-2', revision: 4 }] })).json().error).toBe('This RFQ was made off-system.')
    const offSystem = await cancel(purchase, { kind: 'RFQ', vendorCode: 'external:x', offSystem: true, lines: [{ id: 'line-2', revision: 4 }] })
    expect(offSystem.json().status).toBe('recorded')
    expect(mailer.sent).toHaveLength(1)
    expect(database.getState().stdLines![1].rfqSentTo).toBeUndefined()
    expect(database.getState().stdLines![1].rfqVendorCodes).toEqual([])
    const register = (await app.inject({ url: '/api/std/register', headers: purchase })).json()
    expect(register.rfqs.filter((doc: { status: string }) => doc.status === 'Withdrawn').map((doc: { vendorCode: string; offSystem?: boolean }) => [doc.vendorCode, !!doc.offSystem])).toEqual(expect.arrayContaining([['VEN-001', false], ['external:x', true]]))
    // Once a PO is placed the RFQs are closed and can no longer be withdrawn.
    database.setState({ ...database.getState(), stdLines: database.getState().stdLines!.map((line) => line.id === 'line-1' ? { ...line, chosenVendorCode: 'VEN-002', poSentAt: sentAt, poNumber: 'PO-26-00008' } : line) })
    expect((await cancel(purchase, { kind: 'RFQ', vendorCode: 'VEN-002', lines: [{ id: 'line-1', revision: 4 }] })).json().error).toBe('The purchase order is placed; its RFQs are closed.')
  })

  it('changes nothing when the notice fails, and applies it once the mailbox shows it went out', async () => {
    const { app, database, purchase, cancel, mailer } = await setup((buyer) => [onPo('line-1', buyer)])
    mailer.failFor.add('quotes@apexprecision.example')
    const uncertain = await cancel(purchase, { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision: 3 }] })
    expect(uncertain.json()).toMatchObject({ status: 'uncertain' })
    expect(database.getState().stdLines![0].poSentAt).toBe(sentAt)
    const held = (await app.inject({ url: '/api/std/register', headers: purchase })).json().pos[0]
    expect(held.lines[0].open).toBe(false)
    expect(held.pendingEmail).toMatchObject({ kind: 'PO', status: 'uncertain' })
    const id = uncertain.json().dispatchId
    const reconciled = await app.inject({ method: 'POST', url: `/api/std/dispatches/${id}/reconcile`, headers: purchase, payload: { mailboxChecked: true, delivery: 'sent' } })
    expect(reconciled.statusCode, reconciled.body).toBe(200)
    expect(database.getState().stdLines![0].poSentAt).toBeUndefined()
    expect(database.getState().stdLines![0]).toMatchObject({ cancellations: [expect.objectContaining({ reason: 'Not needed any more', dispatchId: id })] })
  })
})
