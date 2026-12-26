import { afterEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { todayIst } from '../../src/shared/domain/input-rules.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { dispatchDueDay, poDates } from '../../src/modules/workflow/application/std-lead.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

/**
 * STD lead time: the vendor quotes its dispatch in days after our PO, we add our own transit days (from the vendor
 * profile, or typed for one quote), and Purchase may note the pieces the vendor dispatched while following up.
 */
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })
const plus = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// VEN-001 is a Pune vendor: 4 days on the road to our plant.
const initial = (): WorkflowState => ({
  ...emptyState(),
  vendors: emptyState().vendors.map((vendor) => ({ ...vendor, categories: ['Hardware'], ...(vendor.code === 'VEN-001' ? { transitDays: 4 } : {}) })),
  machines: [{ code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] }], stdImportedOrders: [],
  stdCatalog: [{ id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' }],
  stdLines: [{ id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 1 }],
})

async function routed() {
  const database = workflowPool(initial())
  const result = await testApp({ pool: database.pool })
  apps.push(result.app)
  await result.accounts!.identity.createUser({ loginId: 'buyer1', displayName: 'Buyer One', roles: ['purchase'] }, {}, { cli: true })
  await result.accounts!.identity.createUser({ loginId: 'buyer2', displayName: 'Buyer Two', roles: ['purchase'] }, {}, { cli: true })
  const buyer1 = (await result.accounts!.identity.listUsers()).find((user) => user.loginId === 'buyer1')!
  const electrical = await signIn(result.app, 'electrical')
  const purchase = await signIn(result.app, 'buyer1')
  const other = await signIn(result.app, 'buyer2')
  const action = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, headers: Record<string, string>, payload: unknown) => result.app.inject({ method, url: `/api/std/${path}`, headers, payload })
  await action('POST', 'lines/line-1/approve', electrical, { revision: 1 })
  await action('POST', 'lines/line-1/assign', electrical, { revision: 2, purchaseUserId: buyer1.id })
  const line = () => database.getState().stdLines!.find((item) => item.id === 'line-1')!
  const direct = (revision: number, quote: Record<string, unknown>) => action('PUT', 'lines/line-1/sourcing', purchase, { revision, sourcing: 'Direct', rfqVendorCodes: [], chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '50', ...quote }] })
  return { ...result, database, purchase, other, action, line, direct }
}

describe('STD lead time dates', () => {
  it('fixes the dispatch day from the PO day and the arrival from the transit; a revised arrival moves the dispatch day', () => {
    expect(poDates({ vendorCode: 'V', price: '1', expectedAt: '', dispatchDays: 4, transitDays: 4 }, '2026-12-28')).toEqual({ dispatchDueAt: '2027-01-01', transitDays: 4, expectedAt: '2027-01-05' })
    // An older quote with a delivery day keeps it as it is.
    expect(poDates({ vendorCode: 'V', price: '1', expectedAt: '2026-11-20T08:30:00.000Z' }, '2026-11-10')).toEqual({ dispatchDueAt: undefined, transitDays: undefined, expectedAt: '2026-11-20T08:30:00.000Z' })
    expect(dispatchDueDay({ dispatchDueAt: '2027-01-01', transitDays: 4, revisedExpectedAt: '2027-01-09' })).toBe('2027-01-05')
    expect(dispatchDueDay({ dispatchDueAt: '2027-01-01', transitDays: 4 })).toBe('2027-01-01')
    expect(dispatchDueDay({ revisedExpectedAt: '2027-01-09' })).toBeUndefined()
  })
})

describe('STD lead time over HTTP', () => {
  it('takes the transit days from the vendor profile, keeps one typed for a quote, and fixes both dates when the PO goes out', async () => {
    const { app, action, purchase, line, direct } = await routed()
    const today = todayIst()
    expect((await app.inject({ url: '/api/std/orders/5069', headers: purchase })).json().vendors).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'VEN-001', transitDays: 4 })]))
    // The vendor quotes 4 days; the profile adds 4 days on the road.
    expect((await direct(3, { dispatchDays: 4 })).statusCode).toBe(200)
    expect(line().quotes).toEqual([{ vendorCode: 'VEN-001', price: '50', expectedAt: '', dispatchDays: 4, transitDays: 4 }])
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })).json().lines[0]).toMatchObject({ readyForPo: true })
    // By courier this time: 1 transit day, typed for this quote only. More than 90 is refused.
    expect((await direct(4, { dispatchDays: 4, transitDays: 91 })).statusCode).toBe(400)
    expect((await direct(4, { dispatchDays: 4, transitDays: 1 })).statusCode).toBe(200)
    expect(line().quotes![0]).toMatchObject({ dispatchDays: 4, transitDays: 1 })
    expect((await action('POST', 'lines/line-1/order/send', purchase, { revision: 5 })).json().status).toBe('sent')
    expect(line()).toMatchObject({ dispatchDueAt: plus(today, 4), transitDays: 1, expectedAt: plus(today, 5) })
    expect((await app.inject({ url: '/api/std/orders/5069/major-overview', headers: purchase })).json().lines[0]).toMatchObject({ dispatchDueAt: plus(today, 4), transitDays: 1, shipments: [] })
  })

  it('marks dispatched quantities between the PO and the arrival, apart from the receipts', async () => {
    const { database, action, purchase, other, line, direct } = await routed()
    const today = todayIst()
    await direct(3, { dispatchDays: 0 })
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 4, quantity: 2, dispatchedAt: today })).json().error).toBe('A live purchase order is required before marking a dispatch.')
    await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    expect((await action('POST', 'lines/line-1/shipments', other, { revision: 5, quantity: 2, dispatchedAt: today })).statusCode).toBe(403)
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 5, quantity: 2, dispatchedAt: plus(today, 1) })).statusCode).toBe(400)
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 5, quantity: 2, dispatchedAt: plus(today, -1) })).json().error).toBe('The dispatch day cannot be before the PO was placed.')
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 5, quantity: 2, dispatchedAt: today, reference: ' LR 4471 ' })).statusCode).toBe(200)
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 6, quantity: 4, dispatchedAt: today })).json().error).toBe('Only 3 more can be marked dispatched.')
    expect((await action('POST', 'lines/line-1/shipments', purchase, { revision: 6, quantity: 3, dispatchedAt: today })).statusCode).toBe(200)
    expect(line().shipments).toEqual([expect.objectContaining({ quantity: 2, dispatchedAt: today, reference: 'LR 4471', actor: 'Buyer One' }), expect.objectContaining({ quantity: 3 })])
    // A dispatch noted by mistake is removed with a reason; receiving never needs a dispatch.
    const mistaken = line().shipments![1].id
    expect((await action('DELETE', `lines/line-1/shipments/${mistaken}`, purchase, { revision: 7 })).statusCode).toBe(400)
    expect((await action('DELETE', `lines/line-1/shipments/${mistaken}`, purchase, { revision: 7, reason: 'Vendor dispatched only 2' })).statusCode).toBe(200)
    expect(line().shipments).toHaveLength(1)
    expect((await action('POST', 'lines/line-1/receipts', purchase, { revision: 8, quantity: 5, receivedAt: today })).statusCode).toBe(200)
    expect(database.getState().audit.map((item) => item.reason)).toEqual(expect.arrayContaining(['Marked dispatched by vendor', 'Vendor dispatched only 2']))
  })

  it('will not cancel a PO with pieces marked dispatched, and clears its dates once cancelled', async () => {
    const { action, purchase, line, direct } = await routed()
    await direct(3, { dispatchDays: 2 })
    await action('POST', 'lines/line-1/order/send', purchase, { revision: 4 })
    await action('POST', 'lines/line-1/shipments', purchase, { revision: 5, quantity: 1, dispatchedAt: todayIst() })
    const cancel = (revision: number) => action('POST', 'orders/5069/cancel', purchase, { kind: 'PO', vendorCode: 'VEN-001', lines: [{ id: 'line-1', revision }], reason: 'Not needed', requestId: randomUUID() })
    expect((await cancel(6)).json().error).toMatch(/^The vendor has dispatched parts on this purchase order/)
    await action('DELETE', `lines/line-1/shipments/${line().shipments![0].id}`, purchase, { revision: 6, reason: 'Noted on the wrong part' })
    expect((await cancel(7)).json().status).toBe('sent')
    const cancelled = line()
    for (const field of ['poSentAt', 'dispatchDueAt', 'transitDays', 'expectedAt', 'shipments'] as const) expect(cancelled[field]).toBeUndefined()
  })

  it('records an off-system PO from the placed day and the quoted days', async () => {
    const { action, purchase, line } = await routed()
    const today = todayIst(), yesterday = plus(today, -1)
    const saved = await action('POST', 'orders/5069/off-system/pos/save', purchase, { rows: [{ id: 'line-1', revision: 3, vendorCode: 'VEN-001', vendorName: 'Apex Precision Works', placedDate: yesterday, dispatchDays: 3, price: '40', reference: 'PH-1' }] })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(line()).toMatchObject({ poSource: 'manual', poSentAt: yesterday, dispatchDueAt: plus(yesterday, 3), transitDays: 4, expectedAt: plus(yesterday, 7) })
  })

  it('saves transit days on an external vendor and on a directory vendor', async () => {
    const { app, action, purchase } = await routed()
    const external = await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Ludhiana counter', email: '', phone: '', note: '', transitDays: 2 })
    expect(external.json().vendor).toMatchObject({ transitDays: 2 })
    expect((await action('POST', 'orders/5069/external-vendors', purchase, { name: 'Far shop', email: '', phone: '', note: '', transitDays: 120 })).statusCode).toBe(400)
    // A correction without transit days clears them.
    const vendor = external.json().vendor
    const cleared = await action('PATCH', `orders/5069/external-vendors/${encodeURIComponent(vendor.code)}`, purchase, { name: vendor.name, email: '', phone: '', note: '', revision: vendor.revision })
    expect(cleared.statusCode, cleared.body).toBe(200)
    expect(cleared.json().vendor?.transitDays).toBeUndefined()
    const director = await signIn(app, 'director')
    const listed = (await app.inject({ url: '/api/vendors', headers: director })).json().vendors.find((vendor: { code: string }) => vendor.code === 'VEN-002')
    const fields = { name: listed.name, email: listed.email, phone: '9876543210', gstNumber: '', city: 'Pune', address: '', categories: ['Hardware'], contactPerson: '', alternatePhone: '', preferenceRank: null, machines: {}, qualityRating: null, deliveryRating: null, areaOfWork: '', remarks: '' }
    const edited = await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-002', headers: director, payload: { ...fields, transitDays: 4, revision: listed.revision } })
    expect(edited.statusCode, edited.body).toBe(200)
    expect(edited.json()).toMatchObject({ transitDays: 4 })
    expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-002', headers: director, payload: { ...fields, transitDays: -1, revision: edited.json().revision } })).statusCode).toBe(400)
  })
})
