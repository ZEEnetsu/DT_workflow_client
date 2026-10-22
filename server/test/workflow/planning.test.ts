import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validatePlanning, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { partCorrections } from '../../src/modules/workflow/application/reason-policy.js'

const part = (ppc: PartRecord['ppc']): PartRecord => ({
  id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Base plate',
  assemblyName: 'Frame', priority: 'High', quantity: 2, material: 'EN8', hardening: '',
  surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf-1', name: 'plate.pdf', type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' },
  ppc,
})
// Delivery and revised days may not be in the past when set: the days below are judged from a fixed today.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-15T06:00:00Z')) })
afterEach(() => { vi.useRealTimers() })
const vendors = Array.from({ length: 6 }, (_, index) => ({ code: `V${index + 1}` }))
const vendorFlow = (codes: string[]) => ({ selectedVendorCodes: codes, rfqSubject: 'Request', rfqBody: 'Quote please', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' })

describe('server planning validation', () => {
  it('resets dependent vendor work when the route changes', () => {
    const before = part({ route: 'Vendor', vendor: { ...vendorFlow(['V1']), rfqSentTo: { V1: '2026-10-01T00:00:00Z' } } })
    const result = validatePlanning(before, part({ route: 'In-house', vendor: before.ppc.vendor }), vendors)
    expect(result.ppc).toEqual({ route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } })
  })

  it('caps vendor selection and retains recipients already sent an RFQ', () => {
    const before = part({ route: 'Vendor', vendor: { ...vendorFlow(['V1']), rfqSentTo: { V1: '2026-10-01T00:00:00Z' } } })
    expect(() => validatePlanning(before, part({ route: 'Vendor', vendor: { ...vendorFlow(['V1', 'V2', 'V3', 'V4', 'V5', 'V6']), rfqSentTo: { V1: '2026-10-01T00:00:00Z' } } }), vendors)).toThrow(/five distinct vendors/)
    expect(() => validatePlanning(before, part({ route: 'Vendor', vendor: { ...vendorFlow(['V2']), rfqSentTo: { V1: '2026-10-01T00:00:00Z' } } }), vendors)).toThrow(/cannot be removed/)
  })

  it('stamps when the winner was chosen, keeps it while unchanged, and ignores a client-sent time', () => {
    const quoted = { ...vendorFlow(['V1', 'V2']), rfqSentTo: { V1: '2026-10-01T00:00:00Z', V2: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }, { vendorCode: 'V2', price: '90', expectedDate: '2026-10-22' }] }
    const before = part({ route: 'Vendor', vendor: quoted })
    const chosen = validatePlanning(before, part({ route: 'Vendor', vendor: { ...quoted, winningVendorCode: 'V1', winnerChosenAt: '2000-01-01T00:00:00Z' } }), vendors).ppc.vendor as { winnerChosenAt?: string }
    expect(Date.now() - Date.parse(chosen.winnerChosenAt!)).toBeLessThan(5_000)
    const kept = validatePlanning(part({ route: 'Vendor', vendor: chosen }), part({ route: 'Vendor', vendor: { ...chosen, rfqBody: 'Edited' } }), vendors).ppc.vendor as { winnerChosenAt?: string }
    expect(kept.winnerChosenAt).toBe(chosen.winnerChosenAt)
  })

  it('requires received material before Mechanist assignment', () => {
    const before = part({ route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } })
    const material = { supplier: 'Steel Co', price: '100', orderDate: '', expectedDate: '', status: 'Ordered', assignedMachinist: 'Sam' }
    expect(() => validatePlanning(before, part({ route: 'In-house', material }), vendors)).toThrow(/Receive raw material/)
    expect(validatePlanning(before, part({ route: 'In-house', material: { ...material, status: 'Received' } }), vendors).ppc.material).toMatchObject({ assignedMachinist: 'Sam' })
  })
})

describe('direct orders', () => {
  const direct = (extra: Record<string, unknown> = {}) => ({ ...vendorFlow(['V1']), sourcing: 'Direct', ...extra })
  const priced = [{ vendorCode: 'V1', price: '500', expectedDate: '2026-11-01' }]
  type Flow = { sourcing?: string; winningVendorCode?: string; winnerChosenAt?: string; quotes: unknown[]; selectedVendorCodes: string[] }
  const save = (before: PartRecord, vendor: Record<string, unknown>) => validatePlanning(before, part({ route: 'Vendor', vendor }), vendors).ppc.vendor as Flow
  const fresh = part({ route: 'Vendor', vendor: vendorFlow([]) })

  it('makes the one chosen vendor the winner without an RFQ, priced or not', () => {
    const saved = save(fresh, direct({ quotes: priced }))
    expect(saved).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'V1', selectedVendorCodes: ['V1'] })
    expect(saved.winnerChosenAt).toBeTruthy()
    // The server decides the winner: the chosen vendor, even before a price is agreed, whatever the client sends.
    const unpriced = save(fresh, direct({ quotes: [{ vendorCode: 'V1', price: '', expectedDate: '2026-11-01' }], winningVendorCode: 'V2' }))
    expect(unpriced).toMatchObject({ winningVendorCode: 'V1', quotes: [{ vendorCode: 'V1', price: '', expectedDate: '2026-11-01' }] })
    expect(save(fresh, direct()).winningVendorCode).toBe('V1')
    expect(save(fresh, { ...vendorFlow([]), sourcing: 'Direct', winningVendorCode: 'V1' }).winningVendorCode).toBeUndefined()
    // An RFQ winner still needs its quoted price.
    const asked = { ...vendorFlow(['V1']), rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '', expectedDate: '2026-11-01' }] }
    expect(() => save(part({ route: 'Vendor', vendor: asked }), { ...asked, winningVendorCode: 'V1' })).toThrow(/recorded price/)
  })

  it('lets PPC fill in a sent direct order\'s unit price later, and nothing else', () => {
    const terms = [{ vendorCode: 'V1', price: '', expectedDate: '2026-11-01' }]
    const sent = { ...direct({ quotes: terms, winningVendorCode: 'V1' }), orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' }
    const ordered = part({ route: 'Vendor', vendor: sent })
    const filled = save(ordered, { ...sent, quotes: [{ ...terms[0], price: '450' }] })
    expect(filled).toMatchObject({ winningVendorCode: 'V1', poNumber: 'PO-26-00001', quotes: [{ vendorCode: 'V1', price: '450', expectedDate: '2026-11-01' }] })
    // Filling in a missing price is a first entry; changing it later needs a reason.
    const withPrice = part({ route: 'Vendor', vendor: filled as never })
    expect(partCorrections(ordered, withPrice)).toEqual([])
    expect(partCorrections(withPrice, part({ route: 'Vendor', vendor: save(withPrice, { ...filled, quotes: [{ ...terms[0], price: '500' }] }) as never }))).toEqual(['quote.V1.price'])
    expect(() => save(ordered, { ...sent, quotes: [{ ...terms[0], price: '-1' }] })).toThrow(/Enter the unit price as a number with up to two decimals/)
    expect(() => save(ordered, { ...sent, quotes: [{ ...terms[0], expectedDate: '2026-12-01' }] })).toThrow(/final/)
    expect(() => save(ordered, { ...sent, quotes: [] })).toThrow(/final/)
    // A sent RFQ order stays final, price included.
    const rfq = { ...vendorFlow(['V1']), rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '450', expectedDate: '2026-11-01' }], winningVendorCode: 'V1', orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00002' }
    expect(() => save(part({ route: 'Vendor', vendor: rfq }), { ...rfq, quotes: [{ vendorCode: 'V1', price: '400', expectedDate: '2026-11-01' }] })).toThrow(/final/)
  })

  it('takes one vendor and only the two sourcing modes', () => {
    expect(() => save(fresh, direct({ selectedVendorCodes: ['V1', 'V2'] }))).toThrow(/one vendor/)
    expect(() => save(fresh, direct({ sourcing: 'Phone' }))).toThrow(/RFQ or Direct/)
    expect(() => save(fresh, direct({ quotes: [{ vendorCode: 'V2', price: '5', expectedDate: '' }] }))).toThrow(/chosen vendor/)
  })

  it('keeps the RFQ flow strict', () => {
    expect(() => save(fresh, { ...vendorFlow(['V1']), quotes: priced })).toThrow(/received the RFQ/)
  })

  it('orders directly after RFQs, keeping their record, without a reason', () => {
    const sentTo = { V1: '2026-10-01T00:00:00Z', V2: '2026-10-01T00:00:00Z' }
    const quoting = { ...vendorFlow(['V1', 'V2']), rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: sentTo, quotes: [{ vendorCode: 'V1', price: '700', expectedDate: '' }] }
    const asked = part({ route: 'Vendor', vendor: quoting })
    const chosen = save(asked, { ...quoting, sourcing: 'Direct', selectedVendorCodes: ['V3'], quotes: [{ vendorCode: 'V3', price: '640', expectedDate: '2026-11-01' }] })
    expect(chosen).toMatchObject({ sourcing: 'Direct', selectedVendorCodes: ['V3'], winningVendorCode: 'V3', rfqSentTo: sentTo })
    // Closing the open quotations is part of choosing a direct order: no reason needed.
    const afterDirect = { ...asked, ppc: { route: 'Vendor', vendor: chosen } } as PartRecord
    expect(partCorrections(asked, afterDirect)).toEqual([])
    // So is ordering from a vendor who quoted, at a newly agreed price.
    const fromQuoter = save(asked, { ...quoting, sourcing: 'Direct', selectedVendorCodes: ['V1'], quotes: [{ vendorCode: 'V1', price: '640', expectedDate: '2026-11-01' }] })
    expect(partCorrections(asked, { ...asked, ppc: { route: 'Vendor', vendor: fromQuoter } } as PartRecord)).toEqual([])
    // Once chosen, the direct order's vendor stays: going back to quotations is the Director's cancellation.
    expect(() => save(afterDirect, { ...chosen, sourcing: 'RFQ' })).toThrow(/only the Director can cancel/)
  })

  it('switches to a direct order without a reason and, before a vendor is chosen, back to quotations', () => {
    const asked = part({ route: 'Vendor', vendor: { ...vendorFlow(['V1', 'V2']), rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' } } })
    const empty = save(asked, direct({ selectedVendorCodes: [], rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' } }))
    expect(empty.winningVendorCode).toBeUndefined()
    const switched = { ...asked, ppc: { route: 'Vendor', vendor: empty } } as PartRecord
    expect(partCorrections(asked, switched)).toEqual([])
    // Going back brings back every vendor who already had the RFQ.
    const back = save(switched, { ...empty, sourcing: 'RFQ' })
    expect(back).toMatchObject({ selectedVendorCodes: ['V1'], quotes: [] })
    expect(back.sourcing).toBeUndefined()
  })

  it('keeps a sent order final: no sourcing switch and no route change', () => {
    const sent = { ...direct({ quotes: priced, winningVendorCode: 'V1' }), orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' }
    const ordered = part({ route: 'Vendor', vendor: sent })
    expect(() => save(ordered, { ...sent, sourcing: 'RFQ' })).toThrow(/final/)
    expect(() => validatePlanning(ordered, part({ route: 'In-house' }), vendors)).toThrow(/only the Director can cancel/)
    expect(save(ordered, { ...sent, deliveryStatus: 'Received' })).toMatchObject({ deliveryStatus: 'Received', winningVendorCode: 'V1' })
  })
})

describe('chosen vendor lock', () => {
  const quoted = { ...vendorFlow(['V1', 'V2']), rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z', V2: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }, { vendorCode: 'V2', price: '90', expectedDate: '2026-10-22' }] }
  const save = (before: Record<string, unknown>, vendor: Record<string, unknown>) => validatePlanning(part({ route: 'Vendor', vendor: before }), part({ route: 'Vendor', vendor }), vendors).ppc.vendor as Record<string, unknown>
  const won = save(quoted, { ...quoted, winningVendorCode: 'V1' })
  const direct = save(vendorFlow([]), { ...vendorFlow(['V3']), sourcing: 'Direct' })

  it('keeps an RFQ winner: no other winner, no removal, no sourcing switch and no route change', () => {
    expect(() => save(won, { ...won, winningVendorCode: 'V2' })).toThrow(/only the Director can cancel/)
    expect(() => save(won, { ...won, winningVendorCode: undefined })).toThrow(/only the Director can cancel/)
    expect(() => save(won, { ...won, sourcing: 'Direct', selectedVendorCodes: ['V1'] })).toThrow(/only the Director can cancel/)
    expect(() => validatePlanning(part({ route: 'Vendor', vendor: won }), part({ route: 'In-house' }), vendors)).toThrow('5069-001-001: Chosen vendor — only the Director can cancel.')
    // The locked winner's price and date can still be completed before the purchase order goes out.
    const revised = [{ vendorCode: 'V1', price: '95', expectedDate: '2026-10-25' }, quoted.quotes[1]]
    expect(save(won, { ...won, quotes: revised })).toMatchObject({ winningVendorCode: 'V1', quotes: revised })
  })

  it("keeps a direct order's vendor once chosen: no swap, no removal, no switch back to RFQ", () => {
    expect(direct).toMatchObject({ winningVendorCode: 'V3' })
    expect(() => save(direct, { ...direct, selectedVendorCodes: ['V4'] })).toThrow(/only the Director can cancel/)
    expect(() => save(direct, { ...direct, selectedVendorCodes: [] })).toThrow(/only the Director can cancel/)
    expect(() => save(direct, { ...direct, sourcing: 'RFQ' })).toThrow(/only the Director can cancel/)
    expect(save(direct, { ...direct, quotes: [{ vendorCode: 'V3', price: '', expectedDate: '2026-11-20' }] })).toMatchObject({ winningVendorCode: 'V3', quotes: [{ vendorCode: 'V3', expectedDate: '2026-11-20' }] })
  })

  it("keeps PPC's cancellation request server-owned and drops it once the parts are received", () => {
    const cancelRequest = { at: '2026-10-06T00:00:00Z', by: 'ppc user', byId: 'u1', reason: 'Vendor cannot hold the date' }
    const sent = { ...won, orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001', cancelRequest }
    expect(() => save(won, { ...won, cancelRequest })).toThrow(/cancelRequest is set only by the server/)
    expect(save(sent, { ...sent, revisedDate: '2026-11-02' })).toMatchObject({ cancelRequest })
    expect(save(sent, { ...sent, deliveryStatus: 'Received' })).not.toHaveProperty('cancelRequest')
  })
})

describe('receiving', () => {
  const sent = { ...vendorFlow(['V1']), sourcing: 'Direct', quotes: [{ vendorCode: 'V1', price: '500', expectedDate: '2026-11-01' }], winningVendorCode: 'V1', orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' }
  type Flow = { deliveryStatus: string; receivedDate?: string; revisedDate?: string }
  const save = (before: Record<string, unknown>, vendor: Record<string, unknown>) => validatePlanning(part({ route: 'Vendor', vendor: before }), part({ route: 'Vendor', vendor }), vendors).ppc.vendor as Flow
  afterEach(() => { vi.useRealTimers() })

  it('stamps the India day PPC marks Received, keeps it, and clears it when the order moves back', () => {
    // 01:30 on 22 Oct in India is still 21 Oct in UTC.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T20:00:00Z'))
    const received = save(sent, { ...sent, deliveryStatus: 'Received' })
    expect(received).toMatchObject({ deliveryStatus: 'Received', receivedDate: '2026-10-22' })
    vi.setSystemTime(new Date('2026-10-25T05:00:00Z'))
    expect(save(received, { ...received, rfqBody: 'Edited' }).receivedDate).toBe('2026-10-22')
    const back = save(received, { ...received, deliveryStatus: 'Ordered' })
    expect(back.deliveryStatus).toBe('Ordered')
    expect(back).not.toHaveProperty('receivedDate')
    // Moving back is a correction; the cleared day goes with it.
    expect(partCorrections(part({ route: 'Vendor', vendor: received }), part({ route: 'Vendor', vendor: back }))).toEqual(expect.arrayContaining(['vendor.deliveryStatus', 'vendor.receivedDate']))
    expect(partCorrections(part({ route: 'Vendor', vendor: sent }), part({ route: 'Vendor', vendor: received }))).toEqual([])
  })

  it('takes only Ordered and Received, and never a receiving day from the client', () => {
    for (const status of ['In transit', 'Delayed', 'Delivered']) expect(() => save(sent, { ...sent, deliveryStatus: status })).toThrow(/Invalid delivery status/)
    // A sent purchase order never goes back to Not ordered, received or not.
    expect(() => save(sent, { ...sent, deliveryStatus: 'Not ordered' })).toThrow(/A sent purchase order is Ordered or Received/)
    const received = save(sent, { ...sent, deliveryStatus: 'Received' })
    expect(() => save(received, { ...received, deliveryStatus: 'Not ordered' })).toThrow(/A sent purchase order is Ordered or Received/)
    expect(() => save(sent, { ...sent, deliveryStatus: 'Received', receivedDate: '2026-10-01' })).toThrow(/receivedDate is set only by the server/)
  })

  it('takes a revised date once the order is sent and until it is received; the agreed day stays on the quote', () => {
    const revised = save(sent, { ...sent, revisedDate: '2026-11-10' })
    expect(revised).toMatchObject({ revisedDate: '2026-11-10', quotes: sent.quotes })
    // Entering it the first time is free; changing or clearing it is a correction.
    expect(partCorrections(part({ route: 'Vendor', vendor: sent }), part({ route: 'Vendor', vendor: revised }))).toEqual([])
    expect(partCorrections(part({ route: 'Vendor', vendor: revised }), part({ route: 'Vendor', vendor: { ...revised, revisedDate: '2026-11-12' } }))).toEqual(['vendor.revisedDate'])
    expect(save(revised, { ...revised, revisedDate: '' })).not.toHaveProperty('revisedDate')
    for (const day of ['10 Nov', '2026-13-01', '2026-02-30', '2026-11-10T00:00:00Z']) expect(() => save(sent, { ...sent, revisedDate: day })).toThrow(/Revised date must be a real date/)
    const unsent = { ...vendorFlow(['V1']), sourcing: 'Direct', quotes: sent.quotes }
    expect(() => save(unsent, { ...unsent, revisedDate: '2026-11-10' })).toThrow(/follows a sent purchase order/)
    const received = save(revised, { ...revised, deliveryStatus: 'Received' })
    expect(() => save(received, { ...received, revisedDate: '2026-11-12' })).toThrow(/date is final/)
    // Moving back reopens it.
    expect(save(received, { ...received, deliveryStatus: 'Ordered', revisedDate: '2026-11-12' })).toMatchObject({ deliveryStatus: 'Ordered', revisedDate: '2026-11-12' })
  })
})
