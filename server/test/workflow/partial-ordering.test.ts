import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyCancellation } from '../../src/modules/workflow/application/cancellation.js'
import { followRequired, orderSent, pieceLedger, portionsOf, toOrderQty, vendorFlowOf } from '../../src/modules/workflow/application/quality.js'
import { openReminders } from '../../src/modules/notifications/domain/reminders.js'
import { vendorRegister } from '../../src/modules/workflow/application/vendor-register.js'
import { defaultVendor, demoMachines, emptyState, validatePlanning, type PartRecord, type VendorFlow } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ getPrivate: async () => Buffer.from('%PDF-1.4 test drawing') }))
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

const ACTOR = { id: 'u-dir', name: 'Dee Director' }
const rfqFlow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  ...defaultVendor(), selectedVendorCodes: ['VEN-001', 'VEN-002'], rfqSentAt: '2026-10-01T00:00:00Z',
  rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z', 'VEN-002': '2026-10-01T00:00:00Z' },
  quotes: [{ vendorCode: 'VEN-001', price: '500', expectedDate: '2026-12-30' }, { vendorCode: 'VEN-002', price: '520', expectedDate: '2026-12-31' }],
  winningVendorCode: 'VEN-001', ...extra,
})
const part = (vendor: VendorFlow, extra: Partial<PartRecord> = {}): PartRecord => ({
  id: 'p1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Base', priority: 'Normal', quantity: 100,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Designer', revision: 1,
  drawing: { id: 'pdf-1', name: '5069-001-001.pdf', type: 'PDF', attachedAt: '2026-10-01' }, ppc: { route: 'Vendor', vendor }, ...extra,
})
const sent = (flow: VendorFlow, poNumber: string): VendorFlow => ({ ...flow, poNumber, orderSentAt: '2026-12-20T05:00:00Z', orderDate: '2026-12-20', deliveryStatus: 'Ordered' })

describe('partial ordering of MFG parts', () => {
  it('splits a purchase order for part of the quantity off, and keeps the RFQ and quotes for the rest', () => {
    const before = part(rfqFlow({ poQty: 60 }))
    const ppc = orderSent(before, sent(rfqFlow({ poQty: 60 }), 'PO-26-00001'), 60)
    const after = { ...before, ppc }
    expect(portionsOf(after)).toMatchObject([{ poNumber: 'PO-26-00001', orderQty: 60, winningVendorCode: 'VEN-001', deliveryStatus: 'Ordered', quotes: [{ vendorCode: 'VEN-001' }] }])
    expect(portionsOf(after)[0].poQty).toBeUndefined()
    const rest = vendorFlowOf(after)!
    expect(rest).toMatchObject({ orderQty: 40, deliveryStatus: 'Not ordered', selectedVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z', 'VEN-002': '2026-10-01T00:00:00Z' } })
    expect(rest.quotes).toHaveLength(2)
    expect(rest.winningVendorCode).toBeUndefined()
    expect(toOrderQty(after)).toBe(40)
    expect(pieceLedger(after)).toMatchObject({ required: 100, originalPending: 100, shortfall: 0 })
    // Ordering everything, or more (spare), keeps the live order.
    expect(orderSent(before, sent(rfqFlow(), 'PO-26-00002'), 120).vendor).toMatchObject({ orderQty: 120, poNumber: 'PO-26-00002' })
  })

  it('lets PPC set the quantity of the next purchase order only before it goes out', () => {
    const before = part(rfqFlow())
    const saved = validatePlanning(before, part(rfqFlow({ poQty: 30 })), emptyState().vendors.map((vendor) => ({ ...vendor })))
    expect(vendorFlowOf(saved)?.poQty).toBe(30)
    expect(() => validatePlanning(before, part(rfqFlow({ poQty: 0 })), emptyState().vendors)).toThrow(/whole number from 1/)
    expect(() => validatePlanning(before, part(rfqFlow({ poQty: 2.5 })), emptyState().vendors)).toThrow(/whole number from 1/)
    const out = part(sent(rfqFlow(), 'PO-26-00001'))
    expect(() => validatePlanning(out, part(sent(rfqFlow({ poQty: 10 }), 'PO-26-00001')), emptyState().vendors)).toThrow(/final/)
    // The split-off orders come from the stored part, never from the client.
    const split = { ...before, ppc: orderSent(before, sent(rfqFlow(), 'PO-26-00001'), 60) }
    const proposed = { ...split, ppc: { ...split.ppc, portions: [] } }
    expect(portionsOf(validatePlanning(split, proposed, emptyState().vendors))).toHaveLength(1)
  })

  it('cancels one split-off order and puts its pending pieces back to order', () => {
    const before = part(rfqFlow())
    let current: PartRecord = { ...before, ppc: orderSent(before, sent(rfqFlow(), 'PO-26-00001'), 60) }
    const cancelled = applyCancellation(current, { kind: 'PO', vendorCode: 'VEN-001', poRef: 'PO-26-00001', id: 'c1', reason: 'Late' }, ACTOR, '2026-12-21T05:00:00Z')
    current = cancelled.part
    expect(portionsOf(current)).toHaveLength(0)
    expect(vendorFlowOf(current)).toMatchObject({ orderQty: 100, deliveryStatus: 'Not ordered' })
    expect(current.ppc.vendorHistory).toMatchObject([{ reason: 'Cancelled', flow: { poNumber: 'PO-26-00001', orderQty: 60 } }])
    expect(pieceLedger(current).shortfall).toBe(0)
  })

  it('cancels the live order while a split-off one keeps coming', () => {
    const before = part(rfqFlow())
    const split: PartRecord = { ...before, ppc: orderSent(before, sent(rfqFlow(), 'PO-26-00001'), 60) }
    const second = { ...split, ppc: { ...split.ppc, vendor: sent({ ...vendorFlowOf(split)!, winningVendorCode: 'VEN-002' }, 'PO-26-00002') } }
    const { part: after } = applyCancellation(second, { kind: 'PO', vendorCode: 'VEN-002', id: 'c2' }, ACTOR, '2026-12-21T05:00:00Z')
    expect(portionsOf(after)).toMatchObject([{ poNumber: 'PO-26-00001' }])
    expect(vendorFlowOf(after)).toMatchObject({ orderQty: 40, deliveryStatus: 'Not ordered' })
  })

  it('adds pieces of a raised machine count to what is still to order at once', () => {
    const before = part(rfqFlow())
    const split: PartRecord = { ...before, ppc: orderSent(before, sent(rfqFlow(), 'PO-26-00001'), 60) }
    expect(vendorFlowOf(followRequired({ ...split, units: 2 }, split))).toMatchObject({ orderQty: 140 })
    // A part fully on order gets a new order cycle for the extra pieces; the sent order keeps coming.
    const full = part(sent(rfqFlow({ orderQty: 100 }), 'PO-26-00003'))
    const grown = followRequired({ ...full, units: 2 }, full)
    expect(portionsOf(grown)).toMatchObject([{ poNumber: 'PO-26-00003', orderQty: 100 }])
    expect(vendorFlowOf(grown)).toMatchObject({ orderQty: 100, deliveryStatus: 'Not ordered' })
    // Fewer machines shrink only what is still to order; nothing left brings the latest order back as the live one.
    const fewer = followRequired({ ...split, quantity: 60 }, split)
    expect(portionsOf(fewer)).toHaveLength(0)
    expect(vendorFlowOf(fewer)).toMatchObject({ poNumber: 'PO-26-00001', orderQty: 60, rfqSentTo: { 'VEN-002': '2026-10-01T00:00:00Z' } })
  })

  it('lists every purchase order in the register and reminds PPC of what is still to order', () => {
    const before = part(rfqFlow())
    const split: PartRecord = { ...before, ppc: orderSent(before, sent(rfqFlow(), 'PO-26-00001'), 60) }
    const state = { ...emptyState(), machines: [{ ...demoMachines[0], publishedAt: '2026-10-01T00:00:00Z' }], parts: [split] }
    const register = vendorRegister(state, new Date('2026-12-22T05:00:00Z'))
    expect(register.pos).toMatchObject([{ poNumber: 'PO-26-00001', lines: [{ quantity: 60, stage: 'Ordered', open: true }] }])
    expect(register.rfqs.map((doc) => [doc.vendorCode, doc.lines[0].quantity])).toEqual(expect.arrayContaining([['VEN-001', 40], ['VEN-002', 40]]))
    const early = openReminders(state, [], new Date('2026-12-21T05:00:00Z')).filter((notice) => notice.type === 'still-to-order')
    expect(early).toHaveLength(0)
    const due = openReminders(state, [], new Date('2026-12-23T05:00:00Z')).filter((notice) => notice.type === 'still-to-order')
    expect(due).toMatchObject([{ role: 'ppc', title: 'Qty still to order', link: '/ppc/orders' }])
    expect(due[0].body).toContain('5069-001-001 (40 of 100)')
  })

  it('sends a purchase order for PPC\'s quantity and records arrivals on each order', async () => {
    const state = { ...emptyState(), machines: demoMachines, parts: [part(rfqFlow(), { quantity: 5 })] }
    state.vendors = state.vendors.map((vendor, index) => ({ ...vendor, email: `vendor-${index + 1}@supplier.test` }))
    const database = workflowPool(state)
    const test = await testApp({ pool: database.pool, autoMailTerms: true }); apps.push(test.app)
    const headers = await signIn(test.app, 'ppc')
    const save = async (change: (item: Record<string, any>) => void) => {
      const workspace = (await test.app.inject({ method: 'GET', url: '/api/workspace', headers })).json()
      const item = workspace.parts.find((entry: PartRecord) => entry.id === 'p1')
      change(item)
      return test.app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [item], reason: '' } })
    }
    const sendOrders = () => test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers, payload: { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [] } })
    const saved = await save((item) => { item.ppc.vendor.poQty = 3 })
    expect(saved.statusCode, saved.body).toBe(200)
    const first = await sendOrders()
    expect(first.statusCode, first.body).toBe(200)
    expect(test.mailer.sent[0].text).toContain('3')
    let stored = database.getState().parts[0]
    expect(portionsOf(stored)).toMatchObject([{ orderQty: 3, winningVendorCode: 'VEN-001', deliveryStatus: 'Ordered' }])
    expect(vendorFlowOf(stored)).toMatchObject({ orderQty: 2, deliveryStatus: 'Not ordered' })
    const firstPo = portionsOf(stored)[0].poNumber!
    // The rest goes to the other quoted vendor.
    expect((await save((item) => { item.ppc.vendor.winningVendorCode = 'VEN-002' })).statusCode).toBe(200)
    const second = await sendOrders()
    expect(second.statusCode, second.body).toBe(200)
    stored = database.getState().parts[0]
    expect(vendorFlowOf(stored)).toMatchObject({ orderQty: 2, winningVendorCode: 'VEN-002', deliveryStatus: 'Ordered' })
    // Arrivals go to the order they belong to.
    const arrive = (quantity: number, poRef: string) => test.app.inject({ method: 'POST', url: '/api/parts/p1/arrivals', headers, payload: { revision: database.getState().parts[0].revision, requestId: randomUUID(), quantity, poRef } })
    expect((await arrive(4, firstPo)).statusCode).toBe(400)
    const arrived = await arrive(3, firstPo)
    expect(arrived.statusCode, arrived.body).toBe(200)
    stored = database.getState().parts[0]
    expect(portionsOf(stored)[0].deliveryStatus).toBe('Received')
    expect(vendorFlowOf(stored)?.deliveryStatus).toBe('Ordered')
    expect(stored.quality?.lots).toMatchObject([{ qty: 3, poNumber: firstPo, vendorCode: 'VEN-001' }])
    // A revised day for the split-off order once received is refused; the live order's goes on the sheet.
    const revised = await test.app.inject({ method: 'POST', url: '/api/parts/p1/orders/revised-date', headers, payload: { revision: stored.revision, poRef: firstPo, revisedDate: '2027-01-10' } })
    expect(revised.statusCode).toBe(403)
  })
})
