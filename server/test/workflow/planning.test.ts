import { describe, expect, it } from 'vitest'
import { validatePlanning, type PartRecord } from '../../src/modules/workflow/application/state.js'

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
