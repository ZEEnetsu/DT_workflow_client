import { afterEach, describe, expect, it } from 'vitest'
import { openReminders } from '../../src/modules/notifications/domain/reminders.js'
import { emptyState, type StdOrderLine, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { followStdNeed, splitAtPo, stdGroupOf, withPlacedLines, withPoQty } from '../../src/modules/workflow/application/std-split.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

/**
 * Partial ordering for STD parts: Purchase Major places a PO for part of a line; the rest moves to a new line of the
 * same part that keeps the RFQ, so it can be ordered later or from another vendor. Each line has its own PO.
 */
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

const line = (extra: Partial<StdOrderLine> = {}): StdOrderLine => ({ id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 4, approvedAt: '2026-12-01T05:00:00.000Z', approvedBy: 'Electrical Head', assigneeId: 'buyer', assigneeName: 'Buyer One', purchaseRoute: 'major', ...extra })
const rfq = { sourcing: 'RFQ' as const, rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-12-02T05:00:00.000Z', 'VEN-002': '2026-12-02T05:00:00.000Z' }, quotes: [{ vendorCode: 'VEN-001', price: '50', expectedAt: '', dispatchDays: 3 }, { vendorCode: 'VEN-002', price: '55', expectedAt: '', dispatchDays: 2 }] }
const placed = { chosenVendorCode: 'VEN-001', poNumber: 'PO-26-00040', poSentAt: '2026-12-10T05:00:00.000Z' }

describe('STD partial ordering rules', () => {
  it('splits a PO for part of the line: the rest keeps the RFQ, the approval and the buyer, without a vendor', () => {
    const { sent, rest } = splitAtPo(line({ ...rfq, ...placed, poQty: 3 }))
    expect(sent).toMatchObject({ id: 'line-1', orderQty: 3, poNumber: 'PO-26-00040' })
    expect(sent).not.toHaveProperty('poQty')
    expect(rest).toMatchObject({ catalogId: 'catalog-1', orderCode: '5069', orderQty: 2, revision: 1, splitOf: 'line-1', approvedAt: '2026-12-01T05:00:00.000Z', assigneeId: 'buyer', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: rfq.rfqSentTo, quotes: rfq.quotes })
    expect(rest).not.toHaveProperty('chosenVendorCode')
    expect(rest).not.toHaveProperty('poSentAt')
    // More than the line needs is spare, on the same line.
    expect(splitAtPo(line({ ...placed, poQty: 7 }))).toEqual({ sent: expect.objectContaining({ orderQty: 7 }) })
    // All of it: nothing to split.
    expect(splitAtPo(line(placed)).rest).toBeUndefined()
  })

  it('takes a whole number for the next PO, blank for all of it, and refuses a change once the PO went out', () => {
    expect(withPoQty(line(), 3).poQty).toBe(3)
    expect(withPoQty(line({ poQty: 3 }), null)).not.toHaveProperty('poQty')
    expect(withPoQty(line({ poQty: 3 }), 5)).not.toHaveProperty('poQty')
    expect(withPoQty(line({ poQty: 3 }), undefined).poQty).toBe(3)
    expect(() => withPoQty(line(), 0)).toThrow(/whole number/)
    expect(() => withPoQty(line({ ...placed }), 2)).toThrow(/final/)
  })

  it('places the rest right after its line, and keeps the group covering the order as machines change', () => {
    const others = line({ id: 'line-9', catalogId: 'catalog-9' })
    const lines = withPlacedLines([line({ ...rfq }), others], new Map([['line-1', line({ ...rfq, ...placed, poQty: 3 })]]))
    expect(lines.map((item) => [item.catalogId, item.orderQty, !!item.poSentAt])).toEqual([['catalog-1', 3, true], ['catalog-1', 2, false], ['catalog-9', 5, false]])
    expect(stdGroupOf(lines, lines[0])).toHaveLength(2)
    // Three machines need 3 × 3 − 1 = 8: the sent 3 stay, the rest takes 5 and is approved again.
    const three = followStdNeed(lines, '5069', 3)
    expect(three.filter((item) => item.catalogId === 'catalog-1').map((item) => item.orderQty)).toEqual([3, 5])
    expect(three[1]).toMatchObject({ splitOf: 'line-1', approvedAt: undefined, rfqSentTo: rfq.rfqSentTo })
    // A sent line alone gets a new line for the pieces it no longer covers.
    const sentOnly = followStdNeed([line({ ...placed })], '5069', 3)
    expect(sentOnly.map((item) => [item.orderQty, !!item.poSentAt, item.splitOf])).toEqual([[5, true, undefined], [3, false, 'line-1']])
    expect(sentOnly[1]).toMatchObject({ assigneeId: 'buyer' })
    expect(sentOnly[1]).not.toHaveProperty('approvedAt')
    // A part on one unsent line follows as before.
    expect(followStdNeed([others], '5069', 3)[0]).toMatchObject({ orderQty: 8, approvedAt: undefined })
  })

  it('reminds Purchase Major after two working days that the rest of a part still has no vendor', () => {
    const state: WorkflowState = {
      ...emptyState(),
      machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }],
      stdCatalog: [{ id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' }],
      stdLines: withPlacedLines([line(rfq)], new Map([['line-1', line({ ...rfq, ...placed, poSentAt: '2026-12-21T05:00:00.000Z', poQty: 3 })]])),
    }
    const still = (now: string) => openReminders(state, [], new Date(now)).filter((notice) => notice.type === 'still-to-order')
    expect(still('2026-12-22T05:00:00Z')).toEqual([])
    expect(still('2026-12-23T05:00:00Z')).toEqual([expect.objectContaining({ role: 'purchase', link: '/purchase/quotations', title: 'STD qty still to order', body: expect.stringContaining('5069-001-001 (2 of 5)') })])
  })
})

// VEN-001 and VEN-002 sell hardware.
const initial = (): WorkflowState => ({
  ...emptyState(),
  vendors: emptyState().vendors.map((vendor) => ({ ...vendor, categories: ['Hardware'] })),
  machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdImportedOrders: [],
  stdCatalog: [{ id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' }],
  stdLines: [{ id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 1 }],
})

async function routed() {
  const database = workflowPool(initial())
  const result = await testApp({ pool: database.pool })
  apps.push(result.app)
  await result.accounts!.identity.createUser({ loginId: 'buyer1', displayName: 'Buyer One', roles: ['purchase'] }, {}, { cli: true })
  const buyer = (await result.accounts!.identity.listUsers()).find((user) => user.loginId === 'buyer1')!
  const electrical = await signIn(result.app, 'electrical')
  const purchase = await signIn(result.app, 'buyer1')
  const action = (method: 'POST' | 'PUT' | 'PATCH', path: string, headers: Record<string, string>, payload: unknown) => result.app.inject({ method, url: `/api/std/${path}`, headers, payload })
  await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
  await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer.id })
  const lines = () => database.getState().stdLines!
  return { ...result, database, electrical, purchase, action, lines }
}

describe('STD partial ordering over HTTP', () => {
  it('orders 3 of 5 directly, leaves 2 on a new line for another vendor, and receives each PO on its own', async () => {
    const { action, purchase, electrical, lines } = await routed()
    const today = new Date().toISOString().slice(0, 10)
    // The direct order asks for 3 of the 5 pieces.
    const saved = await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [{ id: 'line-1', revision: 3, price: '50', dispatchDays: 2, quantity: 3 }] })
    expect(saved.statusCode).toBe(200)
    expect(lines()[0].poQty).toBe(3)
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(lines().map((item) => [item.id === 'line-1', item.orderQty, item.poNumber ?? null, item.splitOf ?? null])).toEqual([[true, 3, expect.any(String), null], [false, 2, null, 'line-1']])
    const rest = lines()[1]
    // The stock of a part ordered in portions is fixed now.
    expect((await action('PATCH', `lines/${rest.id}/stock`, electrical, { revision: rest.revision, inStock: 0, reason: 'Recount' })).json().error).toMatch(/Part of the quantity is on order/)
    // The rest goes to another vendor, for all of it.
    expect((await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-002', rows: [{ id: rest.id, revision: rest.revision, price: '55', dispatchDays: 1 }] })).statusCode).toBe(200)
    const restSaved = lines().find((item) => item.id === rest.id)!
    expect((await action('POST', `lines/${rest.id}/order/send`, purchase, { revision: restSaved.revision })).json().status).toBe('sent')
    expect(lines()).toHaveLength(2)
    expect(lines().map((item) => [item.chosenVendorCode, item.orderQty])).toEqual([['VEN-001', 3], ['VEN-002', 2]])
    expect(new Set(lines().map((item) => item.poNumber)).size).toBe(2)
    // Each PO receives its own pieces.
    const first = lines()[0]
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: first.revision, quantity: 4, receivedAt: today })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: first.revision, quantity: 3, receivedAt: today })).statusCode).toBe(200)
  })

  it('orders spare with a PO for more than the line needs', async () => {
    const { action, purchase, lines } = await routed()
    await action('POST', 'orders/5069/direct-orders', purchase, { vendorCode: 'VEN-001', rows: [{ id: 'line-1', revision: 3, price: '50', dispatchDays: 2, quantity: 7 }] })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })).json().status).toBe('sent')
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({ orderQty: 7 })
  })
})
