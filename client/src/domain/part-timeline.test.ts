import { describe, expect, it } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow } from '../data/demo'
import { partTimeline } from './part-timeline'
import type { Part, PieceLedger, VendorFlow } from './types'

const today = '2026-10-24'
const base = createSeedState().parts.find((part) => part.id === 'mfg-07')!
const names: Record<string, string> = { 'VEN-001': 'vendor1', 'VEN-002': 'Apex' }
const vendorName = (code: string) => names[code] ?? code
const vendorPart = (flow: Partial<VendorFlow>, ledger?: PieceLedger): Part => ({
  ...base, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), ...flow } },
  ...(ledger ? { quality: { revision: 1, lots: [], reworks: [], issues: [], ledger } } : {}),
})
const ledger = (ok: number, required: number): PieceLedger => ({ required, ok, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0 })
const brief = (part: Part) => partTimeline(part, vendorName, today).map((step) => `${step.label}:${step.state}${step.day ? `@${step.day}` : ''}${step.note ? ` (${step.note})` : ''}`)

describe("a part's timeline in the PPC drawer", () => {
  it('starts a direct order with the lightning step and no quotation, then follows the order to Quality', () => {
    const part = vendorPart({
      sourcing: 'Direct', selectedVendorCodes: ['VEN-001'], winningVendorCode: 'VEN-001', winnerChosenAt: '2026-10-22T05:00:00.000Z',
      quotes: [{ vendorCode: 'VEN-001', price: '', expectedDate: '2026-10-22' }], orderSentAt: '2026-10-24T06:30:00.000Z', poNumber: 'PO-26-00007',
      deliveryStatus: 'Received', receivedDate: '2026-10-24',
    }, ledger(2, 6))
    const steps = partTimeline(part, vendorName, today)
    expect(steps[0]).toMatchObject({ label: 'Direct order', state: 'done', direct: true })
    expect(brief(part)).toEqual([
      'Direct order:done (No quotation)', 'Vendor chosen:done@2026-10-22 (vendor1)', 'PO sent:done@2026-10-24 (PO-26-00007)',
      'Due:done@2026-10-22', 'Received:done@2026-10-24 (2d late)', 'Quality OK:current (2/6 OK)',
    ])
  })

  it('marks a due day that passed while the order is out as late, and says so instead of a current step', () => {
    const part = vendorPart({
      selectedVendorCodes: ['VEN-001', 'VEN-002'], rfqSentAt: '2026-10-10T04:00:00.000Z', rfqSentTo: { 'VEN-001': '2026-10-10T04:00:00.000Z', 'VEN-002': '2026-10-10T04:00:00.000Z' },
      winningVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '120', expectedDate: '2026-10-18' }], revisedDate: '2026-10-20',
      orderSentAt: '2026-10-12T04:00:00.000Z', poNumber: 'PO-26-00003', deliveryStatus: 'Ordered',
    })
    expect(brief(part)).toEqual([
      'RFQ sent:done@2026-10-10 (To 2 vendors)', 'Vendor chosen:done (Apex)', 'PO sent:done@2026-10-12 (PO-26-00003)',
      'Due (revised):late@2026-10-20 (4d late)', 'Received:todo', 'Quality OK:todo',
    ])
  })

  it('puts the current step where an RFQ part waits', () => {
    expect(brief(vendorPart({ selectedVendorCodes: ['VEN-001'] }))[0]).toBe('RFQ sent:current')
  })

  it('follows material, shows only historical machinist assignments, and has no steps before a route', () => {
    const inHouse: Part = { ...base, ppc: { route: 'In-house', material: { ...defaultMaterialFlow(), status: 'Ordered', supplier: 'Steel Co', orderDate: '2026-10-15', expectedDate: '2026-10-20' } } }
    expect(brief(inHouse)).toEqual(['Material ordered:done@2026-10-15 (Steel Co)', 'Material due:late@2026-10-20 (4d late)', 'Material received:todo'])
    const assigned: Part = { ...inHouse, ppc: { route: 'In-house', material: { ...inHouse.ppc.material!, status: 'Received', assignedMachinist: 'Sanjay Kumar' } } }
    expect(brief(assigned).at(-1)).toBe('Machinist:done (Sanjay Kumar)')
    expect(partTimeline({ ...base, ppc: { route: 'Unassigned' } }, vendorName, today)).toEqual([])
  })
})
