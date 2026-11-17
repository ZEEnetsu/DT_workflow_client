import { describe, expect, it } from 'vitest'
import { assertDesignInSync, migrateReceiving, normalizeState, serialLabel, suggestPrefix } from '../../src/modules/workflow/application/models.js'
import type { ReworkBatch } from '../../src/modules/workflow/application/quality.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: 'drive-1' }
const part = (id: string, machineCode: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 3, ...extra,
})
const legacy = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5070', name: 'Belt Polish Machine', status: 'Active', createdAt: '2026-09-02T00:00:00Z' },
    { code: '5069', name: 'Bolt Press Machine', status: 'Active', createdAt: '2026-09-01T00:00:00Z' },
  ],
  parts: [part('a', '5069', '5069-001-001', { drawing }), part('b', '5070', '5070-001-001')],
})

describe('workspace upgrade to models', () => {
  it('archives legacy STD records and carries their sent purchase details into the new order line', () => {
    const old = part('legacy-std', '5069', '5069-003-001', { kind: 'STD', partName: 'Relay', quantity: 2, ppc: { route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], rfqSubject: 'Old RFQ', rfqBody: 'Old body', quotes: [{ vendorCode: 'VEN-001', price: '50', expectedDate: '2026-11-20' }], winningVendorCode: 'VEN-001', orderSentAt: '2026-11-16T10:00:00Z', orderDate: '2026-11-16', deliveryStatus: 'Received', receivedDate: '2026-11-21', poNumber: 'PO-26-00001' } } })
    const upgraded = normalizeState({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt press', status: 'Active', serials: [1, 2] }], parts: [old] })
    expect(upgraded.parts).toEqual([])
    expect(upgraded.legacyStdParts?.[0]).toMatchObject({ id: 'legacy-std', ppc: { vendor: { poNumber: 'PO-26-00001' } } })
    expect(upgraded.stdCatalog?.[0]).toMatchObject({ partNo: '5069-003-001', description: 'Relay' })
    expect(upgraded.stdLines?.[0]).toMatchObject({ orderQty: 4, poNumber: 'PO-26-00001', poSentAt: '2026-11-16T10:00:00Z', expectedAt: '2026-11-20', receipts: [{ quantity: 4, receivedAt: '2026-11-21' }] })
    expect(normalizeState(upgraded)).toBe(upgraded)
  })
  it('turns each saved machine into a model with order #1 and makes its parts the model parts list', () => {
    const state = normalizeState(legacy())
    // Prefixes come from the names; the second BPM in code order gets a digit.
    expect(state.models).toEqual([
      { code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', lastSerial: 1, lastOrderNo: 1, revision: 0, createdAt: '2026-09-01T00:00:00Z' },
      { code: '5070', name: 'Belt Polish Machine', serialPrefix: 'BPM2', lastSerial: 1, lastOrderNo: 1, revision: 0, createdAt: '2026-09-02T00:00:00Z' },
    ])
    expect(state.machines.find((order) => order.code === '5069')).toMatchObject({ modelCode: '5069', orderNo: 1, serials: [1] })
    // Each copy follows a model part with its own id; Drive ids stay on the copy only.
    expect(state.parts.map((item) => item.designId)).toEqual(['a', 'b'])
    expect(state.designParts).toMatchObject([{ id: 'a', modelCode: '5069', partNo: '5069-001-001', revision: 3, drawing: { id: 'pdf-1' } }, { id: 'b', modelCode: '5070' }])
    expect(state.designParts![0].drawing).not.toHaveProperty('driveFileId')
    expect(state.parts[0].drawing?.driveFileId).toBe('drive-1')
  })

  it('is idempotent and hands back the same object once upgraded', () => {
    const once = normalizeState(legacy())
    expect(normalizeState(once)).toBe(once)
    expect(normalizeState(JSON.parse(JSON.stringify(once)))).toEqual(once)
    const empty = emptyState()
    expect(normalizeState(empty)).toBe(empty)
  })

  it('numbers a hand-made later order of a model after the first and links its copies by part number', () => {
    const state = normalizeState({
      ...emptyState(),
      machines: [{ code: '5069-2', name: 'Old name', status: 'Draft' }, { code: '5069', name: 'Bolt Press Machine', status: 'Active' }],
      parts: [part('first', '5069', '5069-001-001'), part('second', '5069-2', '5069-001-001')],
    })
    expect(state.models).toMatchObject([{ code: '5069', lastSerial: 2, lastOrderNo: 2 }])
    expect(state.machines.find((order) => order.code === '5069-2')).toMatchObject({ modelCode: '5069', orderNo: 2, serials: [2], name: 'Bolt Press Machine' })
    expect(state.designParts).toHaveLength(1)
    expect(state.parts.map((item) => item.designId)).toEqual(['first', 'first'])
  })

  it('suggests serial prefixes from the name and labels serials by number, prefix and model code', () => {
    expect(suggestPrefix('Bolt Press Machine', new Set())).toBe('BPM')
    expect(suggestPrefix('Conveyor', new Set())).toBe('CON')
    expect(suggestPrefix('5 axis mill', new Set())).toBe('AM')
    expect(suggestPrefix('', new Set(), '5069')).toBe('M5069')
    expect(suggestPrefix('Bolt Press Machine', new Set(['BPM', 'BPM2']))).toBe('BPM3')
    expect(serialLabel('BPM', '5069', 7)).toBe('7-BPM5069')
    expect(serialLabel('BPM', '5069', 1234)).toBe('1234-BPM5069')
    // A prefix ending in a digit runs straight into the model code.
    expect(serialLabel('BPM2', '6100', 1)).toBe('1-BPM26100')
  })

  it('moves delivery statuses to receiving: Delivered is Received on its lot\'s India day, In transit and Delayed are Ordered', () => {
    const flow = (deliveryStatus: string, poNumber: string) => ({ selectedVendorCodes: ['V1'], rfqSubject: '', rfqBody: '', quotes: [], winningVendorCode: 'V1', orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', poNumber, deliveryStatus })
    // 20:00 UTC on 12 Oct is 13 Oct in India; the voided lot of the same order does not count.
    const lot = (id: string, orderRef: string, deliveredAt: string, extra = {}) => ({ id, round: 1, source: 'Delivery' as const, qty: 2, orderRef, deliveredAt, deliveredBy: 'PPC', ...extra })
    const quality = { revision: 2, lots: [lot('old', 'PO-26-00001', '2026-10-05T05:00:00Z'), lot('void', 'PO-26-00002', '2026-10-20T05:00:00Z', { voidedAt: '2026-10-20T06:00:00Z' })], reworks: [], issues: [] }
    const archived = { flow: flow('Delivered', 'PO-26-00001'), archivedAt: '2026-10-08T00:00:00Z', archivedBy: 'PPC', reason: 'Quality reject' as const }
    const received = part('r', '5069', '5069-001-001', { ppc: { route: 'Vendor', vendor: flow('Delivered', 'PO-26-00002'), vendorHistory: [archived] }, quality: { ...quality, lots: [...quality.lots, lot('new', 'PO-26-00002', '2026-10-12T20:00:00Z')] } })
    const transit = part('t', '5069', '5069-001-002', { ppc: { route: 'Vendor', vendor: flow('In transit', 'PO-26-00003') } })
    const delayed = part('d', '5069', '5069-001-003', { ppc: { route: 'Vendor', vendor: flow('Delayed', 'PO-26-00004') } })
    const untracked = part('u', '5069', '5069-001-004', { ppc: { route: 'Vendor', vendor: flow('Delivered', 'PO-26-00005') } })
    const ordered = part('o', '5069', '5069-001-005', { ppc: { route: 'Vendor', vendor: flow('Ordered', 'PO-26-00006') } })
    // A sent order once moved back to Not ordered (allowed with a reason before) is Ordered.
    const reverted = part('n', '5069', '5069-001-006', { ppc: { route: 'Vendor', vendor: flow('Not ordered', 'PO-26-00007') } })
    expect(migrateReceiving(received).ppc).toEqual({
      route: 'Vendor', vendor: { ...flow('Received', 'PO-26-00002'), receivedDate: '2026-10-13' },
      vendorHistory: [{ ...archived, flow: { ...flow('Received', 'PO-26-00001'), receivedDate: '2026-10-05' } }],
    })
    expect(migrateReceiving(transit).ppc.vendor).toEqual(flow('Ordered', 'PO-26-00003'))
    expect(migrateReceiving(delayed).ppc.vendor).toEqual(flow('Ordered', 'PO-26-00004'))
    // A part delivered before inspection tracking has no lot to date it.
    expect(migrateReceiving(untracked).ppc.vendor).toEqual(flow('Received', 'PO-26-00005'))
    expect(migrateReceiving(ordered)).toBe(ordered)
    expect(migrateReceiving(reverted).ppc.vendor).toEqual(flow('Ordered', 'PO-26-00007'))

    // Planning now refuses Not ordered on a sent purchase order, so such a part must load as Ordered to stay saveable.
    const state = normalizeState({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press Machine', status: 'Active' }], parts: [received, transit, ordered, reverted] })
    expect(state.parts.map((item) => (item.ppc.vendor as { deliveryStatus: string }).deliveryStatus)).toEqual(['Received', 'Ordered', 'Ordered', 'Ordered'])
    // Untouched parts keep their object, and a second pass hands back the same workspace.
    expect(state.parts[2].ppc).toBe(ordered.ppc)
    expect(normalizeState(state)).toBe(state)
  })

  it('moves rework at a vendor to receiving: Delivered is Received on its India day, In transit is At vendor, Delayed stays Delayed', () => {
    // Stored statuses from before receiving are no ReturnStatus any more. 20:00 UTC on 12 Oct is 13 Oct in India.
    const batch = (id: string, status: string, extra = {}) => ({ id, lotId: 'l1', qty: 1, vendorCode: 'V1', poNumber: 'PO-26-00001', status, statusAt: '2026-10-12T20:00:00Z', confirmedAt: '2026-10-10T05:00:00Z', confirmedBy: 'PPC', ...extra }) as unknown as ReworkBatch
    const quality = (...reworks: ReworkBatch[]) => ({ revision: 4, lots: [], reworks, issues: [] })
    const vendor = { selectedVendorCodes: ['V1'], rfqSubject: '', rfqBody: '', quotes: [], winningVendorCode: 'V1', orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'Received' as const }
    const legacy = part('r', '5069', '5069-001-001', {
      ppc: { route: 'Vendor', vendor },
      quality: quality(batch('back', 'Delivered', { returnLotId: 'l2' }), batch('road', 'In transit'), batch('late', 'Delayed'), batch('dated', 'Delayed', { expectedDate: '2026-10-09' }), batch('there', 'At vendor', { expectedDate: '2026-10-30' })),
    })
    const migrated = migrateReceiving(legacy)
    expect(migrated.ppc).toBe(legacy.ppc)
    expect(migrated.quality?.reworks).toEqual([
      batch('back', 'Received', { returnLotId: 'l2', receivedDate: '2026-10-13' }),
      batch('road', 'At vendor'),
      // Due on the day it was marked Delayed, so it is Delayed from the next India day on.
      batch('late', 'At vendor', { expectedDate: '2026-10-13' }),
      batch('dated', 'At vendor', { expectedDate: '2026-10-09' }),
      batch('there', 'At vendor', { expectedDate: '2026-10-30' }),
    ])
    expect(migrated.quality?.reworks[4]).toBe(legacy.quality!.reworks[4])
    expect(migrateReceiving(migrated)).toBe(migrated)
    const current = part('c', '5069', '5069-001-002', { ppc: { route: 'Vendor', vendor }, quality: quality(batch('there', 'At vendor', { expectedDate: '2026-10-30' })) })
    expect(migrateReceiving(current)).toBe(current)

    const state = normalizeState({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press Machine', status: 'Active' }], parts: [legacy, current] })
    expect(state.parts[0].quality?.reworks.map((item) => item.status)).toEqual(['Received', 'At vendor', 'At vendor', 'At vendor', 'At vendor'])
    expect(state.parts[1].quality).toBe(current.quality)
    expect(normalizeState(state)).toBe(state)
  })

  it('refuses a write that leaves an open order out of step with its model part', () => {
    const before = normalizeState(legacy())
    const drifted = { ...before, parts: before.parts.map((item) => item.id === 'a' ? { ...item, quantity: 9 } : item) }
    expect(() => assertDesignInSync(before, drifted)).toThrow('5069-001-001 on 5069 · #1 is out of step with its model.')
    // A completed order keeps what it was built with.
    const completed = { ...before, machines: before.machines.map((order) => ({ ...order, status: 'Completed' as const })) }
    expect(() => assertDesignInSync(completed, { ...completed, parts: drifted.parts })).not.toThrow()
    // Only the Drive id may differ.
    const shared = { ...before, parts: before.parts.map((item) => item.id === 'a' ? { ...item, drawing: { ...item.drawing!, driveFileId: 'drive-2' } } : item) }
    expect(() => assertDesignInSync(before, shared)).not.toThrow()
  })
})
