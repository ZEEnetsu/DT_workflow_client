import { describe, expect, it } from 'vitest'
import { noticeRetryDue, NOTICE_MAX_ATTEMPTS } from '../../src/modules/workflow/application/cancel-mail.js'
import { activeOrder, applyCancellation, cancelKindOf, vendorOrdersView, withEmailStatus } from '../../src/modules/workflow/application/cancellation.js'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { vendorHistoryOf } from '../../src/modules/workflow/application/quality.js'
import { defaultVendor, emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const at = '2026-10-20T05:00:00.000Z'
const actor = { id: 'd1', name: 'Director' }
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const rfq = (codes: string[], extra: Partial<VendorFlow> = {}): VendorFlow => ({
  ...defaultVendor(), selectedVendorCodes: codes, rfqSentAt: '2026-10-02T05:00:00.000Z',
  rfqSentTo: Object.fromEntries(codes.map((code, index) => [code, `2026-10-0${index + 2}T05:00:00.000Z`])), quotes: codes.map((code) => ({ vendorCode: code, price: '100', expectedDate: '2026-10-25' })), ...extra,
})
const ordered = (extra: Partial<VendorFlow> = {}): VendorFlow => rfq(['V1', 'V2'], { winningVendorCode: 'V1', winnerChosenAt: at, orderSentAt: '2026-10-10T05:00:00.000Z', orderDate: '2026-10-10', poNumber: 'PO-26-00007', deliveryStatus: 'Ordered', orderQty: 4, ...extra })
const part = (id: string, vendor: VendorFlow, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${id.slice(-1)}`, partName: `Plate ${id}`, assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, revision: 3, ppc: { route: 'Vendor', vendor }, ...extra,
})
const input = (kind: 'PO' | 'Winner' | 'RFQ', vendorCode = 'V1', extra = {}) => ({ kind, vendorCode, reason: 'Vendor cannot hold the date', note: 'Sorry for the change', id: 'c1', ...extra })
const flowOf = (value: PartRecord) => value.ppc.vendor as VendorFlow

describe('cancelling vendor work', () => {
  it('(a) archives a sent purchase order with its quantity and starts completely fresh', () => {
    const before = part('p1', ordered({ cancelRequest: { at, by: 'PPC', byId: 'u2', reason: 'Late' } }))
    const { part: after, archived } = applyCancellation(before, input('PO', 'V1', { dispatchId: 'm1' }), actor, at)
    expect(after.revision).toBe(4)
    expect(flowOf(after)).toEqual(defaultVendor())
    expect(archived).toMatchObject({ archivedAt: at, archivedBy: 'Director', reason: 'Cancelled', flow: { poNumber: 'PO-26-00007', orderQty: 4, winningVendorCode: 'V1' } })
    expect(archived.cancellation).toEqual({ id: 'c1', kind: 'PO', vendorCode: 'V1', reason: 'Vendor cannot hold the date', note: 'Sorry for the change', by: 'Director', byId: 'd1', email: { dispatchId: 'm1', status: 'pending' } })
    expect(archived.flow.cancelRequest).toBeUndefined()
    expect(vendorHistoryOf(after)).toEqual([archived])
    // The archive keeps the quantity the vendor was asked for even without a stored order quantity.
    expect(applyCancellation(part('p1', ordered({ orderQty: undefined }), { units: 3 }), input('PO'), actor, at).archived.flow.orderQty).toBe(6)
  })

  it('keeps the pieces a cancelled replacement order was for', () => {
    const reorder = { lotIds: ['lot-1'], startedAt: at, startedBy: 'PPC' }
    const { part: after } = applyCancellation(part('p1', ordered({ orderQty: 2, reorder })), input('PO'), actor, at)
    expect(flowOf(after)).toEqual({ ...defaultVendor(), orderQty: 2, reorder })
    expect(flowOf(applyCancellation(part('p1', rfq(['V1'], { winningVendorCode: 'V1', reorder })), input('Winner'), actor, at).part)).toEqual({ ...defaultVendor(), reorder })
  })

  it('(b) archives a chosen vendor whose order has not gone out, with no email and no note', () => {
    const before = part('p1', rfq(['V1', 'V2'], { winningVendorCode: 'V1', winnerChosenAt: at }))
    const { part: after, archived } = applyCancellation(before, input('Winner'), actor, at)
    expect(flowOf(after)).toEqual(defaultVendor())
    expect(archived.flow).toMatchObject({ winningVendorCode: 'V1', selectedVendorCodes: ['V1', 'V2'] })
    expect(archived.cancellation).toEqual({ id: 'c1', kind: 'Winner', vendorCode: 'V1', reason: 'Vendor cannot hold the date', by: 'Director', byId: 'd1' })
    expect(after.revision).toBe(4)
  })

  it('(c) withdraws one vendor RFQ: only its slice is archived and the other vendors carry on', () => {
    const before = part('p1', rfq(['V1', 'V2', 'V3'], { rfqSentAt: '2026-10-02T05:00:00.000Z' }))
    const { part: after, archived } = applyCancellation(before, input('RFQ', 'V1'), actor, at)
    expect(flowOf(after)).toMatchObject({ selectedVendorCodes: ['V2', 'V3'], rfqSentTo: { V2: '2026-10-03T05:00:00.000Z', V3: '2026-10-04T05:00:00.000Z' }, rfqSentAt: '2026-10-03T05:00:00.000Z' })
    expect(flowOf(after).quotes.map((quote) => quote.vendorCode)).toEqual(['V2', 'V3'])
    expect(archived.flow).toMatchObject({ selectedVendorCodes: ['V1'], rfqSentTo: { V1: '2026-10-02T05:00:00.000Z' }, rfqSentAt: '2026-10-02T05:00:00.000Z', quotes: [{ vendorCode: 'V1' }] })
    expect(archived.cancellation).toMatchObject({ kind: 'RFQ', vendorCode: 'V1', note: 'Sorry for the change' })
    expect(after.revision).toBe(4)
    // A losing vendor's RFQ can be withdrawn while another vendor is chosen.
    const chosen = applyCancellation(part('p1', rfq(['V1', 'V2'], { winningVendorCode: 'V2' })), input('RFQ', 'V1'), actor, at).part
    expect(flowOf(chosen)).toMatchObject({ winningVendorCode: 'V2', selectedVendorCodes: ['V2'] })
  })

  it('withdrawing the only RFQ leaves the part as never asked', () => {
    const { part: after } = applyCancellation(part('p1', rfq(['V1'])), input('RFQ', 'V1'), actor, at)
    expect(flowOf(after)).toEqual({ ...defaultVendor(), selectedVendorCodes: [], quotes: [] })
    expect('rfqSentAt' in flowOf(after)).toBe(false)
    expect('rfqSentTo' in flowOf(after)).toBe(false)
  })

  it('refuses received orders and the wrong kind or vendor; a blank reason is kept as none', () => {
    expect(() => applyCancellation(part('p1', ordered({ deliveryStatus: 'Received', receivedDate: '2026-10-15' })), input('PO'), actor, at)).toThrow(/was received/)
    expect(() => applyCancellation(part('p1', ordered()), input('Winner'), actor, at)).toThrow(/no longer open/)
    expect(() => applyCancellation(part('p1', ordered()), input('RFQ', 'V2'), actor, at)).toThrow(/no longer open/)
    expect(() => applyCancellation(part('p1', rfq(['V1'], { winningVendorCode: 'V1' })), input('RFQ', 'V1'), actor, at)).toThrow(/no longer open/)
    expect(applyCancellation(part('p1', rfq(['V1'])), input('RFQ', 'V1', { reason: '  ' }), actor, at).archived.cancellation?.reason).toBe('')
    expect(() => applyCancellation(part('p1', ordered(), { ppc: { route: 'In-house' } }), input('PO'), actor, at)).toThrow(/no vendor order/)
    expect([cancelKindOf(ordered(), 'V1'), cancelKindOf(ordered(), 'V2'), cancelKindOf(rfq(['V1']), 'V1'), cancelKindOf(rfq(['V1']), 'V9')]).toEqual(['PO', undefined, 'RFQ', undefined])
  })

  it('cancels only on an Active order', () => {
    const state = (status: 'Draft' | 'Active' | 'Completed') => ({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status }] }) as WorkflowState
    expect(activeOrder(state('Active'), '5069').code).toBe('5069')
    expect(() => activeOrder(state('Completed'), '5069')).toThrow(/completed order/)
    expect(() => activeOrder(state('Draft'), '5069')).toThrow(/draft order/)
    expect(() => activeOrder(state('Active'), '5070')).toThrow(/not found/)
  })

  it('records the email outcome on every archived entry of one notice, leaving the sheet revision alone', () => {
    const { part: after } = applyCancellation(part('p1', ordered()), input('PO', 'V1', { dispatchId: 'm1' }), actor, at)
    const sent = withEmailStatus(after, 'm1', 'sent')
    expect(vendorHistoryOf(sent)[0].cancellation?.email).toEqual({ dispatchId: 'm1', status: 'sent' })
    expect(sent.revision).toBe(after.revision)
    expect(withEmailStatus(after, 'other', 'sent')).toBe(after)
  })
})

describe('Vendor orders view', () => {
  const now = new Date('2026-10-27T05:00:00.000Z')
  const world = (parts: PartRecord[], status: 'Active' | 'Completed' = 'Active'): WorkflowState => normalizeState({
    ...emptyState(), vendors: [{ code: 'V1', name: 'Apex' }, { code: 'V2', name: 'Bharat' }, { code: 'V3', name: 'Crest' }],
    machines: [{ code: '5069', name: 'Press', status, serials: [1], publishedAt: at }], parts,
  })

  it('groups by purchase order, then chosen vendors, then open RFQs, with stages, due days and actions', () => {
    const request = { at, by: 'PPC', byId: 'u2', reason: 'Vendor is late' }
    const parts = [
      part('p1', ordered({ cancelRequest: request })),
      part('p2', ordered({ quotes: [{ vendorCode: 'V1', price: '1', expectedDate: '2026-10-30' }] })),
      part('p3', ordered({ deliveryStatus: 'Received', receivedDate: '2026-10-21' })),
      part('p4', rfq(['V2', 'V3'], { winningVendorCode: 'V2' })),
      part('p5', rfq(['V3'])),
    ]
    const view = vendorOrdersView(world(parts), '5069', now)
    expect(view.orders).toHaveLength(1)
    expect(view.orders[0]).toMatchObject({ kind: 'PO', vendorCode: 'V1', vendorName: 'Apex', poNumber: 'PO-26-00007', orderDate: '2026-10-10' })
    expect(view.orders[0].lines.map((line) => [line.partId, line.stage, line.due, line.action])).toEqual([['p1', 'Delayed', '2026-10-25', 'PO'], ['p2', 'Ordered', '2026-10-30', 'PO'], ['p3', 'Received', '2026-10-25', undefined]])
    expect(view.orders[0].lines[0].cancelRequest).toEqual(request)
    expect(view.chosen).toMatchObject([{ kind: 'Winner', vendorName: 'Bharat', lines: [{ partId: 'p4', stage: 'Winner chosen', action: 'Winner' }] }])
    expect(view.rfqs.map((group) => [group.vendorName, group.lines.map((line) => line.partId)])).toEqual([['Crest', ['p4', 'p5']]])
    expect(view.cancelled).toEqual([])
    // A completed order lists the same work with nothing to cancel.
    const closed = vendorOrdersView(world(parts, 'Completed'), '5069', now)
    expect([...closed.orders, ...closed.chosen, ...closed.rfqs].flatMap((group) => group.lines).every((line) => !line.action)).toBe(true)
  })

  it('lists cancelled work once per cancellation, newest first', () => {
    let first = applyCancellation(part('p1', ordered()), input('PO', 'V1', { dispatchId: 'm1' }), actor, at).part
    const second = applyCancellation(part('p2', ordered()), input('PO', 'V1', { dispatchId: 'm1' }), actor, at).part
    first = applyCancellation({ ...first, ppc: { ...first.ppc, vendor: rfq(['V2']) } }, input('RFQ', 'V2', { id: 'c2' }), actor, '2026-10-21T05:00:00.000Z').part
    const view = vendorOrdersView(world([first, second]), '5069', now)
    expect(view.cancelled.map((entry) => [entry.id, entry.kind, entry.vendorName, entry.poNumber, entry.lines.map((line) => [line.partId, line.quantity])])).toEqual([
      ['c2', 'RFQ', 'Bharat', undefined, [['p1', 2]]],
      ['c1', 'PO', 'Apex', 'PO-26-00007', [['p1', 4], ['p2', 4]]],
    ])
    expect(view.cancelled[1]).toMatchObject({ reason: 'Vendor cannot hold the date', note: 'Sorry for the change', by: 'Director', email: { dispatchId: 'm1', status: 'pending' } })
  })
})

describe('automatic retry of cancellation emails', () => {
  it('retries failed and long-stale prepared notices until the attempt limit', () => {
    const now = new Date('2026-10-22T05:30:00.000Z')
    const row = (status: string, preparedAt: string, attempts?: number) => ({ status, data: { preparedAt } as never, outcome: attempts === undefined ? null : { attempts } })
    expect(noticeRetryDue(row('failed', '2026-10-22T05:29:00.000Z', 1), now)).toBe(true)
    expect(noticeRetryDue(row('failed', '2026-10-22T05:29:00.000Z', NOTICE_MAX_ATTEMPTS), now)).toBe(false)
    // A just-prepared notice is still being sent by its request; after ten minutes it never was.
    expect(noticeRetryDue(row('prepared', '2026-10-22T05:25:00.000Z'), now)).toBe(false)
    expect(noticeRetryDue(row('prepared', '2026-10-22T05:20:00.000Z'), now)).toBe(true)
    for (const status of ['sending', 'uncertain', 'sent']) expect(noticeRetryDue(row(status, '2026-10-01T00:00:00.000Z', 1), now)).toBe(false)
  })
})
