import { describe, expect, it } from 'vitest'
import { validatePlanning, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { partCorrections } from '../../src/modules/workflow/application/reason-policy.js'

const part = (ppc: PartRecord['ppc']): PartRecord => ({
  id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Base plate',
  assemblyName: 'Frame', priority: 'High', quantity: 2, material: 'EN8', hardening: '',
  surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf-1', name: 'plate.pdf', type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' },
  ppc,
})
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
    const cleared = validatePlanning(part({ route: 'Vendor', vendor: chosen }), part({ route: 'Vendor', vendor: { ...chosen, winningVendorCode: undefined } }), vendors).ppc.vendor as { winnerChosenAt?: string }
    expect(cleared.winnerChosenAt).toBeUndefined()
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

  it('prices one vendor without an RFQ and makes it the winner once priced', () => {
    const saved = save(fresh, direct({ quotes: priced }))
    expect(saved).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'V1', selectedVendorCodes: ['V1'] })
    expect(saved.winnerChosenAt).toBeTruthy()
    // The server decides the winner: none until a price is agreed, whatever the client sends.
    expect(save(fresh, direct({ winningVendorCode: 'V1' })).winningVendorCode).toBeUndefined()
  })

  it('takes one vendor and only the two sourcing modes', () => {
    expect(() => save(fresh, direct({ selectedVendorCodes: ['V1', 'V2'] }))).toThrow(/one vendor/)
    expect(() => save(fresh, direct({ sourcing: 'Phone' }))).toThrow(/RFQ or Direct/)
    expect(() => save(fresh, direct({ quotes: [{ vendorCode: 'V2', price: '5', expectedDate: '' }] }))).toThrow(/chosen vendor/)
  })

  it('keeps the RFQ flow strict', () => {
    expect(() => save(fresh, { ...vendorFlow(['V1']), quotes: priced })).toThrow(/received the RFQ/)
  })

  it('orders directly after RFQs, keeping their record, and going back restores the asked vendors', () => {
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
    const back = save(afterDirect, { ...chosen, sourcing: 'RFQ' })
    expect(back).toMatchObject({ selectedVendorCodes: ['V1', 'V2', 'V3'], quotes: [] })
    expect(back.winningVendorCode).toBeUndefined()
  })

  it('drops the agreed price when switching back to RFQ before ordering', () => {
    const chosen = part({ route: 'Vendor', vendor: save(fresh, direct({ quotes: priced })) as never })
    const back = save(chosen, { ...vendorFlow(['V1']), sourcing: 'RFQ', quotes: priced, winningVendorCode: 'V1' })
    expect(back).toMatchObject({ quotes: [], selectedVendorCodes: ['V1'] })
    expect(back.sourcing).toBeUndefined()
    expect(back.winningVendorCode).toBeUndefined()
  })

  it('needs no reason to switch to a direct order, but dropping an agreed price is still a correction', () => {
    const chosen = part({ route: 'Vendor', vendor: vendorFlow(['V1', 'V2']) })
    const switched = { ...chosen, ppc: { route: 'Vendor', vendor: save(chosen, direct()) } } as PartRecord
    expect(partCorrections(chosen, switched)).toEqual([])
    const agreed = { ...chosen, ppc: { route: 'Vendor', vendor: save(fresh, direct({ quotes: priced })) } } as PartRecord
    const back = { ...chosen, ppc: { route: 'Vendor', vendor: save(agreed, { ...vendorFlow(['V1']), sourcing: 'RFQ' }) } } as PartRecord
    expect(partCorrections(agreed, back)).toContain('quote.V1.price')
  })

  it('keeps a sent order final: no sourcing switch and no route change', () => {
    const sent = { ...direct({ quotes: priced, winningVendorCode: 'V1' }), orderSentAt: '2026-10-05T00:00:00Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' }
    const ordered = part({ route: 'Vendor', vendor: sent })
    expect(() => save(ordered, { ...sent, sourcing: 'RFQ' })).toThrow(/final/)
    expect(() => validatePlanning(ordered, part({ route: 'In-house' }), vendors)).toThrow(/route can no longer change/)
    expect(save(ordered, { ...sent, deliveryStatus: 'In transit' })).toMatchObject({ deliveryStatus: 'In transit', winningVendorCode: 'V1' })
  })
})
