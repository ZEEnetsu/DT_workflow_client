import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import {
  applyDelivery, applyReorder, assemblyCodeOf, assemblySummary, backfillDelivery, changeBuild, checkVerdict, confirmReturn, deliveryStage, effectiveDue, pieceLedger, qualityIncoming, qualityLock,
  qualityStatus, raiseIssue, recordVerdict, reworkDue, reworkStage, setReworkDates, setReworkStatus, settledReturnKeys, settleIssues, startReorder, verdictNotices, type PieceLedger, type VerdictCounts,
} from '../../src/modules/workflow/application/quality.js'
import { emptyState, validatePlanning, type AttachmentRecord, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const PPC = { id: 'u-ppc', name: 'Priya PPC' }, QA = { id: 'u-qa', name: 'Quentin Quality' }, ASM = { id: 'u-asm', name: 'Asha Assembly' }
const at = (minute: number) => new Date(Date.UTC(2026, 9, 12, 4, minute)).toISOString()
/** The day PPC expects reworked pieces back. */
const DUE = '2026-10-20'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z' }
const vendors = [{ code: 'V1', name: 'Apex' }, { code: 'V2', name: 'Blueforge' }]
const sentFlow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Request', rfqBody: 'Quote', rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' },
  quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }], winningVendorCode: 'V1', orderSentAt: '2026-10-02T00:00:00Z',
  orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', ...extra,
})
const part = (extra: Partial<PartRecord> = {}): PartRecord => ({
  id: 'p1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'High', quantity: 4,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing, revision: 3, ppc: { route: 'Vendor', vendor: sentFlow() }, ...extra,
})
const flowOf = (item: PartRecord) => item.ppc.vendor as VendorFlow
const withFlow = (item: PartRecord, changes: Partial<VendorFlow>): PartRecord => ({ ...item, ppc: { ...item.ppc, vendor: { ...flowOf(item), ...changes } } })
/** A PPC sheet save that moves the delivery status. */
const deliver = (item: PartRecord, status: VendorFlow['deliveryStatus'] = 'Received', reason = '') => applyDelivery(item, withFlow(item, { deliveryStatus: status }), PPC, at(1), reason)
const findingsFor = (counts: VerdictCounts) => ({
  ...(counts.rework ? { rework: { defects: ['Dimension'], remark: 'Bore oversize' } } : {}),
  ...(counts.reject ? { reject: { defects: ['Damage'], remark: 'Cracked flange' } } : {}),
})
const inspect = (item: PartRecord, lotId: string, counts: VerdictCounts, extra: { reason?: string } = {}) =>
  recordVerdict(item, lotId, { qualityRevision: item.quality?.revision ?? 0, counts, findings: findingsFor(counts), ...extra }, {}, QA, at(5))
const balanced = (item: PartRecord) => { const ledger = pieceLedger(item); expect(ledger.shortfall).toBe(0); return ledger }
const lots = (item: PartRecord) => item.quality?.lots ?? []
const photo = (id: string): AttachmentRecord => ({ id, name: `${id}.jpg`, type: 'IMAGE', attachedAt: at(4) })

describe('piece ledger over a full lifecycle', () => {
  it('keeps every required piece in exactly one bucket from order to approval', () => {
    // Ordered: all four pieces are pending with the vendor.
    let current = part()
    expect(balanced(current)).toMatchObject({ required: 4, originalPending: 4 })
    expect(qualityStatus(current)).toBe('Locked')
    expect(qualityLock(current)).toEqual({ kind: 'awaiting-delivery', label: 'Awaiting receipt' })

    // PPC marks it Received: one lot of four for Quality.
    const delivered = deliver(current)
    current = delivered.part
    expect(delivered.created).toMatchObject({ round: 1, source: 'Delivery', qty: 4, vendorCode: 'V1', poNumber: 'PO-26-00001', orderRef: 'PO-26-00001', deliveredBy: 'Priya PPC' })
    expect(current.quality?.revision).toBe(1)
    expect(balanced(current)).toMatchObject({ awaiting: 4, originalPending: 0 })
    expect(qualityStatus(current)).toBe('To inspect')
    const lot1 = delivered.created!.id

    // Quality: 2 OK, 1 rework, 1 reject.
    const inspected = inspect(current, lot1, { ok: 2, rework: 1, reject: 1 })
    current = inspected.part
    expect(inspected.changes[0]).toEqual({ field: 'Inspection · Lot 1 (Delivery)', before: '', after: 'OK 2 · Rework 1 · Reject 1' })
    expect(inspected).toMatchObject({ okDelta: 2, returned: 2, changed: true })
    expect(lots(current)[0].finalizedAt).toBeUndefined()
    expect(lots(current)[0].verdict).toMatchObject({ by: 'Quentin Quality', byId: 'u-qa', drawingId: 'pdf-1' })
    expect(balanced(current)).toMatchObject({ ok: 2, reworkToConfirm: 1, rejectToConfirm: 1 })
    expect(qualityStatus(current)).toBe('Awaiting PPC')

    // PPC confirms: rework goes back to the same vendor and PO, the reject starts a fresh order cycle.
    const confirmed = confirmReturn(current, lot1, { qualityRevision: current.quality!.revision, expectedDate: DUE }, PPC, at(10))
    current = confirmed.part
    expect(confirmed.reorder).toBe('archived')
    expect(confirmed.rework).toMatchObject({ qty: 1, vendorCode: 'V1', poNumber: 'PO-26-00001', status: 'At vendor', expectedDate: DUE, lotId: lot1 })
    expect(confirmed.changes[0]).toEqual({ field: 'Quality return', before: 'Rework 1 · Reject 1 (Round 1)', after: '1 at vendor for rework · expected back 20 Oct · 1 re-ordered' })
    expect(lots(current)[0].finalizedAt).toBe(at(10))
    expect(current.revision).toBe(4)
    expect(current.ppc.vendorHistory).toMatchObject([{ reason: 'Quality reject', archivedBy: 'Priya PPC', flow: { poNumber: 'PO-26-00001', deliveryStatus: 'Received' } }])
    expect(flowOf(current)).toMatchObject({ deliveryStatus: 'Not ordered', selectedVendorCodes: [], quotes: [], orderQty: 1, reorder: { lotIds: [lot1], startedBy: 'Priya PPC' } })
    expect(flowOf(current).poNumber).toBeUndefined()
    expect(balanced(current)).toMatchObject({ ok: 2, atVendor: 1, reordered: 1, reworkToConfirm: 0, rejectToConfirm: 0, originalPending: 0 })
    expect(qualityStatus(current)).toBe('In rework')

    // The rework comes back: a new lot for Quality, same vendor and PO.
    const reworkId = confirmed.rework!.id
    current = setReworkDates(current, reworkId, { qualityRevision: current.quality!.revision, revisedDate: '2026-10-22' }).part
    balanced(current)
    const returned = setReworkStatus(current, reworkId, { qualityRevision: current.quality!.revision, status: 'Received' }, PPC, at(12))
    current = returned.part
    expect(returned.created).toMatchObject({ round: 2, source: 'Rework return', qty: 1, vendorCode: 'V1', poNumber: 'PO-26-00001', reworkId })
    expect(current.quality?.reworks[0]).toMatchObject({ status: 'Received', receivedDate: '2026-10-12', expectedDate: DUE, revisedDate: '2026-10-22', returnLotId: returned.created!.id })
    expect(balanced(current)).toMatchObject({ awaiting: 1, atVendor: 0 })
    current = inspect(current, returned.created!.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(lots(current)[1].finalizedAt).toBeTruthy()
    expect(balanced(current)).toMatchObject({ ok: 3, reordered: 1 })
    expect(qualityStatus(current)).toBe('Re-ordered')

    // Assembly sends one approved piece back.
    const raised = raiseIssue(current, { qualityRevision: current.quality!.revision, pieces: 1, remark: 'Burr on the edge' }, ASM, at(13))
    current = raised.part
    expect(raised.lot).toMatchObject({ round: 3, source: 'Assembly issue', qty: 1, vendorCode: 'V1', issueId: raised.issue.id })
    expect(raised.issue).toMatchObject({ pieces: 1, raisedBy: 'Asha Assembly', lotId: raised.lot.id })
    expect(balanced(current)).toMatchObject({ ok: 2, awaiting: 1 })

    // The replacement order is placed and received.
    current = withFlow(current, { selectedVendorCodes: ['V2'], rfqSentTo: { V2: '2026-10-12T00:00:00Z' }, rfqSentAt: '2026-10-12T00:00:00Z', quotes: [{ vendorCode: 'V2', price: '90', expectedDate: '2026-10-25' }], winningVendorCode: 'V2', orderSentAt: '2026-10-12T05:00:00Z', poNumber: 'PO-26-00002', deliveryStatus: 'Ordered' })
    balanced(current)
    const replacement = deliver(current)
    current = replacement.part
    expect(replacement.created).toMatchObject({ round: 4, source: 'Replacement', qty: 1, vendorCode: 'V2', orderRef: 'PO-26-00002' })
    expect(balanced(current)).toMatchObject({ awaiting: 2, reordered: 0 })

    // Both lots pass: every piece is OK and the issue settles.
    current = inspect(current, raised.lot.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(current.quality?.issues[0].resolvedAt).toBeUndefined()
    current = inspect(current, replacement.created!.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(balanced(current)).toEqual({ required: 4, ok: 4, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0 })
    expect(qualityStatus(current)).toBe('Approved')
    expect(current.quality?.issues[0].resolvedAt).toBe(at(5))
  })
})

describe('verdict rules', () => {
  const delivered = deliver(part())
  const lotId = delivered.created!.id
  const base = delivered.part
  const attempt = (input: Partial<Parameters<typeof checkVerdict>[2]>, photos: { rework?: number; reject?: number } = {}, item = base) =>
    () => checkVerdict(item, lotId, { qualityRevision: item.quality!.revision, counts: { ok: 4, rework: 0, reject: 0 }, findings: {}, ...input }, photos)

  it('requires whole counts that add up to the lot and a finding exactly when pieces are returned', () => {
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 0 } })).toThrow(/add up to the 4 pcs/)
    expect(attempt({ counts: { ok: 5, rework: -1, reject: 0 } })).toThrow(/whole numbers/)
    expect(attempt({ counts: { ok: 2.5, rework: 1.5, reject: 0 } })).toThrow(/whole numbers/)
    expect(attempt({ counts: { ok: 3, rework: 1, reject: 0 } })).toThrow(/Rework pieces need/)
    expect(attempt({ findings: { reject: { defects: ['Damage'], remark: 'x' } } })).toThrow(/remove its finding/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: [], remark: 'x' } } })).toThrow(/defect categories/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage', 'Damage'], remark: 'x' } } })).toThrow(/different defect/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Rust'], remark: 'x' } } })).toThrow(/defect categories/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: '   ' } } })).toThrow(/remark/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'x'.repeat(1001) } } })).toThrow(/remark/)
    expect(attempt({ counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage', 'Dimension', 'Surface finish', 'Hardening', 'Material', 'Missing feature', 'Other'], remark: 'all' } } })).not.toThrow()
  })

  it('checks photos, revision and lot', () => {
    const reject = { counts: { ok: 3, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked' } } }
    expect(attempt(reject, { reject: 6 })).not.toThrow()
    expect(attempt(reject, { reject: 7 })).toThrow(/at most 6 photos/)
    expect(attempt(reject, { rework: 1 })).toThrow(/Rework photos need a Rework finding/)
    expect(attempt({ ...reject, findings: { reject: { ...reject.findings.reject, keepPhotoIds: ['unknown'] } } })).toThrow(/kept Reject photo/)
    expect(attempt({ qualityRevision: 0 })).toThrow(/changed after you opened it/)
    expect(() => checkVerdict(base, 'missing', { qualityRevision: 1, counts: { ok: 4, rework: 0, reject: 0 }, findings: {} })).toThrow(/lot not found/)
  })

  it('locks approved pieces and needs a reason to change a saved verdict', () => {
    const first = recordVerdict(base, lotId, { qualityRevision: 1, counts: { ok: 2, rework: 2, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize' } } }, { rework: [photo('a'), photo('b')] }, QA, at(5)).part
    const edit = (input: Partial<Parameters<typeof checkVerdict>[2]>) => () => checkVerdict(first, lotId, { qualityRevision: 2, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize' } }, ...input })
    expect(edit({})).toThrow(/Enter a reason/)
    expect(edit({ reason: 'Recounted', counts: { ok: 1, rework: 3, reject: 0 } })).toThrow(/OK cannot go below 2/)
    expect(edit({ reason: 'Recounted' })).not.toThrow()
    const edited = recordVerdict(first, lotId, { qualityRevision: 2, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize', keepPhotoIds: ['b'] } }, reason: 'Recounted' }, { rework: [photo('c')] }, QA, at(6))
    expect(edited.changes[0]).toEqual({ field: 'Inspection · Lot 1 (Delivery)', before: 'OK 2 · Rework 2 · Reject 0', after: 'OK 3 · Rework 1 · Reject 0' })
    expect(edited.changes[1]).toEqual({ field: 'Lot 1 (Delivery) · Rework finding', before: 'Dimension · Oversize · 2 photos', after: 'Dimension · Oversize · 2 photos · photos changed' })
    expect(edited.okDelta).toBe(1)
    expect(lots(edited.part)[0].verdict?.findings.rework?.photos.map((item) => item.id)).toEqual(['b', 'c'])
    // Saving the same verdict again changes nothing.
    const again = recordVerdict(edited.part, lotId, { qualityRevision: 3, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize', keepPhotoIds: ['b', 'c'] } }, reason: 'Same' }, {}, QA, at(7))
    expect(again.changed).toBe(false); expect(again.part).toBe(edited.part)
  })

  it('keeps a stored remark that comes back exactly as it was shown', () => {
    const remark = 'Burr on bore, see https://intranet.example/spec/123 sec 4'
    const shown = (text: string) => text.replace(/https?:\/\/\S+/g, '[File link withheld]')
    const first = recordVerdict(base, lotId, { qualityRevision: 1, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark } } }, {}, QA, at(5)).part
    const edit = (defects: string[], text: string) => recordVerdict(first, lotId, { qualityRevision: 2, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects, remark: text, keepPhotoIds: [] } }, reason: 'Also rough' }, {}, QA, at(6), { shown })
    expect(edit(['Dimension'], shown(remark)).changed).toBe(false)
    const edited = edit(['Dimension', 'Surface finish'], shown(remark))
    expect(lots(edited.part)[0].verdict?.findings.rework?.remark).toBe(remark)
    expect(edited.changes[1]).toEqual({ field: 'Lot 1 (Delivery) · Rework finding', before: `Dimension · ${remark}`, after: `Dimension, Surface finish · ${remark}` })
    // A rewritten remark replaces the stored one.
    expect(lots(edit(['Dimension'], 'Burr removed on the bench').part)[0].verdict?.findings.rework?.remark).toBe('Burr removed on the bench')
  })

  it('finalizes a clean lot at once, and a confirmed lot can no longer change', () => {
    const clean = inspect(base, lotId, { ok: 4, rework: 0, reject: 0 })
    expect(lots(clean.part)[0]).toMatchObject({ finalizedAt: at(5), finalizedBy: 'Quentin Quality' })
    expect(() => inspect(clean.part, lotId, { ok: 4, rework: 0, reject: 0 }, { reason: 'Again' })).toThrow(/already finalized/)
    const returned = inspect(base, lotId, { ok: 3, rework: 1, reject: 0 }).part
    const confirmed = confirmReturn(returned, lotId, { qualityRevision: returned.quality!.revision, expectedDate: DUE }, PPC, at(9)).part
    expect(() => inspect(confirmed, lotId, { ok: 4, rework: 0, reject: 0 }, { reason: 'Fixed' })).toThrow(/already finalized/)
    expect(() => confirmReturn(confirmed, lotId, { qualityRevision: confirmed.quality!.revision, expectedDate: DUE }, PPC, at(9))).toThrow(/already confirmed/)
    expect(() => confirmReturn(base, lotId, { qualityRevision: 1, expectedDate: DUE }, PPC, at(9))).toThrow(/not inspected/)
  })
})

describe('receiving from the PPC sheet', () => {
  it('withdraws an uninspected lot when Received is undone, and refuses once Quality inspected it', () => {
    const delivered = deliver(part())
    const undone = deliver(delivered.part, 'Ordered', 'Marked by mistake')
    expect(undone.voided).toMatchObject({ id: delivered.created!.id, voidedBy: 'Priya PPC', voidReason: 'Marked by mistake' })
    expect(balanced(undone.part)).toMatchObject({ awaiting: 0, originalPending: 4 })
    expect(qualityStatus(undone.part)).toBe('Locked')
    expect(undone.part.quality?.revision).toBe(2)
    // Received again: a fresh lot that reuses the first round number.
    const again = deliver(undone.part)
    expect(again.created).toMatchObject({ round: 1, qty: 4 })
    const inspected = inspect(again.part, again.created!.id, { ok: 4, rework: 0, reject: 0 }).part
    expect(() => deliver(inspected, 'Ordered', 'Wrong status')).toThrow(/already inspected these pieces/)
    // Other saves leave quality untouched.
    expect(applyDelivery(inspected, withFlow(inspected, { rfqBody: 'Edited' }), PPC, at(2)).part.quality).toBe(inspected.quality)
  })

  it('creates a lot for parts received before inspection tracking, once', () => {
    const legacy = part({ ppc: { route: 'Vendor', vendor: sentFlow({ deliveryStatus: 'Received' }) } })
    const filled = backfillDelivery(legacy, { id: 'u', name: 'System' }, at(0))
    expect(lots(filled.part)).toMatchObject([{ source: 'Delivery', qty: 4, deliveredBy: 'System' }])
    expect(filled.changes[0]).toEqual({ field: 'Inspection · Lot 1 (Delivery)', before: '', after: '4 pcs received before inspection tracking' })
    expect(backfillDelivery(filled.part, { id: 'u', name: 'System' }, at(1))).toEqual({ part: filled.part, changes: [] })
    expect(backfillDelivery(part(), { id: 'u', name: 'System' }, at(1)).changes).toEqual([])
  })

  it('labels locked parts by why they are locked', () => {
    expect(qualityLock(part({ ppc: { route: 'Unassigned' } }))).toEqual({ kind: 'not-ordered', label: 'Not ordered yet' })
    expect(qualityLock(part({ ppc: { route: 'Vendor', vendor: sentFlow({ deliveryStatus: 'Not ordered', orderSentAt: undefined, poNumber: undefined }) } }))).toEqual({ kind: 'not-ordered', label: 'Not ordered yet' })
    for (const status of ['Ordered', 'Received'] as const) expect(qualityLock(withFlow(part(), { deliveryStatus: status }))).toEqual({ kind: 'awaiting-delivery', label: 'Awaiting receipt' })
    expect(qualityLock(part({ ppc: { route: 'In-house', material: { status: 'Received' } } }))).toEqual({ kind: 'in-house', label: 'In-house · awaiting machining' })
    expect(balanced(part({ ppc: { route: 'In-house' } }))).toMatchObject({ originalPending: 4 })
  })

  it('tells Quality how far the next pieces are, with the due day once the order is out', () => {
    expect(qualityIncoming(part({ ppc: { route: 'Unassigned' } }))).toEqual({ stage: 'Not planned' })
    expect(qualityIncoming(part({ ppc: { route: 'In-house' } }))).toEqual({ stage: 'In-house' })
    const unsent = { orderSentAt: undefined, poNumber: undefined, deliveryStatus: 'Not ordered' as const }
    expect(qualityIncoming(withFlow(part(), { ...unsent, winningVendorCode: undefined, rfqSentAt: undefined, rfqSentTo: {} }))).toEqual({ stage: 'Needs vendor' })
    expect(qualityIncoming(withFlow(part(), { ...unsent, winningVendorCode: undefined }))).toEqual({ stage: 'RFQ sent' })
    expect(qualityIncoming(withFlow(part(), unsent))).toEqual({ stage: 'PO to send' })
    // Ordered until the end of the due day, Delayed from the next India day; a revised day moves it.
    expect(qualityIncoming(part(), '2026-10-20')).toEqual({ stage: 'Ordered', due: '2026-10-20' })
    expect(qualityIncoming(part(), '2026-10-21')).toEqual({ stage: 'Delayed', due: '2026-10-20' })
    expect(qualityIncoming(withFlow(part(), { revisedDate: '2026-10-28' }), '2026-10-21')).toEqual({ stage: 'Ordered', due: '2026-10-28' })
    // A winner without a usable date still shows the stage.
    expect(qualityIncoming(withFlow(part(), { quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '' }] }), '2026-12-01')).toEqual({ stage: 'Ordered' })
    // Received: nothing more is coming, and an in-house part that reached Quality is not "coming" either.
    expect(qualityIncoming(deliver(part()).part)).toBeUndefined()
    const inHouse = deliver(part()).part
    expect(qualityIncoming({ ...inHouse, ppc: { route: 'In-house' } })).toBeUndefined()
  })

  it('works out Delayed from the revised day, else the winning quote, and only for orders not received', () => {
    const flow = sentFlow()
    expect(effectiveDue(flow)).toBe('2026-10-20')
    expect(effectiveDue({ ...flow, revisedDate: '2026-10-27' })).toBe('2026-10-27')
    expect(effectiveDue({ ...flow, winningVendorCode: undefined })).toBeUndefined()
    expect(deliveryStage(flow, '2026-10-20')).toBe('Ordered')
    expect(deliveryStage(flow, '2026-10-21')).toBe('Delayed')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Partially received' }, '2026-10-20')).toBe('Partially received')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Partially received' }, '2026-10-21')).toBe('Delayed')
    expect(deliveryStage({ ...flow, revisedDate: '2026-10-27' }, '2026-10-21')).toBe('Ordered')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Received' }, '2026-11-30')).toBe('Received')
    expect(deliveryStage({ ...flow, deliveryStatus: 'Not ordered' }, '2026-11-30')).toBe('Not ordered')
  })
})

describe('re-orders', () => {
  const rejected = () => {
    const delivered = deliver(part())
    return { item: inspect(delivered.part, delivered.created!.id, { ok: 2, rework: 0, reject: 2 }).part, lotId: delivered.created!.id }
  }

  it('archives a received order and starts a fresh cycle for the rejected pieces plus the backlog', () => {
    const { item, lotId } = rejected()
    const withBacklog = { ...item, quality: { ...item.quality!, reorderBacklog: { qty: 1, lotIds: ['older'] } } }
    const result = applyReorder(withBacklog, 2, [lotId], PPC, at(20))
    expect(result.outcome).toBe('archived')
    expect(result.part.revision).toBe(item.revision! + 1)
    expect(flowOf(result.part)).toMatchObject({ orderQty: 3, deliveryStatus: 'Not ordered', reorder: { lotIds: ['older', lotId] } })
    expect(result.part.quality?.reorderBacklog).toBeUndefined()
    expect(result.part.quality?.revision).toBe(item.quality!.revision)
    expect(result.part.ppc.vendorHistory).toHaveLength(1)
  })

  it('grows an unsent replacement order', () => {
    const { item, lotId } = rejected()
    const fresh = applyReorder(item, 2, [lotId], PPC, at(20)).part
    const grown = applyReorder(fresh, 1, ['second'], PPC, at(21))
    expect(grown.outcome).toBe('merged')
    expect(flowOf(grown.part)).toMatchObject({ orderQty: 3, reorder: { lotIds: [lotId, 'second'] } })
    expect(grown.part.revision).toBe(fresh.revision! + 1)
    expect(grown.part.ppc.vendorHistory).toHaveLength(1)
  })

  it('queues rejects in the backlog while a replacement is with the vendor', () => {
    const { item, lotId } = rejected()
    let current = confirmReturn(item, lotId, { qualityRevision: item.quality!.revision, expectedDate: DUE }, PPC, at(20)).part
    current = withFlow(current, { selectedVendorCodes: ['V2'], rfqSentTo: { V2: at(21) }, rfqSentAt: at(21) })
    const queued = applyReorder(current, 1, ['late'], PPC, at(22))
    expect(queued.outcome).toBe('backlog')
    expect(queued.part.revision).toBe(current.revision)
    expect(queued.part.ppc).toBe(current.ppc)
    expect(queued.part.quality?.reorderBacklog).toEqual({ qty: 1, lotIds: ['late'] })
    expect(pieceLedger(queued.part).reordered).toBe(3)
  })

  it('re-orders the backlog once the replacement is received, end to end', () => {
    const delivered = deliver(part())
    const lot1 = delivered.created!.id
    let current = inspect(delivered.part, lot1, { ok: 2, rework: 1, reject: 1 }).part
    const confirmed = confirmReturn(current, lot1, { qualityRevision: current.quality!.revision, expectedDate: DUE }, PPC, at(10))
    current = confirmed.part
    // The replacement (1 pc) is ordered from V2 and is on its way.
    current = withFlow(current, { selectedVendorCodes: ['V2'], rfqSentTo: { V2: at(11) }, rfqSentAt: at(11), quotes: [{ vendorCode: 'V2', price: '80', expectedDate: '' }], winningVendorCode: 'V2', orderSentAt: at(12), poNumber: 'PO-26-00009', deliveryStatus: 'Ordered' })
    // Meanwhile the rework comes back and is rejected: it waits in the backlog.
    const back = setReworkStatus(current, confirmed.rework!.id, { qualityRevision: current.quality!.revision, status: 'Received' }, PPC, at(13))
    current = inspect(back.part, back.created!.id, { ok: 0, rework: 0, reject: 1 }).part
    const queued = confirmReturn(current, back.created!.id, { qualityRevision: current.quality!.revision, expectedDate: DUE }, PPC, at(14))
    expect(queued.reorder).toBe('backlog')
    current = queued.part
    expect(current.quality?.reorderBacklog).toEqual({ qty: 1, lotIds: [back.created!.id] })
    expect(balanced(current)).toMatchObject({ ok: 2, reordered: 2 })
    expect(() => startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! }, PPC, at(15))).toThrow(/Wait until the current order is received/)
    // The replacement arrives and passes; the backlog is all that is left.
    const replacement = deliver(current)
    current = inspect(replacement.part, replacement.created!.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(balanced(current)).toMatchObject({ ok: 3, reordered: 1 })
    expect(qualityStatus(current)).toBe('Re-ordered')
    expect(() => startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! - 1 }, PPC, at(16))).toThrow(/changed after you opened it/)
    const started = startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! }, PPC, at(16))
    expect(started.outcome).toBe('archived')
    expect(flowOf(started.part)).toMatchObject({ orderQty: 1, deliveryStatus: 'Not ordered', reorder: { lotIds: [back.created!.id] } })
    expect(started.part.ppc.vendorHistory).toMatchObject([{ reason: 'Quality reject', flow: { poNumber: 'PO-26-00001' } }, { reason: 'Quality reject', flow: { poNumber: 'PO-26-00009' } }])
    expect(started.part.quality?.reorderBacklog).toBeUndefined()
    expect(started.part.quality?.revision).toBe(current.quality!.revision + 1)
    expect(started.part.revision).toBe(current.revision! + 1)
    expect(balanced(started.part)).toMatchObject({ ok: 3, reordered: 1 })
  })

  it('re-orders the shortfall after the Designer raises the quantity', () => {
    const delivered = deliver(part())
    let current = inspect(delivered.part, delivered.created!.id, { ok: 4, rework: 0, reject: 0 }).part
    expect(qualityStatus(current)).toBe('Approved')
    expect(() => startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! }, PPC, at(30))).toThrow(/Nothing is waiting/)
    current = { ...current, quantity: 6 }
    expect(pieceLedger(current).shortfall).toBe(2)
    expect(qualityStatus(current)).toBe('Partial')
    const started = startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! }, PPC, at(30))
    expect(flowOf(started.part).orderQty).toBe(2)
    // The archived order keeps the 4 pieces it delivered (an order sent before quantities were kept: from its lot), not the part's new 6.
    expect(started.part.ppc.vendorHistory).toMatchObject([{ reason: 'Shortfall', flow: { poNumber: 'PO-26-00001', orderQty: 4 } }])
    expect(started.changes).toContainEqual({ field: 'Order quantity', before: '4', after: '2' })
    expect(balanced(started.part)).toMatchObject({ ok: 4, reordered: 2 })
    // A lowered quantity is never re-ordered.
    expect(pieceLedger({ ...current, quantity: 3 }).shortfall).toBe(-1)
  })

  it('keeps what the purchase order asked for when the Designer changes the quantity after it was sent', () => {
    // PO-26-00001 asked for 3; the Designer raised the part to 5 while it was on its way.
    const ordered = part({ quantity: 5, ppc: { route: 'Vendor', vendor: sentFlow({ orderQty: 3 }) } })
    const delivered = deliver(ordered)
    expect(delivered.created).toMatchObject({ source: 'Delivery', qty: 3 })
    let current = inspect(delivered.part, delivered.created!.id, { ok: 2, rework: 0, reject: 1 }).part
    expect(pieceLedger(current)).toMatchObject({ required: 5, ok: 2, rejectToConfirm: 1, shortfall: 2 })
    const confirmed = confirmReturn(current, delivered.created!.id, { qualityRevision: current.quality!.revision, expectedDate: DUE }, PPC, at(10))
    expect(confirmed.archived).toMatchObject({ flow: { poNumber: 'PO-26-00001', orderQty: 3 } })
    expect(confirmed.changes).toContainEqual({ field: 'Order quantity', before: '3', after: '1' })
    // The 2 pieces the vendor was never asked for stay short until PPC re-orders them.
    current = confirmed.part
    expect(pieceLedger(current)).toMatchObject({ ok: 2, reordered: 1, shortfall: 2 })
    const started = startReorder(current, { qualityRevision: current.quality!.revision, revision: current.revision! }, PPC, at(11))
    expect(started.outcome).toBe('merged')
    expect(balanced(started.part)).toMatchObject({ ok: 2, reordered: 3 })
  })

  it('never grows a replacement whose email may already be with the vendor', () => {
    const { item, lotId } = rejected()
    const fresh = applyReorder(item, 2, [lotId], PPC, at(20)).part
    // A combined purchase order for the 2 pieces went out but its delivery is uncertain: the next reject waits.
    const queued = applyReorder(fresh, 1, ['second'], PPC, at(21), 'Quality reject', { mailPending: true })
    expect(queued.outcome).toBe('backlog')
    expect(queued.part.ppc).toBe(fresh.ppc)
    expect(queued.part.revision).toBe(fresh.revision)
    expect(queued.part.quality?.reorderBacklog).toEqual({ qty: 1, lotIds: ['second'] })
    // Start re-order waits for the mailbox review; once it found nothing was sent, the backlog joins the replacement.
    const ids = { qualityRevision: queued.part.quality!.revision, revision: queued.part.revision! }
    expect(() => startReorder(queued.part, ids, PPC, at(22), { mailPending: true })).toThrow(/may already have reached the vendor/)
    const merged = startReorder(queued.part, ids, PPC, at(22))
    expect(merged.outcome).toBe('merged')
    expect(flowOf(merged.part)).toMatchObject({ orderQty: 3, reorder: { lotIds: [lotId, 'second'] } })
    // A delivered order is archived as usual.
    const { item: delivered, lotId: lot } = rejected()
    expect(applyReorder(delivered, 2, [lot], PPC, at(23), 'Quality reject', { mailPending: true }).outcome).toBe('archived')
  })
})

describe('PPC confirmation', () => {
  it('writes readable audit rows and keeps the archived order with the quantity it covered', () => {
    const delivered = deliver(part())
    const lotId = delivered.created!.id
    const inspected = inspect(delivered.part, lotId, { ok: 2, rework: 1, reject: 1 }).part
    const confirmed = confirmReturn(inspected, lotId, { qualityRevision: inspected.quality!.revision, expectedDate: DUE }, PPC, at(10))
    expect(confirmed.changes).toEqual([
      { field: 'Quality return', before: 'Rework 1 · Reject 1 (Round 1)', after: '1 at vendor for rework · expected back 20 Oct · 1 re-ordered' },
      { field: 'Purchase order', before: 'PO-26-00001 · Received', after: 'Archived (Quality reject) · new order cycle' },
      { field: 'Order quantity', before: '4', after: '1' },
    ])
    expect(confirmed.archived).toMatchObject({ flow: { poNumber: 'PO-26-00001', orderQty: 4 }, archivedBy: 'Priya PPC' })
    expect(confirmed.part.ppc.vendorHistory).toEqual([confirmed.archived])
    // A sheet save before the re-order is sent keeps the history and the fresh flow's quantity.
    const fresh = flowOf(confirmed.part)
    const saved = validatePlanning(confirmed.part, { ...confirmed.part, ppc: { route: 'Vendor', vendor: { ...fresh, selectedVendorCodes: ['V2'] } } }, vendors)
    expect(saved.ppc.vendorHistory).toEqual([confirmed.archived])
    expect(saved.ppc.vendor).toMatchObject({ selectedVendorCodes: ['V2'], orderQty: 1, deliveryStatus: 'Not ordered' })
    // Only rework: the order is untouched.
    const reworkOnly = inspect(delivered.part, lotId, { ok: 3, rework: 1, reject: 0 }).part
    const atVendor = confirmReturn(reworkOnly, lotId, { qualityRevision: reworkOnly.quality!.revision, expectedDate: DUE }, PPC, at(10))
    expect(atVendor.changes).toEqual([{ field: 'Quality return', before: 'Rework 1 (Round 1)', after: '1 at vendor for rework · expected back 20 Oct' }])
    expect(atVendor.part.ppc).toBe(reworkOnly.ppc)
    expect(atVendor.part.revision).toBe(reworkOnly.revision)
  })

  it('confirms only returned pieces', () => {
    const delivered = deliver(part())
    const lotId = delivered.created!.id
    const clean = inspect(delivered.part, lotId, { ok: 4, rework: 0, reject: 0 }).part
    expect(() => confirmReturn(clean, lotId, { qualityRevision: clean.quality!.revision, expectedDate: DUE }, PPC, at(9))).toThrow(/nothing to confirm/)
    const returned = inspect(delivered.part, lotId, { ok: 3, rework: 0, reject: 1 }).part
    expect(() => confirmReturn(returned, lotId, { qualityRevision: returned.quality!.revision - 1, expectedDate: DUE }, PPC, at(9))).toThrow(/changed after you opened it/)
    expect(() => confirmReturn(returned, 'other', { qualityRevision: returned.quality!.revision, expectedDate: DUE }, PPC, at(9))).toThrow(/lot not found/)
    const unrouted = { ...returned, ppc: { route: 'Unassigned' } }
    expect(() => confirmReturn(unrouted, lotId, { qualityRevision: returned.quality!.revision, expectedDate: DUE }, PPC, at(9))).toThrow(/nowhere to go/)
  })

  it('sends in-house rework and rejects back to machining, and their return to Quality', () => {
    const delivered = deliver(part())
    const lotId = delivered.created!.id
    const returned = inspect(delivered.part, lotId, { ok: 1, rework: 2, reject: 1 }).part
    const inHouse = { ...returned, ppc: { route: 'In-house' } }
    // The day the shop floor will have the pieces machined again is required, even for rejects alone.
    const rejectOnly = { ...inspect(delivered.part, lotId, { ok: 3, rework: 0, reject: 1 }).part, ppc: { route: 'In-house' } }
    expect(() => confirmReturn(rejectOnly, lotId, { qualityRevision: rejectOnly.quality!.revision }, PPC, at(9))).toThrow(/machined again/)
    const confirmed = confirmReturn(inHouse, lotId, { qualityRevision: inHouse.quality!.revision, expectedDate: DUE }, PPC, at(9))
    expect(confirmed.part.quality!.reworks).toMatchObject([{ qty: 2, inHouse: true, status: 'At vendor', expectedDate: DUE }, { qty: 1, inHouse: true, remake: true }])
    expect(confirmed.part.ppc).toBe(inHouse.ppc)
    expect(confirmed.changes[0].after).toBe('2 back to machining for rework · 1 to machine again · due 20 Oct')
    expect(pieceLedger(confirmed.part)).toMatchObject({ ok: 1, atVendor: 3, reordered: 0, shortfall: 0 })
    const remake = confirmed.part.quality!.reworks[1]
    const back = setReworkStatus(confirmed.part, remake.id, { qualityRevision: confirmed.part.quality!.revision, status: 'Received' }, PPC, at(10))
    expect(back.created).toMatchObject({ source: 'Rework return', qty: 1 })
  })

  it('closes the machine\'s returns notices only when nothing is left to confirm', () => {
    const machine = (parts: PartRecord[]): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }], vendors, parts })
    const first = deliver(part())
    const a = inspect(first.part, first.created!.id, { ok: 3, rework: 0, reject: 1 }).part
    const second = deliver(part({ id: 'p2', partNo: '5069-001-002' }))
    const b = inspect(second.part, second.created!.id, { ok: 3, rework: 1, reject: 0 }).part
    const now = new Date('2026-10-14T06:00:00Z')
    const doneA = confirmReturn(a, first.created!.id, { qualityRevision: a.quality!.revision, expectedDate: DUE }, PPC, now.toISOString()).part
    expect(settledReturnKeys(machine([doneA, b]), '5069', now)).toEqual([])
    const doneB = confirmReturn(b, second.created!.id, { qualityRevision: b.quality!.revision, expectedDate: DUE }, PPC, now.toISOString()).part
    // The verdicts were given on 12 Oct; PPC confirmed on 14 Oct.
    expect(settledReturnKeys(machine([doneA, doneB]), '5069', now)).toEqual(['quality-return:5069:2026-10-12', 'quality-return:5069:2026-10-14'])
  })
})

describe('rework tracking', () => {
  const atVendor = () => {
    const delivered = deliver(part())
    const lotId = delivered.created!.id
    const inspected = inspect(delivered.part, lotId, { ok: 3, rework: 1, reject: 0 }).part
    const confirmed = confirmReturn(inspected, lotId, { qualityRevision: inspected.quality!.revision, expectedDate: DUE }, PPC, at(10))
    return { id: confirmed.rework!.id, current: confirmed.part, inspected, lotId }
  }

  it('needs the day reworked pieces are expected back when PPC confirms them', () => {
    const { inspected, lotId } = atVendor()
    const confirm = (expectedDate?: string) => confirmReturn(inspected, lotId, { qualityRevision: inspected.quality!.revision, expectedDate }, PPC, at(10))
    expect(() => confirm()).toThrow(/expected back/)
    expect(() => confirm('  ')).toThrow(/expected back/)
    expect(() => confirm('2026-02-30')).toThrow(/Expected return date is invalid/)
    // Rejects alone are re-ordered, so they need no return day.
    const delivered = deliver(part())
    const rejectOnly = inspect(delivered.part, delivered.created!.id, { ok: 3, rework: 0, reject: 1 }).part
    expect(confirmReturn(rejectOnly, delivered.created!.id, { qualityRevision: rejectOnly.quality!.revision }, PPC, at(10)).rework).toBeUndefined()
  })

  it('keeps return days PPC sets or changes out of the past, and leaves a recorded past day alone', () => {
    const { inspected, lotId, id, current } = atVendor()
    // The request is made on 21 Oct 2026, India time.
    const now = new Date('2026-10-21T06:00:00Z')
    const confirm = (expectedDate: string) => confirmReturn(inspected, lotId, { qualityRevision: inspected.quality!.revision, expectedDate }, PPC, at(10), { dueFrom: now })
    expect(() => confirm('2026-10-20')).toThrow('Expected return date cannot be in the past.')
    expect(confirm('2026-10-21').rework).toMatchObject({ expectedDate: '2026-10-21' })
    // The recorded expected day (20 Oct) has passed: a revised day may still follow, but not a past one.
    const dates = (input: { expectedDate?: string; revisedDate?: string; reason?: string }) => setReworkDates(current, id, { qualityRevision: current.quality!.revision, ...input }, { dueFrom: now })
    expect(() => dates({ revisedDate: '2026-10-19' })).toThrow('Revised date cannot be in the past.')
    expect(dates({ revisedDate: '2026-10-30' }).part.quality?.reworks[0]).toMatchObject({ expectedDate: DUE, revisedDate: '2026-10-30' })
    expect(() => dates({ expectedDate: '2026-10-19', reason: 'Vendor moved it' })).toThrow('Expected return date cannot be in the past.')
  })

  it('is Received on the India day PPC marks it, needs a reason to go back, and withdraws an uninspected return', () => {
    const start = atVendor()
    const { id } = start
    let current = start.current
    const move = (status: string, reason?: string, when = at(11)) => setReworkStatus(current, id, { qualityRevision: current.quality!.revision, status, reason }, PPC, when)
    expect(() => move('At vendor')).toThrow(/already At vendor/)
    expect(() => move('Delayed')).toThrow(/Choose At vendor or Received/)
    expect(() => move('In transit')).toThrow(/Choose At vendor or Received/)
    // 20:00 UTC on 12 Oct is 13 Oct in India.
    const back = move('Received', undefined, '2026-10-12T20:00:00.000Z')
    current = back.part
    expect(current.quality?.reworks[0]).toMatchObject({ status: 'Received', receivedDate: '2026-10-13', expectedDate: DUE, returnLotId: back.created!.id })
    expect(() => move('At vendor')).toThrow(/Enter a reason/)
    const undone = move('At vendor', 'Vendor recalled it')
    expect(undone.voided).toMatchObject({ id: back.created!.id, voidReason: 'Vendor recalled it' })
    expect(undone.changes).toEqual([{ field: 'Rework · 1 pc', before: 'Received', after: 'At vendor' }])
    expect(undone.part.quality?.reworks[0]).not.toHaveProperty('returnLotId')
    expect(undone.part.quality?.reworks[0]).not.toHaveProperty('receivedDate')
    expect(balanced(undone.part)).toMatchObject({ atVendor: 1, awaiting: 0 })
    current = undone.part
    const again = move('Received')
    current = inspect(again.part, again.created!.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(() => move('At vendor', 'Oops')).toThrow(/already inspected the returned pieces/)
    expect(qualityStatus(current)).toBe('Approved')
  })

  it('works out Delayed from the revised day, else the expected day', () => {
    const batch = { status: 'At vendor' as const, expectedDate: DUE }
    expect(reworkDue(batch)).toBe(DUE)
    expect(reworkStage(batch, '2026-10-20')).toBe('At vendor')
    expect(reworkStage(batch, '2026-10-21')).toBe('Delayed')
    expect(reworkDue({ ...batch, revisedDate: '2026-10-25' })).toBe('2026-10-25')
    expect(reworkStage({ ...batch, revisedDate: '2026-10-25' }, '2026-10-21')).toBe('At vendor')
    expect(reworkStage({ ...batch, status: 'Received' }, '2026-11-30')).toBe('Received')
    // Rework confirmed before return dates has no due day, so it is never Delayed.
    expect(reworkStage({ status: 'At vendor' }, '2026-11-30')).toBe('At vendor')
  })

  it('revises the return day, takes a first expected day without a reason, and needs one to change a recorded day', () => {
    const start = atVendor()
    const { id } = start
    let current = start.current
    const dates = (input: { expectedDate?: string; revisedDate?: string; reason?: string }, item = current) => setReworkDates(item, id, { qualityRevision: item.quality!.revision, ...input })
    // The vendor warns of a delay: a first revised day needs no reason, and the expected day stays.
    const revised = dates({ revisedDate: '2026-10-24' })
    expect(revised.changes).toEqual([{ field: 'Rework · 1 pc · Revised date', before: '', after: '2026-10-24' }])
    expect(revised.part.quality?.reworks[0]).toMatchObject({ expectedDate: DUE, revisedDate: '2026-10-24' })
    expect(revised.part.quality?.revision).toBe(current.quality!.revision + 1)
    current = revised.part
    expect(() => dates({ revisedDate: '2026-10-28' })).toThrow(/Enter a reason/)
    expect(() => dates({ expectedDate: '2026-10-19' })).toThrow(/Enter a reason/)
    expect(() => dates({ revisedDate: '2026-13-01', reason: 'Typo' })).toThrow(/Revised date is invalid/)
    expect(() => dates({ expectedDate: '', reason: 'Typo' })).toThrow(/expected back/)
    expect(() => setReworkDates(current, id, { qualityRevision: current.quality!.revision - 1, revisedDate: '2026-10-28', reason: 'Later' })).toThrow(/changed after you opened it/)
    expect(() => setReworkDates(current, 'missing', { qualityRevision: current.quality!.revision, revisedDate: '2026-10-28' })).toThrow(/Rework not found/)
    // The same days change nothing.
    const same = dates({ revisedDate: '2026-10-24' })
    expect(same.changes).toEqual([])
    expect(same.part).toBe(current)
    // A revised day equal to the expected one clears the revision, which needs a reason too.
    const cleared = dates({ revisedDate: DUE, reason: 'Vendor kept the date' })
    expect(cleared.changes).toEqual([{ field: 'Rework · 1 pc · Revised date', before: '2026-10-24', after: '' }])
    expect(cleared.part.quality?.reworks[0]).not.toHaveProperty('revisedDate')
    // Rework confirmed before return dates gets its first expected day without a reason.
    const legacy = { ...current, quality: { ...current.quality!, reworks: current.quality!.reworks.map(({ expectedDate: _expected, revisedDate: _revised, ...batch }) => batch) } }
    expect(() => dates({ revisedDate: '2026-10-24' }, legacy)).toThrow(/expected back/)
    const first = dates({ expectedDate: '2026-10-23' }, legacy)
    expect(first.changes).toEqual([{ field: 'Rework · 1 pc · Expected return', before: '', after: '2026-10-23' }])
    expect(first.part.quality?.reworks[0]).toMatchObject({ status: 'At vendor', expectedDate: '2026-10-23' })
    // Once the pieces are back the dates are final.
    const received = setReworkStatus(current, id, { qualityRevision: current.quality!.revision, status: 'Received' }, PPC, at(12)).part
    expect(() => dates({ revisedDate: '2026-10-30' }, received)).toThrow(/dates are final/)
  })
})

describe('planning saves around quality records', () => {
  it('locks the route once Quality has lots or re-ordered orders; a cancelled order frees it', () => {
    const delivered = deliver(part()).part
    expect(() => validatePlanning(delivered, { ...delivered, ppc: { route: 'In-house' } }, vendors)).toThrow(/inspection records/)
    const fresh = { ...sentFlow(), orderSentAt: undefined, poNumber: undefined, rfqSentTo: undefined, rfqSentAt: undefined, quotes: [], winningVendorCode: undefined, deliveryStatus: 'Not ordered' as const }
    const archived = part({ ppc: { route: 'Vendor', vendor: fresh, vendorHistory: [{ flow: sentFlow(), archivedAt: at(0), archivedBy: 'PPC', reason: 'Quality reject' }] } })
    expect(() => validatePlanning(archived, { ...archived, ppc: { route: 'Unassigned' } }, vendors)).toThrow(/was re-ordered/)
    // After the Director cancelled the order, PPC may start over on any route; the cancelled order stays in the history.
    const cancellation = { id: 'c1', kind: 'PO' as const, vendorCode: 'V1', reason: 'Vendor cannot hold the date', by: 'Director', byId: 'd' }
    const cancelled = part({ ppc: { route: 'Vendor', vendor: fresh, vendorHistory: [{ flow: sentFlow(), archivedAt: at(0), archivedBy: 'Director', reason: 'Cancelled', cancellation }] } })
    expect(validatePlanning(cancelled, { ...cancelled, ppc: { route: 'In-house' } }, vendors).ppc).toMatchObject({ route: 'In-house', vendorHistory: [{ reason: 'Cancelled', cancellation }] })
    const plain = part({ ppc: { route: 'Unassigned' } })
    expect(validatePlanning(plain, { ...plain, ppc: { route: 'In-house' } }, vendors).ppc.route).toBe('In-house')
  })

  it('keeps archived orders through PPC saves and rejects client-set re-order fields', () => {
    const delivered = deliver(part())
    const inspected = inspect(delivered.part, delivered.created!.id, { ok: 3, rework: 0, reject: 1 }).part
    const reordered = confirmReturn(inspected, delivered.created!.id, { qualityRevision: inspected.quality!.revision, expectedDate: DUE }, PPC, at(10)).part
    const history = reordered.ppc.vendorHistory
    const fresh = flowOf(reordered)
    const saved = validatePlanning(reordered, { ...reordered, ppc: { route: 'Vendor', vendor: { ...fresh, selectedVendorCodes: ['V2'] }, vendorHistory: [] } }, vendors)
    expect(saved.ppc.vendorHistory).toEqual(history)
    expect(saved.ppc.vendor).toMatchObject({ selectedVendorCodes: ['V2'], orderQty: 1, reorder: fresh.reorder })
    expect(saved.quality).toBe(reordered.quality)
    expect(() => validatePlanning(reordered, { ...reordered, ppc: { route: 'Vendor', vendor: { ...fresh, orderQty: 9 } } }, vendors)).toThrow(/orderQty is set only by Quality returns/)
    const { reorder: _dropped, ...withoutReorder } = fresh
    expect(() => validatePlanning(reordered, { ...reordered, ppc: { route: 'Vendor', vendor: withoutReorder } }, vendors)).toThrow(/reorder is set only by Quality returns/)
    const plain = part({ ppc: { route: 'Vendor', vendor: { selectedVendorCodes: [], rfqSubject: '', rfqBody: '', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' } } })
    expect(() => validatePlanning(plain, { ...plain, ppc: { route: 'Vendor', vendor: { ...flowOf(plain), orderQty: 1 } } }, vendors)).toThrow(/orderQty/)
    // A client cannot plant history on a part that has none.
    expect(validatePlanning(plain, { ...plain, ppc: { ...plain.ppc, vendorHistory: history } }, vendors).ppc.vendorHistory).toBeUndefined()
  })
})

describe('assembly issues and readiness', () => {
  const approved = (id: string, partNo: string, quantity = 1) => {
    const delivered = deliver(part({ id, partNo, quantity }))
    return inspect(delivered.part, delivered.created!.id, { ok: quantity, rework: 0, reject: 0 }).part
  }
  const state = (parts: PartRecord[], extra: Partial<WorkflowState> = {}): WorkflowState => normalizeState({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }], vendors, parts, ...extra })

  it('derives Collecting → Ready → In build (with an issue flag) → Completed', () => {
    expect(assemblyCodeOf('5069-012-003')).toBe('012')
    const a = approved('a', '5069-001-001', 2)
    const pending = deliver(part({ id: 'b', partNo: '5069-001-002', quantity: 1 }))
    const std = part({ id: 's', kind: 'STD', partNo: '5069-001-003', ppc: { route: 'Unassigned' } })
    const other = part({ id: 'o', partNo: '5069-002-001', ppc: { route: 'Unassigned' } })
    let world = state([a, pending.part, std, other])
    expect(assemblySummary(world, '5069', '001')).toMatchObject({ status: 'Collecting parts', kits: 0, free: 0, issue: false, parts: 2, partsOk: 1, pieces: 3, piecesOk: 2, assemblyName: 'Frame' })
    expect(() => changeBuild(world, '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(1))).toThrow(/every part approved/)

    const b = inspect(pending.part, pending.created!.id, { ok: 1, rework: 0, reject: 0 }).part
    const before = world
    world = state([a, b, std, other])
    expect(assemblySummary(world, '5069', '001')).toMatchObject({ status: 'Ready to build', kits: 1, free: 1, partsOk: 2 })
    const notices = verdictNotices(before, world, 'b', { okDelta: 1, returned: 0 }, new Date(at(5)))
    expect(notices.map((notice) => [notice.role, notice.type, notice.dedupeKey])).toEqual([
      ['assembly', 'parts-approved', 'parts-approved:5069:2026-10-12'],
      ['assembly', 'assembly-ready', 'assembly-ready:5069:001:2026-10-12'],
    ])

    expect(() => changeBuild(world, '5069', '001', 1, { action: 'start', revision: 1 }, ASM, at(6))).toThrow(/changed after you opened it/)
    const started = changeBuild(world, '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(6))
    expect(started.build).toMatchObject({ status: 'In build', startedBy: 'Asha Assembly', revision: 1 })
    expect(started.changes).toEqual([{ field: 'Build · 1-BP5069 · 5069-001 Frame', before: 'Ready to build', after: 'In build' }])
    world = { ...world, assemblyBuilds: started.assemblyBuilds }

    // An issue keeps the assembly In build, flagged, and blocks completion.
    const raised = raiseIssue(a, { qualityRevision: a.quality!.revision, pieces: 1, remark: 'Thread damaged' }, ASM, at(7))
    expect(() => raiseIssue(a, { qualityRevision: a.quality!.revision, pieces: 3, remark: 'x' }, ASM, at(7))).toThrow(/between 1 and 2/)
    expect(() => raiseIssue(a, { qualityRevision: a.quality!.revision, pieces: 1, remark: ' ' }, ASM, at(7))).toThrow(/remark/)
    world = state([raised.part, b, std, other], { assemblyBuilds: started.assemblyBuilds })
    expect(assemblySummary(world, '5069', '001')).toMatchObject({ status: 'In build', free: 0, short: 1, issue: true, serials: [{ issue: true, canComplete: false }] })
    expect(() => changeBuild(world, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(8))).toThrow(/Resolve the open part issues/)

    const fixed = inspect(raised.part, raised.lot.id, { ok: 1, rework: 0, reject: 0 }).part
    expect(fixed.quality?.issues[0].resolvedAt).toBeTruthy()
    world = state([fixed, b, std, other], { assemblyBuilds: started.assemblyBuilds })
    expect(assemblySummary(world, '5069', '001')).toMatchObject({ status: 'In build', kits: 1, short: 0, issue: false, serials: [{ issue: false, canComplete: true }] })
    const completed = changeBuild(world, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(9))
    expect(completed.build).toMatchObject({ status: 'Completed', completedBy: 'Asha Assembly', startedBy: 'Asha Assembly', revision: 2 })
    world = { ...world, assemblyBuilds: completed.assemblyBuilds }
    expect(assemblySummary(world, '5069', '001')).toMatchObject({ status: 'Completed', issue: false })
    expect(() => changeBuild(world, '5069', '001', 1, { action: 'complete', revision: 2 }, ASM, at(9))).toThrow(/Only an assembly in build/)
    expect(() => raiseIssue(fixed, { qualityRevision: fixed.quality!.revision, pieces: 1, remark: 'Late' }, ASM, at(10), { allCompleted: true })).toThrow(/completed/)
  })

  it('counts in-house and drawing-less MFG parts, so the assembly waits for them', () => {
    const a = approved('a', '5069-001-001')
    const inHouse = part({ id: 'h', partNo: '5069-001-002', quantity: 1, ppc: { route: 'In-house' } })
    expect(assemblySummary(state([a, inHouse]), '5069', '001')).toMatchObject({ status: 'Collecting parts', parts: 2, partsOk: 1 })
    const noDrawing = part({ id: 'n', partNo: '5069-001-003', quantity: 1, drawing: undefined, ppc: { route: 'Unassigned' } })
    expect(assemblySummary(state([a, noDrawing]), '5069', '001')).toMatchObject({ kits: 0, free: 0 })
  })

  it('settles open issues only once every piece is OK', () => {
    const a = approved('a', '5069-001-001', 2)
    const raised = raiseIssue(a, { qualityRevision: a.quality!.revision, pieces: 2, remark: 'Wrong finish' }, ASM, at(7)).part
    expect(settleIssues(raised, at(8))).toBe(raised)
    const partly = inspect(raised, lots(raised)[1].id, { ok: 1, rework: 1, reject: 0 }).part
    expect(partly.quality?.issues[0].resolvedAt).toBeUndefined()
    const lowered = { ...partly, quantity: 1 }
    expect(settleIssues(lowered, at(9)).quality?.issues[0].resolvedAt).toBe(at(9))
  })

  it('tells PPC about returns per machine and day', () => {
    const delivered = deliver(part())
    const inspected = inspect(delivered.part, delivered.created!.id, { ok: 3, rework: 0, reject: 1 })
    const notices = verdictNotices(state([delivered.part]), state([inspected.part]), 'p1', inspected, new Date(at(5)))
    expect(notices[0]).toMatchObject({ role: 'ppc', type: 'quality-return', link: '/ppc/quality-returns', dedupeKey: 'quality-return:5069:2026-10-12', body: expect.stringContaining('5069-001-001') })
    expect(notices.map((notice) => notice.type)).toEqual(['quality-return', 'parts-approved'])
    expect(verdictNotices(state([delivered.part]), state([inspected.part], { machines: [{ code: '5069', name: 'Bolt Press', status: 'Completed' }] }), 'p1', inspected, new Date(at(5)))).toEqual([])
  })
})
