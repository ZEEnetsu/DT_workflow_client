import { describe, expect, it } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow } from '../data/demo'
import { dueText } from './days'
import { DELIVERY_TAB_LABEL, DELIVERY_TABS, deliveryState, inDeliveryTab, inMachiningTab, MACHINING_TABS, machiningState, poGroups, ppcNavCounts, ppcStatus } from './ppc-stages'
import { returnProgress } from './quality'
import { agreedDue, deliveryStage, effectiveDue, reworkDue, reworkStage } from './receiving'
import type { DeliveryStatus, InspectionLot, MaterialStatus, Part, PartQuality, PieceLedger, ReturnStatus, ReworkBatch } from './types'

const today = '2026-10-17'
const base = createSeedState().parts.find((part) => part.id === 'mfg-07')!
const sent = (id: string, expectedDate: string, deliveryStatus: DeliveryStatus = 'Ordered', poNumber = 'PO-26-00001', vendor = 'VEN-001', revisedDate?: string): Part => ({
  ...base, id, partNo: `5069-001-${id}`,
  ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price: '100', expectedDate }], winningVendorCode: vendor, orderSentAt: '2026-10-01T05:00:00.000Z', poNumber, deliveryStatus, ...(revisedDate ? { revisedDate } : {}) } },
})
const inHouse = (id: string, status: MaterialStatus, expectedDate = '', assignedMachinist = ''): Part => ({
  ...base, id, ppc: { route: 'In-house', material: { ...defaultMaterialFlow(), status, expectedDate, assignedMachinist } },
})

describe('Receive stage: receiving', () => {
  it('measures a sent order against its due day the way the overdue reminder does', () => {
    expect(deliveryState(sent('a', '2026-10-16'), today)).toEqual({ due: '2026-10-16', days: -1, received: false, late: true, dueSoon: false })
    expect(deliveryState(sent('b', '2026-10-17'), today)).toMatchObject({ days: 0, late: false, dueSoon: true })
    expect(deliveryState(sent('c', '2026-10-20'), today)).toMatchObject({ days: 3, dueSoon: true })
    expect(deliveryState(sent('d', '2026-10-21'), today)).toMatchObject({ days: 4, dueSoon: false })
    expect(deliveryState(sent('e', '2026-10-01', 'Received'), today)).toMatchObject({ received: true, late: false, dueSoon: false })
    expect(deliveryState(sent('f', ''), today)).toEqual({ due: undefined, days: undefined, received: false, late: false, dueSoon: false })
    // A revised day replaces the agreed one: no longer Delayed, due tomorrow.
    expect(deliveryState(sent('g', '2026-10-10', 'Ordered', 'PO-26-00001', 'VEN-001', '2026-10-18'), today)).toEqual({ due: '2026-10-18', days: 1, received: false, late: false, dueSoon: true })
    expect([-2, 0, 3].map(dueText)).toEqual(['2d late', 'due today', 'in 3d'])
  })

  it('sorts each part into its queues and groups orders by PO, delayed first, finished POs last', () => {
    const parts = [
      sent('a', '2026-10-25', 'Ordered', 'PO-26-00003', 'VEN-003'),
      sent('b', '2026-10-30', 'Received', 'PO-26-00001'),
      sent('c', '2026-10-15', 'Ordered', 'PO-26-00001'),
      sent('d', '2026-10-19', 'Ordered', 'PO-26-00002', 'VEN-002'),
      sent('e', '2026-10-02', 'Received', 'PO-26-00004', 'VEN-004'),
    ]
    const tabs = Object.fromEntries(DELIVERY_TABS.map((tab) => [tab, parts.filter((part) => inDeliveryTab(deliveryState(part, today), tab)).map((part) => part.id)]))
    expect(tabs).toEqual({ open: ['a', 'c', 'd'], late: ['c'], soon: ['d'], received: ['b', 'e'], all: ['a', 'b', 'c', 'd', 'e'] })
    expect(DELIVERY_TAB_LABEL).toEqual({ open: 'Open', late: 'Delayed', soon: 'Due in 3 days', received: 'Received', all: 'All' })
    const groups = poGroups(parts, today)
    expect(groups.map((group) => [group.poNumber, group.late, group.days, `${group.received}/${group.parts.length}`])).toEqual([
      ['PO-26-00001', true, -2, '1/2'],
      ['PO-26-00002', false, 2, '0/1'],
      ['PO-26-00003', false, 8, '0/1'],
      ['PO-26-00004', false, -15, '1/1'],
    ])
  })
})

describe('receiving stage of a vendor order', () => {
  it('is Delayed from the India day after the due day; a revised day replaces the agreed one', () => {
    const flow = sent('a', '2026-10-16').ppc.vendor!
    expect(agreedDue(flow)).toBe('2026-10-16')
    expect(deliveryStage(flow, '2026-10-16')).toBe('Ordered')
    expect(deliveryStage(flow, '2026-10-17')).toBe('Delayed')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Partially received' }, '2026-10-16')).toBe('Partially received')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Partially received' }, '2026-10-17')).toBe('Delayed')
    const revised = { ...flow, revisedDate: '2026-10-20' }
    expect([agreedDue(revised), effectiveDue(revised)]).toEqual(['2026-10-16', '2026-10-20'])
    expect(deliveryStage(revised, '2026-10-17')).toBe('Ordered')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Received' }, '2026-12-01')).toBe('Received')
    expect(deliveryStage({ ...flow, quotes: [] }, '2026-12-01')).toBe('Ordered')
  })

  it('judges rework at a vendor the same way: Delayed after its revised day, else its expected day', () => {
    const batch = { status: 'At vendor' as const, expectedDate: '2026-10-16' }
    expect(reworkDue(batch)).toBe('2026-10-16')
    expect(reworkStage(batch, '2026-10-16')).toBe('At vendor')
    expect(reworkStage(batch, '2026-10-17')).toBe('Delayed')
    expect(reworkDue({ ...batch, revisedDate: '2026-10-20' })).toBe('2026-10-20')
    expect(reworkStage({ ...batch, revisedDate: '2026-10-20' }, '2026-10-17')).toBe('At vendor')
    expect(reworkStage({ ...batch, status: 'Received' }, '2026-12-01')).toBe('Received')
    expect(reworkStage({ status: 'At vendor' }, '2026-12-01')).toBe('At vendor')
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
  const delivered = sent('d', '2026-10-05', 'Received')
  const withQuality = (quality: Partial<PartQuality>, part: Part = delivered): Part => ({ ...part, quality: { revision: 1, lots: [], reworks: [], issues: [], ...quality } })

  it('follows an open return: to confirm, rework at the vendor or back, then a re-order', () => {
    const toConfirm = withQuality({ lots: [lot('l1', { verdict: verdict({ ok: 1, rework: 1, reject: 0 }) })], ledger: ledger({ ok: 1, reworkToConfirm: 1 }) })
    expect(returnProgress(toConfirm)).toEqual({ tab: 'confirm', status: 'Return to confirm', chip: 'To confirm 1', tone: 'purple' })
    const confirmed = lot('l1', { verdict: verdict({ ok: 1, rework: 1, reject: 0 }), finalizedAt: at })
    const batch = (status: ReturnStatus, extra: Partial<ReworkBatch> = {}): ReworkBatch => ({ id: 'r1', lotId: 'l1', qty: 1, status, statusAt: at, expectedDate: '2026-10-20', confirmedAt: at, confirmedBy: 'Rahul Mehta', ...extra })
    const rework = (extra: Partial<ReworkBatch> = {}) => withQuality({ lots: [confirmed], reworks: [batch('At vendor', extra)], ledger: ledger({ ok: 1, atVendor: 1 }) })
    // At the vendor until the end of the day it is due back, Delayed from the next India day; a revised day moves it.
    expect(returnProgress(rework(), '2026-10-20')).toEqual({ tab: 'rework', status: 'Rework · At vendor', chip: 'Rework 1 · At vendor', tone: 'amber' })
    expect(returnProgress(rework(), '2026-10-21')).toEqual({ tab: 'rework', status: 'Rework · Delayed', chip: 'Rework 1 · Delayed', tone: 'red' })
    expect(returnProgress(rework({ revisedDate: '2026-10-25' }), '2026-10-21')).toMatchObject({ status: 'Rework · At vendor', tone: 'amber' })
    // Rework confirmed before return dates is never Delayed.
    expect(returnProgress(rework({ expectedDate: undefined }), '2026-12-01')).toMatchObject({ status: 'Rework · At vendor' })
    const back = withQuality({ lots: [confirmed, lot('l2', { round: 2, source: 'Rework return', qty: 1 })], reworks: [batch('Received', { returnLotId: 'l2', receivedDate: '2026-10-14' })], ledger: ledger({ ok: 1, awaiting: 1 }) })
    expect(returnProgress(back, '2026-12-01')).toEqual({ tab: 'rework', status: 'Rework back · to inspect', chip: 'Rework 1 · back', tone: 'blue' })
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
    expect(ppcStatus(delivered)).toEqual({ label: 'Received', tone: 'green' })
    expect(ppcStatus(sent('t', '2099-10-25'))).toEqual({ label: 'Ordered', tone: 'purple' })
    // Past its due day and not received: Delayed, worked out on today's India day.
    expect(ppcStatus(sent('u', '2026-10-01'))).toEqual({ label: 'Delayed', tone: 'red' })
    expect(ppcStatus(inHouse('n', 'Needed'))).toEqual({ label: 'Material needed', tone: 'amber' })
  })
})

describe('PPC sidebar counts', () => {
  it('counts what waits at each stage for the selected machine, and returns on every active machine', () => {
    const seed = createSeedState()
    // Seed 5069: one part unrouted, one with vendors to email, one winner to order, material late on 5069-001 and still to order on 5069-006.
    expect(ppcNavCounts(seed, today)).toEqual({ plan: 1, operations: 3, quotations: 1, orders: 1, receiving: 0, machining: 2, returns: 0 })
    const late = { ...seed, parts: seed.parts.map((part) => part.id === 'mfg-05' ? { ...sent('mfg-05', '2026-10-10'), machineCode: part.machineCode } : part) }
    expect(ppcNavCounts(late, today)).toMatchObject({ orders: 0, receiving: 1 })
  })
})
