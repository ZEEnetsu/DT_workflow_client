import { describe, expect, it } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow } from '../data/demo'
import { dueText } from './days'
import { DELIVERY_TABS, deliveryState, inDeliveryTab, inMachiningTab, MACHINING_TABS, machiningState, poGroups, ppcNavCounts, ppcStatus } from './ppc-stages'
import { returnProgress } from './quality'
import type { DeliveryStatus, InspectionLot, MaterialStatus, Part, PartQuality, PieceLedger, ReturnStatus } from './types'

const today = '2026-10-17'
const base = createSeedState().parts.find((part) => part.id === 'mfg-07')!
const sent = (id: string, expectedDate: string, deliveryStatus: DeliveryStatus = 'Ordered', poNumber = 'PO-26-00001', vendor = 'VEN-001'): Part => ({
  ...base, id, partNo: `5069-001-${id}`,
  ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price: '100', expectedDate }], winningVendorCode: vendor, orderSentAt: '2026-10-01T05:00:00.000Z', poNumber, deliveryStatus } },
})
const inHouse = (id: string, status: MaterialStatus, expectedDate = '', assignedMachinist = ''): Part => ({
  ...base, id, ppc: { route: 'In-house', material: { ...defaultMaterialFlow(), status, expectedDate, assignedMachinist } },
})

describe('Receive stage: deliveries', () => {
  it('measures a sent order against its agreed day the way the overdue reminder does', () => {
    expect(deliveryState(sent('a', '2026-10-16'), today)).toEqual({ due: '2026-10-16', days: -1, delivered: false, late: true, dueSoon: false })
    expect(deliveryState(sent('b', '2026-10-17'), today)).toMatchObject({ days: 0, late: false, dueSoon: true })
    expect(deliveryState(sent('c', '2026-10-20'), today)).toMatchObject({ days: 3, dueSoon: true })
    expect(deliveryState(sent('d', '2026-10-21'), today)).toMatchObject({ days: 4, dueSoon: false })
    expect(deliveryState(sent('e', '2026-10-01', 'Delivered'), today)).toMatchObject({ delivered: true, late: false, dueSoon: false })
    expect(deliveryState(sent('f', ''), today)).toEqual({ due: undefined, days: undefined, delivered: false, late: false, dueSoon: false })
    expect([-2, 0, 3].map(dueText)).toEqual(['2d late', 'due today', 'in 3d'])
  })

  it('sorts each part into its queues and groups orders by PO, late first, finished POs last', () => {
    const parts = [
      sent('a', '2026-10-25', 'Ordered', 'PO-26-00003', 'VEN-003'),
      sent('b', '2026-10-30', 'Delivered', 'PO-26-00001'),
      sent('c', '2026-10-15', 'In transit', 'PO-26-00001'),
      sent('d', '2026-10-19', 'Ordered', 'PO-26-00002', 'VEN-002'),
      sent('e', '2026-10-02', 'Delivered', 'PO-26-00004', 'VEN-004'),
    ]
    const tabs = Object.fromEntries(DELIVERY_TABS.map((tab) => [tab, parts.filter((part) => inDeliveryTab(deliveryState(part, today), tab)).map((part) => part.id)]))
    expect(tabs).toEqual({ open: ['a', 'c', 'd'], late: ['c'], soon: ['d'], delivered: ['b', 'e'], all: ['a', 'b', 'c', 'd', 'e'] })
    const groups = poGroups(parts, today)
    expect(groups.map((group) => [group.poNumber, group.late, group.days, `${group.delivered}/${group.parts.length}`])).toEqual([
      ['PO-26-00001', true, -2, '1/2'],
      ['PO-26-00002', false, 2, '0/1'],
      ['PO-26-00003', false, 8, '0/1'],
      ['PO-26-00004', false, -15, '1/1'],
    ])
  })
})

describe('Receive stage: in-house machining', () => {
  it('says what PPC still has to do for an in-house part', () => {
    const parts = [inHouse('a', 'Needed'), inHouse('b', 'Ordered', '2026-10-16'), inHouse('c', 'Ordered', '2026-10-20'), inHouse('d', 'Received'), inHouse('e', 'Received', '', 'Sanjay Kumar')]
    expect(machiningState(parts[1], today)).toMatchObject({ awaiting: true, late: true, days: -1 })
    const tabs = Object.fromEntries(MACHINING_TABS.map((tab) => [tab, parts.filter((part) => inMachiningTab(machiningState(part, today), tab)).map((part) => part.id)]))
    expect(tabs).toEqual({ order: ['a'], awaiting: ['b', 'c'], late: ['b'], assign: ['d'], assigned: ['e'], all: ['a', 'b', 'c', 'd', 'e'] })
  })
})

describe('status through Quality', () => {
  const at = '2026-10-14T06:30:00.000Z'
  const ledger = (extra: Partial<PieceLedger>): PieceLedger => ({ required: 2, ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
  const verdict = (counts: { ok: number; rework: number; reject: number }) => ({ counts, at, by: 'Quality Lead', byId: 'q', findings: {
    ...(counts.rework ? { rework: { defects: ['Dimension' as const], remark: 'Burr', photos: [] } } : {}),
    ...(counts.reject ? { reject: { defects: ['Damage' as const], remark: 'Cracked', photos: [] } } : {}),
  } })
  const lot = (id: string, extra: Partial<InspectionLot> = {}): InspectionLot => ({ id, round: 1, source: 'Delivery', qty: 2, deliveredAt: at, deliveredBy: 'Rahul Mehta', ...extra })
  const delivered = sent('d', '2026-10-05', 'Delivered')
  const withQuality = (quality: Partial<PartQuality>, part: Part = delivered): Part => ({ ...part, quality: { revision: 1, lots: [], reworks: [], issues: [], ...quality } })

  it('follows an open return: to confirm, rework at the vendor or back, then a re-order', () => {
    const toConfirm = withQuality({ lots: [lot('l1', { verdict: verdict({ ok: 1, rework: 1, reject: 0 }) })], ledger: ledger({ ok: 1, reworkToConfirm: 1 }) })
    expect(returnProgress(toConfirm)).toEqual({ tab: 'confirm', status: 'Return to confirm', chip: 'To confirm 1', tone: 'purple' })
    const confirmed = lot('l1', { verdict: verdict({ ok: 1, rework: 1, reject: 0 }), finalizedAt: at })
    const batch = (status: ReturnStatus, returnLotId?: string) => ({ id: 'r1', lotId: 'l1', qty: 1, status, statusAt: at, confirmedAt: at, confirmedBy: 'Rahul Mehta', ...(returnLotId ? { returnLotId } : {}) })
    const rework = (status: ReturnStatus) => withQuality({ lots: [confirmed], reworks: [batch(status)], ledger: ledger({ ok: 1, atVendor: 1 }) })
    expect(returnProgress(rework('In transit'))).toEqual({ tab: 'rework', status: 'Rework · In transit', chip: 'Rework 1 · In transit', tone: 'amber' })
    expect(returnProgress(rework('Delayed'))).toMatchObject({ status: 'Rework · Delayed', tone: 'red' })
    const back = withQuality({ lots: [confirmed, lot('l2', { round: 2, source: 'Rework return', qty: 1 })], reworks: [batch('Delivered', 'l2')], ledger: ledger({ ok: 1, awaiting: 1 }) })
    expect(returnProgress(back)).toEqual({ tab: 'rework', status: 'Rework back · to inspect', chip: 'Rework 1 · back', tone: 'blue' })
    // Rejected pieces confirmed on a delivered order wait for PPC to start the re-order.
    const rejected = lot('l1', { verdict: verdict({ ok: 1, rework: 0, reject: 1 }), finalizedAt: at })
    const waiting = withQuality({ lots: [rejected], reorderBacklog: { qty: 1, lotIds: ['l1'] }, ledger: ledger({ ok: 1, reordered: 1 }) })
    expect(returnProgress(waiting)).toMatchObject({ tab: 'reorder', status: 'Re-order · ready to start', tone: 'red' })
    const reordering = withQuality({ lots: [rejected], ledger: ledger({ ok: 1, reordered: 1 }) },
      { ...delivered, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-003'], rfqSentAt: at, rfqSentTo: { 'VEN-003': at }, orderQty: 1, reorder: { lotIds: ['l1'], startedAt: at, startedBy: 'Rahul Mehta' } } } })
    expect(returnProgress(reordering)).toMatchObject({ tab: 'reorder', status: 'Re-order · RFQ sent · awaiting prices' })
    expect(returnProgress(withQuality({ lots: [lot('l1', { verdict: verdict({ ok: 2, rework: 0, reject: 0 }), finalizedAt: at })], ledger: ledger({ ok: 2 }) }))).toBeUndefined()
  })

  it('puts an open return before pieces with Quality, before All OK, before the order status', () => {
    const inspected = lot('l1', { verdict: verdict({ ok: 2, rework: 0, reject: 0 }), finalizedAt: at })
    expect(ppcStatus(withQuality({ lots: [lot('l1')], ledger: ledger({ awaiting: 2 }) }))).toEqual({ label: 'With Quality · to inspect', tone: 'blue' })
    expect(ppcStatus(withQuality({ lots: [inspected], ledger: ledger({ ok: 2 }) }))).toEqual({ label: 'All OK', tone: 'green' })
    expect(ppcStatus(withQuality({ lots: [lot('l1', { verdict: verdict({ ok: 1, rework: 1, reject: 0 }) })], ledger: ledger({ ok: 1, reworkToConfirm: 1 }) }))).toEqual({ label: 'Return to confirm', tone: 'purple', returnTab: 'confirm' })
    expect(ppcStatus(delivered)).toEqual({ label: 'Delivered', tone: 'green' })
    expect(ppcStatus(sent('t', '2026-10-25', 'In transit'))).toEqual({ label: 'In transit', tone: 'purple' })
    expect(ppcStatus(inHouse('n', 'Needed'))).toEqual({ label: 'Material needed', tone: 'amber' })
  })
})

describe('PPC sidebar counts', () => {
  it('counts what waits at each stage for the selected machine, and returns on every active machine', () => {
    const seed = createSeedState()
    // Seed 5069: one part unrouted, one with vendors to email, one winner to order, material late on 5069-001 and still to order on 5069-006.
    expect(ppcNavCounts(seed, today)).toEqual({ plan: 1, quotations: 1, orders: 1, deliveries: 0, machining: 2, returns: 0 })
    const late = { ...seed, parts: seed.parts.map((part) => part.id === 'mfg-05' ? { ...sent('mfg-05', '2026-10-10'), machineCode: part.machineCode } : part) }
    expect(ppcNavCounts(late, today)).toMatchObject({ orders: 0, deliveries: 1 })
  })
})
