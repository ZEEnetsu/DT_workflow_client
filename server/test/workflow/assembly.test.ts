import { afterEach, describe, expect, it } from 'vitest'
import { istDay } from '../../src/modules/notifications/domain/time.js'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { applyDelivery, assemblySummary, changeBuild, confirmReturn, raiseIssue, recordVerdict, setReworkStatus, settleIssues, settleQuantityChange, verdictNotices, type AssemblyIssueOptions, type DefectCategory, type PartQuality, type VerdictCounts } from '../../src/modules/workflow/application/quality.js'
import { assemblyBoard, assemblyBoardPart, assemblyView, projectAssemblies } from '../../src/modules/workflow/application/quality-views.js'
import { emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const PPC = { id: 'u-ppc', name: 'Priya PPC' }, QA = { id: 'u-qa', name: 'Quentin Quality' }, ASM = { id: 'u-asm', name: 'Asha Assembly' }
const at = (minute: number) => new Date(Date.UTC(2026, 9, 12, 4, minute)).toISOString()
const pdf = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: 'preview-drive' }
const picture = { id: 'img-1.png', name: 'plate.png', type: 'IMAGE' as const, attachedAt: '2026-10-01T00:00:00Z' }
const sentFlow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Request', rfqBody: 'Quote', rfqSentAt: '2026-10-01T00:00:00Z', rfqSentTo: { V1: '2026-10-01T00:00:00Z' },
  quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }], winningVendorCode: 'V1', orderSentAt: '2026-10-02T00:00:00Z',
  orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', ...extra,
})
const mfg = (id: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode: partNo.slice(0, 4), kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'High', quantity: 1,
  material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', drawnBy: '', drawing: pdf, revision: 1, ppc: { route: 'Vendor', vendor: sentFlow() }, ...extra,
})
const findingsFor = (counts: VerdictCounts) => ({
  ...(counts.rework ? { rework: { defects: ['Dimension'], remark: 'Bore oversize' } } : {}),
  ...(counts.reject ? { reject: { defects: ['Damage'], remark: 'Cracked flange' } } : {}),
})
/** Findings as stored on a verdict, with their photo lists. */
const storedFindings = (counts: VerdictCounts) => Object.fromEntries(Object.entries(findingsFor(counts)).map(([kind, finding]) => [kind, { ...finding, defects: finding.defects as DefectCategory[], photos: [] }]))
const inspect = (item: PartRecord, lotId: string, counts: VerdictCounts, minute = 5) =>
  recordVerdict(item, lotId, { qualityRevision: item.quality?.revision ?? 0, counts, findings: findingsFor(counts) }, {}, QA, at(minute)).part
const delivered = (item: PartRecord) => {
  const result = applyDelivery(item, { ...item, ppc: { ...item.ppc, vendor: { ...item.ppc.vendor as VendorFlow, deliveryStatus: 'Received' } } }, PPC, at(1))
  return { part: result.part, lotId: result.created!.id }
}
/** A vendor part with every piece approved. */
const approved = (id: string, partNo: string, quantity = 1) => { const { part, lotId } = delivered(mfg(id, partNo, { quantity })); return inspect(part, lotId, { ok: quantity, rework: 0, reject: 0 }) }
/** An upgraded workspace, as every read sees it: model 5069 with order #1 building machine 1-BP5069. */
const world = (parts: PartRecord[], extra: Partial<WorkflowState> = {}): WorkflowState => normalizeState({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }], vendors: [{ code: 'V1', name: 'Apex' }], parts, ...extra })
const issueOn = (item: PartRecord, pieces: number, remark = 'Thread damaged', options: AssemblyIssueOptions = {}) =>
  raiseIssue(item, { qualityRevision: item.quality?.revision ?? 0, pieces, remark }, ASM, at(20), options)
const issueLot = (item: PartRecord) => item.quality!.lots.find((lot) => lot.source === 'Assembly issue' && !lot.verdict)!.id

describe('assembly status derivation', () => {
  it('waits for every MFG part, in-house and drawing-less ones included, and ignores STD parts', () => {
    const a = approved('a', '5069-001-001', 2)
    const std = mfg('s', '5069-001-009', { kind: 'STD', drawing: undefined, ppc: { route: 'Unassigned' } })
    expect(assemblySummary(world([a, std]), '5069', '001')).toMatchObject({ status: 'Ready to build', kits: 1, free: 1, parts: 1, pieces: 2, piecesOk: 2 })

    const inHouse = mfg('h', '5069-001-002', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } })
    const noDrawing = mfg('n', '5069-001-003', { drawing: undefined, preview: picture, ppc: { route: 'Unassigned' } })
    const state = world([a, std, inHouse, noDrawing])
    expect(assemblySummary(state, '5069', '001')).toMatchObject({ status: 'Collecting parts', kits: 0, free: 0, issue: false, parts: 3, partsOk: 1, pieces: 4, piecesOk: 2 })
    const view = assemblyView(state, '5069', '001')
    expect(view.parts.map((item) => [item.partNo, item.okCount, item.pending])).toEqual([
      ['5069-001-001', 2, []],
      ['5069-001-002', 0, [{ label: 'In-house', pieces: 1 }]],
      ['5069-001-003', 0, [{ label: 'Not received yet', pieces: 1 }]],
    ])
    // A part without a drawing has no viewable preview or drawing.
    expect(view.parts[2].preview).toBeUndefined()
    expect(view.parts[2].drawing).toBeUndefined()
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(9))).toThrow(/every part approved/)
  })

  it('turns Ready to build with the last approval', () => {
    const a = approved('a', '5069-001-001', 2)
    const b = delivered(mfg('b', '5069-001-002', { quantity: 3 }))
    const partly = inspect(b.part, b.lotId, { ok: 2, rework: 1, reject: 0 })
    expect(assemblySummary(world([a, partly]), '5069', '001')).toMatchObject({ status: 'Collecting parts', piecesOk: 4, pieces: 5 })
    expect(assemblyBoardPart(partly).pending).toEqual([{ label: 'In rework', pieces: 1 }])
    const confirmed = confirmReturn(partly, b.lotId, { qualityRevision: partly.quality!.revision, expectedDate: '2026-10-20' }, PPC, at(6))
    expect(assemblyBoardPart(confirmed.part).pending).toEqual([{ label: 'In rework', pieces: 1 }])
    // The reworked piece comes back as a new lot; its approval is the last one the assembly waited for.
    const returned = setReworkStatus(confirmed.part, confirmed.rework!.id, { qualityRevision: confirmed.part.quality!.revision, status: 'Received' }, PPC, at(7))
    expect(assemblyBoardPart(returned.part).pending).toEqual([{ label: 'Awaiting inspection', pieces: 1 }])
    expect(assemblySummary(world([a, returned.part]), '5069', '001').status).toBe('Collecting parts')
    const done = inspect(returned.part, returned.created!.id, { ok: 1, rework: 0, reject: 0 }, 8)
    expect(assemblySummary(world([a, done]), '5069', '001')).toMatchObject({ status: 'Ready to build', free: 1, issue: false, piecesOk: 5 })
    expect(assemblyBoardPart(done).stamps).toEqual([{ by: 'Quentin Quality', at: at(5), ok: 2 }, { by: 'Quentin Quality', at: at(8), ok: 1 }])
  })
})

describe('builds', () => {
  it('starts only a ready assembly, completes only one in build with no open issue, and checks the revision', () => {
    const a = approved('a', '5069-001-001', 2)
    let state = world([a])
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 0 }, ASM, at(9))).toThrow(/Only an assembly in build/)
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'start', revision: 1 }, ASM, at(9))).toThrow(/changed after you opened it/)
    expect(() => changeBuild(state, '5069', '002', 1, { action: 'start', revision: 0 }, ASM, at(9))).toThrow(/Assembly not found/)
    const started = changeBuild(state, '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(9))
    expect(started.changes).toEqual([{ field: 'Build · 1-BP5069 · 5069-001 Frame', before: 'Ready to build', after: 'In build' }])
    state = { ...state, assemblyBuilds: started.assemblyBuilds }
    expect(assemblyView(state, '5069', '001')).toMatchObject({ key: '5069:001', status: 'In build', issue: false, serials: [{ serial: 1, name: '1-BP5069', status: 'In build', canComplete: true, revision: 1, build: { status: 'In build', startedAt: at(9), startedBy: 'Asha Assembly' } }] })
    expect(assemblyView(state, '5069', '001').serials[0].build).not.toHaveProperty('completedAt')
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'start', revision: 1 }, ASM, at(10))).toThrow(/every part approved/)
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 0 }, ASM, at(10))).toThrow(/changed after you opened it/)
    const completed = changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(11))
    expect(completed.changes).toEqual([{ field: 'Build · 1-BP5069 · 5069-001 Frame', before: 'In build', after: 'Completed' }])
    state = { ...state, assemblyBuilds: completed.assemblyBuilds }
    expect(assemblyView(state, '5069', '001')).toMatchObject({ status: 'Completed', issue: false, serials: [{ status: 'Completed', revision: 2, build: { status: 'Completed', startedBy: 'Asha Assembly', completedAt: at(11), completedBy: 'Asha Assembly' } }] })
  })

  it('keeps an assembly in build with an issue flag until Quality approves the pieces again', () => {
    const a = approved('a', '5069-001-001', 2)
    let state = world([a])
    state = { ...state, assemblyBuilds: changeBuild(state, '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(9)).assemblyBuilds }
    const raised = issueOn(a, 1)
    expect(raised.lot).toMatchObject({ source: 'Assembly issue', qty: 1, issueId: raised.issue.id })
    state = world([raised.part], { assemblyBuilds: state.assemblyBuilds })
    const flagged = assemblyView(state, '5069', '001')
    expect(flagged).toMatchObject({ status: 'In build', issue: true, serials: [{ issue: true, canComplete: false, revision: 1 }], kit: { parts: 1, pieces: 2, ok: 1 } })
    expect(flagged.parts[0]).toMatchObject({ okCount: 1, pending: [{ label: 'Issue raised', pieces: 1 }], openIssues: [{ id: raised.issue.id, pieces: 1, remark: 'Thread damaged', raisedAt: at(20), raisedBy: 'Asha Assembly' }] })
    expect(Object.keys(flagged.parts[0].openIssues[0]).sort()).toEqual(['id', 'pieces', 'raisedAt', 'raisedBy', 'remark'])
    expect(() => changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(21))).toThrow(/Resolve the open part issues/)

    // Quality rejects the piece: still flagged while the replacement is re-ordered.
    const rejected = inspect(raised.part, raised.lot.id, { ok: 0, rework: 0, reject: 1 }, 22)
    expect(rejected.quality!.issues[0].resolvedAt).toBeUndefined()
    expect(assemblyBoardPart(rejected).pending).toEqual([{ label: 'Rejected · awaiting PPC', pieces: 1 }])
    // Quality approves it on a second look instead: the issue settles and the flag clears.
    const fixed = inspect(raised.part, raised.lot.id, { ok: 1, rework: 0, reject: 0 }, 23)
    expect(fixed.quality!.issues[0].resolvedAt).toBe(at(23))
    // The flag clearing on a build already under way is not news: Assembly gets no "assembly ready" notice.
    const typesOf = (notices: { type: string }[]) => notices.map((notice) => notice.type)
    const builds = state.assemblyBuilds
    expect(typesOf(verdictNotices(world([raised.part], { assemblyBuilds: builds }), world([fixed], { assemblyBuilds: builds }), fixed.id, { okDelta: 1, returned: 0 }, new Date(at(23))))).not.toContain('assembly-ready')
    // The same approval on an assembly that has not started does announce it.
    expect(typesOf(verdictNotices(world([raised.part]), world([fixed]), fixed.id, { okDelta: 1, returned: 0 }, new Date(at(23))))).toContain('assembly-ready')
    state = world([fixed], { assemblyBuilds: state.assemblyBuilds })
    expect(assemblyView(state, '5069', '001')).toMatchObject({ status: 'In build', issue: false, parts: [{ okCount: 2, pending: [], openIssues: [] }] })
    expect(changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(24)).build).toMatchObject({ status: 'Completed', revision: 2 })
  })

  it('flags an assembly in build that lost its readiness after a quantity change', () => {
    const a = approved('a', '5069-001-001', 2)
    const builds = changeBuild(world([a]), '5069', '001', 1, { action: 'start', revision: 0 }, ASM, at(9)).assemblyBuilds
    const raisedQty = { ...a, quantity: 3 }
    expect(assemblyView(world([raisedQty], { assemblyBuilds: builds }), '5069', '001')).toMatchObject({ status: 'In build', issue: true, parts: [{ pending: [{ label: 'Quantity changed', pieces: 1 }] }] })
  })
})

describe('assembly issues', () => {
  it('raises between 1 and the OK pieces, with a remark, and never on a completed assembly', () => {
    const a = approved('a', '5069-001-001', 2)
    expect(() => issueOn(a, 0)).toThrow(/between 1 and 2/)
    expect(() => issueOn(a, 3)).toThrow(/between 1 and 2/)
    expect(() => issueOn(a, 1.5)).toThrow(/between 1 and 2/)
    expect(() => issueOn(a, 1, '   ')).toThrow(/remark/)
    expect(() => issueOn(a, 1, 'x'.repeat(1001))).toThrow(/remark/)
    expect(issueOn(a, 2, 'x'.repeat(1000)).issue.pieces).toBe(2)
    expect(() => raiseIssue(a, { qualityRevision: a.quality!.revision - 1, pieces: 1, remark: 'Late' }, ASM, at(20))).toThrow(/changed after you opened it/)
    expect(() => issueOn(a, 1, 'Late', { allCompleted: true })).toThrow(/completed/)
    // Nothing approved yet: nothing to send back.
    expect(() => issueOn(delivered(mfg('b', '5069-001-002')).part, 1)).toThrow(/no approved pieces/)
    expect(() => issueOn(mfg('c', '5069-001-003', { ppc: { route: 'In-house' } }), 1)).toThrow(/no approved pieces/)
  })

  it('leaves an issue open until Quality inspected its pieces, even when spare approved pieces cover the quantity', () => {
    const a = approved('a', '5069-001-001', 3)
    const raised = issueOn(a, 1).part
    // The Designer lowers the quantity: 2 OK pieces now cover it, but Quality has not looked at the returned one.
    const lowered = { ...raised, quantity: 2 }
    expect(settleIssues(lowered, at(30))).toBe(lowered)
    const inspected = inspect(lowered, issueLot(lowered), { ok: 0, rework: 1, reject: 0 }, 31)
    expect(inspected.quality!.issues[0].resolvedAt).toBe(at(31))
  })

  it('settles an inspected issue once the Designer lowers the quantity to the OK pieces', () => {
    const a = approved('a', '5069-001-001', 3)
    const raised = issueOn(a, 1).part
    const lotId = issueLot(raised)
    const rejected = inspect(raised, lotId, { ok: 0, rework: 0, reject: 1 }, 22)
    // PPC confirms: a replacement is re-ordered and the issue stays open until the part is complete again.
    const confirmed = confirmReturn(rejected, lotId, { qualityRevision: rejected.quality!.revision }, PPC, at(23)).part
    expect(confirmed.quality!.issues[0].resolvedAt).toBeUndefined()
    expect(settleQuantityChange(confirmed, confirmed, at(24))).toBe(confirmed)
    expect(settleQuantityChange(confirmed, { ...confirmed, quantity: 2 }, at(24)).quality!.issues[0].resolvedAt).toBe(at(24))
  })

  it('settles every open issue of the part once all its pieces are OK again', () => {
    const a = approved('a', '5069-001-001', 2)
    const first = issueOn(a, 1, 'Burr').part
    const second = raiseIssue(first, { qualityRevision: first.quality!.revision, pieces: 1, remark: 'Scratch' }, ASM, at(21)).part
    const lots = second.quality!.lots.filter((lot) => lot.source === 'Assembly issue')
    expect(lots).toHaveLength(2)
    const one = inspect(second, lots[0].id, { ok: 1, rework: 0, reject: 0 }, 22)
    expect(one.quality!.issues.map((issue) => issue.resolvedAt)).toEqual([undefined, undefined])
    const both = inspect(one, lots[1].id, { ok: 1, rework: 0, reject: 0 }, 23)
    expect(both.quality!.issues.map((issue) => issue.resolvedAt)).toEqual([at(23), at(23)])
  })
})

describe('board and Director projections', () => {
  const quality = (counts: VerdictCounts, qty: number): PartQuality => ({
    revision: 2, reworks: [], issues: [],
    lots: [{ id: 'lot', round: 1, source: 'Delivery', qty, vendorCode: 'V1', poNumber: 'PO-26-00003', orderRef: 'PO-26-00003', deliveredAt: at(0), deliveredBy: 'PPC',
      verdict: { counts, findings: storedFindings(counts), at: at(1), by: 'Quentin Quality', byId: 'q' } }],
  })
  const state = (): WorkflowState => normalizeState({
    ...emptyState(),
    machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5071', name: 'Conveyor', status: 'Completed' }, { code: '5072', name: 'Vision', status: 'Draft' }, { code: '5070', name: 'Rotary', status: 'Active' }],
    vendors: [{ code: 'V1', name: 'Apex' }],
    parts: [
      mfg('b', '5069-001-002', { quantity: 2, preview: picture }),
      mfg('a', '5069-001-001', { quantity: 3, ppc: { route: 'Vendor', vendor: sentFlow({ deliveryStatus: 'Received' }) }, quality: quality({ ok: 1, rework: 1, reject: 1 }, 3) }),
      mfg('g', '5069-002-001', { ppc: { route: 'Vendor', vendor: sentFlow({ deliveryStatus: 'Received' }) } }),
      mfg('c', '5069-002-002', { ppc: { route: 'In-house' } }),
      mfg('s', '5069-003-001', { kind: 'STD', drawing: undefined, ppc: { route: 'Unassigned' } }),
      mfg('f', '5071-001-001'),
      mfg('x', '5072-001-001'),
    ],
  })

  it('lists active machines as batches, newest first, and their assemblies in order, with parts by part number', () => {
    const board = assemblyBoard(state())
    // Neither order has a date, so the higher model code leads.
    expect(board.machines).toMatchObject([
      { code: '5070', name: 'Rotary', firstSerial: '1-ROT5070', machineCount: 1, serials: [{ serial: 1, name: '1-ROT5070' }] },
      { code: '5069', name: 'Bolt Press', firstSerial: '1-BP5069', machineCount: 1, serials: [{ serial: 1, name: '1-BP5069' }] },
    ])
    expect(board.assemblies.map((item) => [item.key, item.status, item.parts.map((part) => part.partNo)])).toEqual([
      ['5069:001', 'Collecting parts', ['5069-001-001', '5069-001-002']],
      ['5069:002', 'Collecting parts', ['5069-002-001', '5069-002-002']],
    ])
    const [first, second] = board.assemblies
    expect(first.parts[0].pending).toEqual([{ label: 'In rework', pieces: 1 }, { label: 'Rejected · awaiting PPC', pieces: 1 }])
    expect(first.parts[1]).toMatchObject({ preview: { id: picture.id, name: 'plate.png', type: 'IMAGE', attachedAt: picture.attachedAt }, drawing: { id: 'pdf-1' }, pending: [{ label: 'Not received yet', pieces: 2 }] })
    expect(first.parts[1].drawing).toEqual({ id: 'pdf-1', name: 'plate.pdf', type: 'PDF', attachedAt: pdf.attachedAt })
    // A part received before inspection tracking counts as awaiting inspection, not as missing pieces.
    expect(second.parts.map((part) => part.pending)).toEqual([[{ label: 'Awaiting inspection', pieces: 1 }], [{ label: 'In-house', pieces: 1 }]])
    expect(JSON.stringify(board)).not.toMatch(/PO-26|Apex|preview-drive|byId|"price"|Bore oversize/)
  })

  it('gives the Director piece counts by stage per assembly and nothing about vendors or orders', () => {
    const current = state()
    expect(projectAssemblies(current, current.machines.find((item) => item.code === '5069')!)).toEqual({ assemblies: [
      { code: '001', name: 'Frame', parts: 2, pieces: 5, ok: 1, awaiting: 0, rework: 1, rejected: 1, reordered: 0, notDelivered: 2, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
      { code: '002', name: 'Frame', parts: 2, pieces: 2, ok: 0, awaiting: 1, rework: 0, rejected: 0, reordered: 0, notDelivered: 1, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
    ] })
    expect(projectAssemblies(current, current.machines.find((item) => item.code === '5071')!).assemblies.map((item) => item.code)).toEqual(['001'])
    expect(projectAssemblies(current, current.machines.find((item) => item.code === '5072')!)).toEqual({ assemblies: [] })
    // Pieces short after the Designer raised a quantity count as not received.
    const raised = { ...current, parts: current.parts.map((part) => part.id === 'a' ? { ...part, quantity: 4 } : part) }
    expect(projectAssemblies(raised, raised.machines.find((item) => item.code === '5069')!).assemblies[0]).toMatchObject({ pieces: 6, notDelivered: 3 })
  })
})

// ---- HTTP ----

const ROLES = ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
const FORBIDDEN_KEYS = /vendor|poNumber|price|quotes|emails|driveFileId|assignedMachinist|orderRef|vendorCode/i
const drawing = (n: number) => ({ id: `00000000-0000-4000-8000-0000000010${String(n).padStart(2, '0')}.pdf`, name: `drawing-${n}.pdf`, type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: `preview-00000000-0000-4000-8000-0000000020${String(n).padStart(2, '0')}` })
const flow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', rfqSentAt: '2026-10-01T00:00:00Z',
  rfqSentTo: { V1: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '4321.75', expectedDate: '2026-10-20' }], winningVendorCode: 'V1',
  orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', ...extra,
})
const part = (id: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode: partNo.slice(0, 4), kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: `Assembly ${partNo.split('-')[1]}`, priority: 'High', quantity: 1,
  material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', drawnBy: 'Designer', revision: 1, drawing: drawing(id.charCodeAt(0) % 100), ppc: { route: 'Unassigned' }, ...extra,
})
const lotQuality = (id: string, poNumber: string, counts: VerdictCounts, finalized: boolean): PartQuality => ({
  revision: 1, reworks: [], issues: [],
  lots: [{
    id, round: 1, source: 'Delivery', qty: counts.ok + counts.rework + counts.reject, vendorCode: 'V1', poNumber, orderRef: poNumber, deliveredAt: '2026-10-05T05:00:00Z', deliveredBy: 'ppc user',
    ...(finalized ? { finalizedAt: '2026-10-05T06:00:00Z', finalizedBy: 'quality user' } : {}),
    verdict: { counts, findings: storedFindings(counts), at: '2026-10-05T06:00:00Z', by: 'quality user', byId: 'q' },
  }],
})
const initial = (): WorkflowState => ({
  ...emptyState(),
  machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5071', name: 'Conveyor', status: 'Completed' }, { code: '5072', name: 'Vision cell', status: 'Draft' }],
  vendors: [{ code: 'V1', name: 'Apex Precision', email: 'quotes@apex.example', phone: '', gstNumber: '', city: 'Pune', address: '' }],
  parts: [
    part('a', '5069-001-001', { quantity: 2, ppc: { route: 'Vendor', vendor: flow() }, preview: { id: '00000000-0000-4000-8000-000000000001.png', name: '5069-001-001.png', type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' } }),
    part('b', '5069-001-002', { ppc: { route: 'Vendor', vendor: flow({ poNumber: 'PO-26-00002', deliveryStatus: 'Received' }) }, quality: lotQuality('b-lot', 'PO-26-00002', { ok: 1, rework: 0, reject: 0 }, true) }),
    part('s', '5069-001-003', { kind: 'STD', drawing: undefined }),
    part('c', '5069-002-001', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } }),
    part('d', '5069-002-002', { drawing: undefined, preview: { id: '00000000-0000-4000-8000-000000000002.png', name: 'd.png', type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' } }),
    part('g', '5069-003-001', { ppc: { route: 'Vendor', vendor: flow({ poNumber: 'PO-26-00003', deliveryStatus: 'Received' }) } }),
    part('r', '5069-003-002', { quantity: 3, ppc: { route: 'Vendor', vendor: flow({ poNumber: 'PO-26-00004', deliveryStatus: 'Received' }) }, quality: lotQuality('r-lot', 'PO-26-00004', { ok: 1, rework: 1, reject: 1 }, false) }),
    part('p', '5069-004-001', { ppc: { route: 'Vendor', vendor: flow({ poNumber: 'PO-26-00005' }) } }),
    part('f', '5071-001-001', { ppc: { route: 'Vendor', vendor: flow({ deliveryStatus: 'Received' }) } }),
    part('x', '5072-001-001'),
  ],
})

function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, found)
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { found.add(key); keysOf(item, found) }
  return found
}

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

async function setup(extra: Partial<WorkflowState> = {}) {
  const database = workflowPool({ ...initial(), ...extra })
  const test = await testApp({ pool: database.pool }); apps.push(test.app)
  const app = test.app
  const headers = Object.fromEntries(await Promise.all(ROLES.map(async (role) => [role, await signIn(app, role)] as const))) as Record<(typeof ROLES)[number], { cookie: string; origin: string }>
  const board = async (role: (typeof ROLES)[number] = 'assembly') => app.inject({ method: 'GET', url: '/api/assembly/board', headers: headers[role] })
  const assembly = async (key: string) => (await board()).json().assemblies.find((item: { key: string }) => item.key === key)
  const post = async (url: string, payload: unknown, role: (typeof ROLES)[number] = 'assembly') => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown>, headers: headers[role] })
  const build = (machineCode: string, code: string, payload: unknown, role: (typeof ROLES)[number] = 'assembly') => post(`/api/assembly/builds/${machineCode}/${code}`, payload, role)
  const issue = (partId: string, payload: unknown, role: (typeof ROLES)[number] = 'assembly') => post(`/api/assembly/parts/${partId}/issues`, payload, role)
  const qualityPart = async (id: string) => { const response = await app.inject({ method: 'GET', url: '/api/quality/board', headers: headers.quality }); expect(response.statusCode, response.body).toBe(200); return response.json().parts.find((item: { id: string }) => item.id === id) }
  const verdict = async (partId: string, lotId: string, payload: unknown) => {
    const form = await multipart({ payload: JSON.stringify(payload) })
    return app.inject({ method: 'POST', url: `/api/quality/parts/${partId}/lots/${lotId}/verdict`, payload: form.payload, headers: { ...form.headers, ...headers.quality } })
  }
  /** PPC marks a vendor part Received through the sheet, as the browser does. */
  const deliver = async (id: string) => {
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    const item = workspace.parts.find((entry: PartRecord) => entry.id === id)
    item.ppc.vendor.deliveryStatus = 'Received'
    const saved = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: headers.ppc, payload: { sheet: 'PPC', parts: [item], reason: '' } })
    expect(saved.statusCode).toBe(200)
  }
  /** The Designer changes one part through the sheet. */
  const design = async (id: string, change: Partial<PartRecord>) => {
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.designer })).json()
    const item = workspace.designParts.find((entry: PartRecord) => entry.id === id)
    return app.inject({ method: 'POST', url: '/api/parts/batch', headers: headers.designer, payload: { sheet: 'Designer', parts: [{ ...item, ...change }], reason: 'Drawing revision' } })
  }
  return { app, database, headers, board, assembly, post, build, issue, qualityPart, verdict, deliver, design }
}

describe('Assembly HTTP API', () => {
  it('enforces permissions on every assembly route for all eight roles', async () => {
    const { app, headers, board, build, issue } = await setup()
    expect((await app.inject({ method: 'GET', url: '/api/assembly/board' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/assembly/builds/5069/002', payload: { action: 'start', revision: 0 } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/assembly/parts/a/issues', payload: { qualityRevision: 0, pieces: 1, remark: 'x' } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/projects/5069/assemblies' })).statusCode).toBe(401)
    for (const role of ROLES) {
      const own = role === 'assembly'
      expect((await board(role)).statusCode, `board as ${role}`).toBe(own ? 200 : 403)
      // Assembly 002 waits for an in-house part, so Assembly gets a conflict; everyone else is refused first.
      expect((await build('5069', '002', { action: 'start', revision: 0 }, role)).statusCode, `build as ${role}`).toBe(own ? 409 : 403)
      expect((await issue('missing', { qualityRevision: 0, pieces: 1, remark: 'x' }, role)).statusCode, `issue as ${role}`).toBe(own ? 404 : 403)
      // Readiness is the Director's (projects:read); nobody else has it.
      const readiness = await app.inject({ method: 'GET', url: '/api/projects/5069/assemblies', headers: headers[role] })
      expect(readiness.statusCode, `readiness as ${role}`).toBe(role === 'director' ? 200 : 403)
    }
  })

  it('shows every assembly of the active machines with whitelisted fields only', async () => {
    const { board } = await setup()
    const response = await board()
    expect(response.statusCode).toBe(200)
    const data = response.json()
    expect(data.machines).toEqual([{ code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BP5069', serialNames: ['1-BP5069'], machineCount: 1, serials: [{ serial: 1, name: '1-BP5069' }] }])
    expect(data.assemblies.map((item: { key: string; status: string; issue: boolean; serials: { revision: number }[]; kit: unknown }) => [item.key, item.status, item.issue, item.serials[0].revision, item.kit])).toEqual([
      ['5069:001', 'Collecting parts', false, 0, { parts: 2, pieces: 3, ok: 1 }],
      ['5069:002', 'Collecting parts', false, 0, { parts: 2, pieces: 2, ok: 0 }],
      ['5069:003', 'Collecting parts', false, 0, { parts: 2, pieces: 4, ok: 1 }],
      ['5069:004', 'Collecting parts', false, 0, { parts: 1, pieces: 1, ok: 0 }],
    ])
    const [first, second, third] = data.assemblies
    expect(Object.keys(first).sort()).toEqual(['code', 'free', 'issue', 'key', 'kit', 'kits', 'machineCode', 'name', 'parts', 'serials', 'short', 'status', 'units'])
    expect(Object.keys(first.serials[0]).sort()).toEqual(['canComplete', 'issue', 'name', 'revision', 'serial', 'status'])
    expect(first).toMatchObject({ machineCode: '5069', code: '001', name: 'Assembly 001' })
    // The STD part of assembly 001 is not listed.
    expect(first.parts.map((item: { partNo: string }) => item.partNo)).toEqual(['5069-001-001', '5069-001-002'])
    const [a, b] = first.parts
    expect(Object.keys(a).sort()).toEqual(['drawing', 'hardening', 'id', 'material', 'okCount', 'openIssues', 'partName', 'partNo', 'pending', 'preview', 'priority', 'quantity', 'qualityRevision', 'required', 'stamps', 'surfaceTreatment'].sort())
    expect(a).toMatchObject({ id: 'a', partName: 'Part a', quantity: 2, okCount: 0, priority: 'High', material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', qualityRevision: 0, stamps: [], openIssues: [], pending: [{ label: 'Not received yet', pieces: 2 }] })
    expect(Object.keys(a.drawing).sort()).toEqual(['attachedAt', 'id', 'name', 'type'])
    expect(b).toMatchObject({ okCount: 1, qualityRevision: 1, stamps: [{ by: 'quality user', at: '2026-10-05T06:00:00Z', ok: 1 }], pending: [] })
    expect(second.parts.map((item: { pending: unknown }) => item.pending)).toEqual([[{ label: 'In-house', pieces: 1 }], [{ label: 'Not received yet', pieces: 1 }]])
    expect(second.parts[1].preview).toBeUndefined()
    expect(third.parts.map((item: { pending: unknown }) => item.pending)).toEqual([[{ label: 'Awaiting inspection', pieces: 1 }], [{ label: 'In rework', pieces: 1 }, { label: 'Rejected · awaiting PPC', pieces: 1 }]])

    // Deep key scan: no vendors, orders, prices, quotes, emails, machinists or Drive IDs.
    expect([...keysOf(data)].filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([])
    for (const secret of ['PO-26-0000', '4321.75', 'Ravi Kumar', 'Steel Co', 'Apex', 'quotes@apex', 'preview-0000', 'byId', 'Bore oversize', 'Cracked flange']) expect(response.body).not.toContain(secret)
  })

  it('runs a build: Ready after the last approval, start, an issue that keeps it in build, Quality re-approval, complete', async () => {
    const { database, assembly, build, issue, qualityPart, verdict, deliver } = await setup()
    const day = istDay(new Date())
    await deliver('a')
    const delivered = await qualityPart('a')
    expect((await verdict('a', delivered.lots[0].id, { qualityRevision: delivered.qualityRevision, counts: { ok: 2, rework: 0, reject: 0 }, findings: {} })).statusCode).toBe(200)
    expect(await assembly('5069:001')).toMatchObject({ status: 'Ready to build', issue: false, kits: 1, free: 1, serials: [{ serial: 1, status: 'Ready to build', revision: 0 }], kit: { parts: 2, pieces: 3, ok: 3 } })
    expect(database.getNotifications().filter((notice) => notice.type === 'assembly-ready').map((notice) => [notice.role, notice.dedupe_key])).toEqual([['assembly', `assembly-ready:5069:001:${day}`]])

    // Start build: revision-checked, audited with no part id, no notice.
    const notices = database.getNotifications().length
    expect((await build('5069', '001', { action: 'start', revision: 1 })).statusCode).toBe(409)
    expect((await build('5069', '001', { action: 'complete', revision: 0 })).statusCode).toBe(409)
    const started = await build('5069', '001', { action: 'start', revision: 0 })
    expect(started.statusCode).toBe(200)
    expect(started.json().assembly).toMatchObject({ key: '5069:001', status: 'In build', issue: false, serials: [{ revision: 1, build: { status: 'In build', startedAt: expect.any(String), startedBy: 'assembly user' } }] })
    expect(database.getNotifications()).toHaveLength(notices)
    const startEvent = database.getEvents().at(-1)!
    expect(startEvent.slice(1, 6)).toEqual([null, expect.any(String), 'assembly user', 'Assembly', ''])
    expect(JSON.parse(String(startEvent[6]))).toEqual([{ field: 'Build · 1-BP5069 · 5069-001 Assembly 001', before: 'Ready to build', after: 'In build' }])
    expect(database.getState().audit[0]).toMatchObject({ role: 'Assembly', partId: null, actor: 'assembly user', machineCode: '5069', assemblyCode: '001', serial: 1 })
    expect(database.getState().assemblyBuilds?.['5069:001:1']).toMatchObject({ serial: 1, status: 'In build', revision: 1, startedBy: 'assembly user' })
    expect((await build('5069', '001', { action: 'start', revision: 1 })).statusCode).toBe(409)

    // Raise an issue: bounds first, then the pieces go back to Quality and the build stays In build, flagged.
    const a = (await assembly('5069:001')).parts[0]
    expect(a).toMatchObject({ okCount: 2, qualityRevision: 2, stamps: [{ by: 'quality user', ok: 2 }] })
    const raise = (payload: Record<string, unknown>) => issue('a', { qualityRevision: a.qualityRevision, pieces: 1, remark: 'Thread damaged', ...payload })
    expect((await raise({ pieces: 0 })).json().error).toMatch(/between 1 and 2/)
    expect((await raise({ pieces: 3 })).json().error).toMatch(/between 1 and 2/)
    expect((await raise({ pieces: 1.5 })).statusCode).toBe(400)
    expect((await raise({ remark: '  ' })).json().error).toMatch(/remark/)
    expect((await raise({ remark: 'x'.repeat(1001) })).statusCode).toBe(400)
    expect((await raise({ resolved: true })).statusCode).toBe(400)
    expect((await raise({ qualityRevision: 1 })).statusCode).toBe(409)
    const raised = await raise({})
    expect(raised.statusCode).toBe(200)
    const flagged = raised.json().assembly
    expect(flagged).toMatchObject({ key: '5069:001', status: 'In build', issue: true, serials: [{ revision: 1 }], kit: { ok: 2 } })
    expect(flagged.parts[0]).toMatchObject({ okCount: 1, qualityRevision: 3, pending: [{ label: 'Issue raised', pieces: 1 }], openIssues: [{ pieces: 1, remark: 'Thread damaged', raisedBy: 'assembly user', raisedAt: expect.any(String) }] })
    expect((await build('5069', '001', { action: 'complete', revision: 1 })).json().error).toMatch(/Resolve the open part issues/)
    const issueEvent = database.getEvents().at(-1)!
    expect(issueEvent.slice(1, 6)).toEqual(['a', expect.any(String), 'assembly user', 'Assembly', ''])
    expect(JSON.parse(String(issueEvent[6]))).toEqual([{ field: 'Assembly issue · Lot 2 (Assembly issue)', before: 'OK 2', after: '1 pc back to Quality · Thread damaged' }])
    // Quality is told, once per machine and day.
    expect(database.getNotifications().filter((notice) => notice.type === 'assembly-issue')).toMatchObject([{ role: 'quality', kind: 'update', severity: 'warning', link: '/quality', machine_code: '5069', dedupe_key: `assembly-issue:5069:${day}`, body: 'assembly user sent pieces of 1 part (5069-001-001) back for inspection.' }])

    // Quality sees the returned pieces as a new lot with the remark; approvals already given stay locked.
    const inQuality = await qualityPart('a')
    expect(inQuality).toMatchObject({ status: 'To inspect', ledger: { ok: 1, awaiting: 1 } })
    const issueLot = inQuality.lots.find((lot: { source: string }) => lot.source === 'Assembly issue')
    expect(issueLot).toMatchObject({ round: 2, qty: 1, issueRemark: 'Thread damaged', vendorName: 'Apex Precision' })
    const relock = await verdict('a', inQuality.lots[0].id, { qualityRevision: inQuality.qualityRevision, counts: { ok: 1, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Recount' } }, reason: 'Recount' })
    expect(relock.statusCode).toBe(409)
    expect(relock.json().error).toMatch(/already finalized/)

    // Quality approves the piece again: the issue settles and the flag clears.
    const approved = await verdict('a', issueLot.id, { qualityRevision: inQuality.qualityRevision, counts: { ok: 1, rework: 0, reject: 0 }, findings: {} })
    expect(approved.statusCode).toBe(200)
    expect(database.getState().parts.find((item) => item.id === 'a')!.quality!.issues[0].resolvedAt).toEqual(expect.any(String))
    expect(await assembly('5069:001')).toMatchObject({ status: 'In build', issue: false, kit: { ok: 3 }, parts: [{ okCount: 2, openIssues: [], pending: [] }, { okCount: 1 }] })

    // Complete; a completed assembly takes no more issues and cannot start again.
    const completed = await build('5069', '001', { action: 'complete', revision: 1 })
    expect(completed.statusCode).toBe(200)
    expect(completed.json().assembly).toMatchObject({ status: 'Completed', issue: false, serials: [{ revision: 2, build: { status: 'Completed', startedBy: 'assembly user', completedBy: 'assembly user', completedAt: expect.any(String) } }] })
    expect(JSON.parse(String(database.getEvents().at(-1)![6]))).toEqual([{ field: 'Build · 1-BP5069 · 5069-001 Assembly 001', before: 'In build', after: 'Completed' }])
    const current = (await assembly('5069:001')).parts[0]
    const late = await issue('a', { qualityRevision: current.qualityRevision, pieces: 1, remark: 'Late' })
    expect(late.statusCode).toBe(409); expect(late.json().error).toMatch(/completed/)
    expect((await build('5069', '001', { action: 'start', revision: 2 })).statusCode).toBe(409)
    expect((await build('5069', '001', { action: 'complete', revision: 2 })).statusCode).toBe(409)
  })

  it('settles an inspected issue when the Designer lowers the quantity, so the build can complete', async () => {
    const { database, assembly, post, build, issue, qualityPart, verdict, deliver, design } = await setup()
    await deliver('a')
    const delivered = await qualityPart('a')
    expect((await verdict('a', delivered.lots[0].id, { qualityRevision: delivered.qualityRevision, counts: { ok: 2, rework: 0, reject: 0 }, findings: {} })).statusCode).toBe(200)
    expect((await build('5069', '001', { action: 'start', revision: 0 })).statusCode).toBe(200)
    const a = (await assembly('5069:001')).parts[0]
    expect((await issue('a', { qualityRevision: a.qualityRevision, pieces: 1, remark: 'Thread damaged' })).statusCode).toBe(200)
    // Quality rejects the piece and PPC confirms: a replacement is re-ordered and the build stays flagged.
    const returned = await qualityPart('a')
    const issueLot = returned.lots.find((lot: { source: string }) => lot.source === 'Assembly issue')
    expect((await verdict('a', issueLot.id, { qualityRevision: returned.qualityRevision, counts: { ok: 0, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked' } } })).statusCode).toBe(200)
    expect((await post(`/api/quality/parts/a/lots/${issueLot.id}/confirm`, { qualityRevision: (await qualityPart('a')).qualityRevision }, 'ppc')).statusCode).toBe(200)
    expect(await assembly('5069:001')).toMatchObject({ status: 'In build', issue: true, parts: [{ okCount: 1, quantity: 2, openIssues: [{ pieces: 1 }] }, {}] })

    // The build needs only the one OK piece now: the issue settles without buying the replacement.
    expect((await design('a', { quantity: 1 })).statusCode).toBe(200)
    expect(JSON.parse(String(database.getEvents().at(-1)![6]))).toEqual([{ field: 'quantity', before: '2', after: '1' }])
    expect(database.getState().parts.find((item) => item.id === 'a')!.quality!.issues[0].resolvedAt).toEqual(expect.any(String))
    expect(await assembly('5069:001')).toMatchObject({ status: 'In build', issue: false, parts: [{ okCount: 1, quantity: 1, openIssues: [] }, {}] })
    expect((await build('5069', '001', { action: 'complete', revision: 1 })).statusCode).toBe(200)
  })

  it('keeps an MFG part in its assembly once that assembly started building', async () => {
    const started = { startedAt: '2026-10-06T05:00:00Z', startedBy: 'assembly user' }
    const { database, assembly, design } = await setup({ assemblyBuilds: {
      '5069:002': { machineCode: '5069', assemblyCode: '002', status: 'In build', ...started, revision: 1 },
      '5069:004': { machineCode: '5069', assemblyCode: '004', status: 'Completed', ...started, completedAt: '2026-10-07T05:00:00Z', completedBy: 'assembly user', revision: 2 },
    } })
    const out = await design('c', { partNo: '5069-005-001', assemblyName: 'Assembly 005' })
    expect(out.statusCode).toBe(409)
    expect(out.json().error).toBe('5069 · #1: Assembly 002 is in build, so 5069-002-001 cannot move to another assembly.')
    const into = await design('g', { partNo: '5069-004-002', assemblyName: 'Assembly 004' })
    expect(into.statusCode).toBe(409)
    expect(into.json().error).toBe('5069 · #1: Assembly 004 is completed, so 5069-003-001 cannot move into it.')
    // A new MFG number within the assembly and a move between assemblies that never started are fine. STD edits belong to Electrical Head.
    expect((await design('c', { partNo: '5069-002-005' })).statusCode).toBe(200)
    expect((await design('g', { partNo: '5069-005-001', assemblyName: 'Assembly 005' })).statusCode).toBe(200)
    expect((await design('s', { partNo: '5069-002-009', assemblyName: 'Assembly 002' })).statusCode).toBe(400)
    // Builds saved before machines had serials belong to the order's first machine.
    expect(Object.keys(database.getState().assemblyBuilds!).sort()).toEqual(['5069:002:1', '5069:004:1'])
    expect(await assembly('5069:002')).toMatchObject({ status: 'In build', serials: [{ serial: 1, revision: 1 }], parts: [{ partNo: '5069-002-002' }, { partNo: '5069-002-005' }] })
  })

  it('accepts builds and issues only on active machines and MFG parts', async () => {
    const { build, issue, board } = await setup()
    expect((await build('5071', '001', { action: 'start', revision: 0 })).json().error).toMatch(/not active/)
    expect((await build('5072', '001', { action: 'start', revision: 0 })).statusCode).toBe(404)
    expect((await build('9999', '001', { action: 'start', revision: 0 })).statusCode).toBe(404)
    expect((await build('5069', '009', { action: 'start', revision: 0 })).statusCode).toBe(404)
    expect((await build('5069', 'abc', { action: 'start', revision: 0 })).statusCode).toBe(404)
    expect((await build('5069', '001', { action: 'finish', revision: 0 })).statusCode).toBe(400)
    expect((await build('5069', '001', { action: 'start' })).statusCode).toBe(400)
    expect((await issue('f', { qualityRevision: 0, pieces: 1, remark: 'x' })).json().error).toMatch(/not active/)
    expect((await issue('x', { qualityRevision: 0, pieces: 1, remark: 'x' })).statusCode).toBe(404)
    expect((await issue('s', { qualityRevision: 0, pieces: 1, remark: 'x' })).statusCode).toBe(404)
    // Nothing approved on these parts, so nothing can be sent back.
    for (const id of ['a', 'c', 'd']) expect((await issue(id, { qualityRevision: 0, pieces: 1, remark: 'x' })).json().error).toMatch(/no approved pieces/)
    expect((await board()).json().assemblies.every((item: { serials: { revision: number }[] }) => item.serials.every((cell) => cell.revision === 0))).toBe(true)
  })

  it('does not list pieces Assembly sent back as a delivery in Quality\'s received notice', async () => {
    const { database, assembly, issue, deliver } = await setup()
    const b = (await assembly('5069:001')).parts[1]
    expect((await issue('b', { qualityRevision: b.qualityRevision, pieces: 1, remark: 'Wrong finish' })).statusCode).toBe(200)
    await deliver('p')
    expect(database.getNotifications().filter((notice) => notice.type === 'parts-delivered').map((notice) => notice.body)).toEqual(['1 part (5069-004-001) received today and ready for inspection.'])
    expect(database.getNotifications().filter((notice) => notice.type === 'assembly-issue').map((notice) => notice.body)).toEqual(['assembly user sent pieces of 1 part (5069-001-002) back for inspection.'])
  })
})

describe('Director readiness over HTTP', () => {
  it('returns aggregates per assembly only, 404 for unknown projects and nothing for drafts', async () => {
    const { app, headers } = await setup()
    const readiness = async (code: string) => app.inject({ method: 'GET', url: `/api/projects/${code}/assemblies`, headers: headers.director })
    const response = await readiness('5069')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ assemblies: [
      { code: '001', name: 'Assembly 001', parts: 2, pieces: 3, ok: 1, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 2, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
      { code: '002', name: 'Assembly 002', parts: 2, pieces: 2, ok: 0, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 2, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
      { code: '003', name: 'Assembly 003', parts: 2, pieces: 4, ok: 1, awaiting: 1, rework: 1, rejected: 1, reordered: 0, notDelivered: 0, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
      { code: '004', name: 'Assembly 004', parts: 1, pieces: 1, ok: 0, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 1, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0 },
    ] })
    for (const secret of ['5069-00', 'Part ', 'PO-26', 'Apex', '4321.75', 'Ravi Kumar', 'quality user']) expect(response.body).not.toContain(secret)
    expect((await readiness('5071')).json().assemblies.map((item: { code: string }) => item.code)).toEqual(['001'])
    expect(await (await readiness('5072')).json()).toEqual({ assemblies: [] })
    expect((await readiness('9999')).statusCode).toBe(404)
  })

  it('follows the build status and the issue flag', async () => {
    const { app, headers, assembly, build, issue, qualityPart, verdict, deliver } = await setup()
    const readiness = async () => (await app.inject({ method: 'GET', url: '/api/projects/5069/assemblies', headers: headers.director })).json().assemblies.find((item: { code: string }) => item.code === '001')
    expect(await readiness()).toMatchObject({ status: 'Collecting parts', issue: false, ok: 1, notDelivered: 2 })
    await deliver('a')
    expect(await readiness()).toMatchObject({ status: 'Collecting parts', ok: 1, awaiting: 2, notDelivered: 0 })
    const a = await qualityPart('a')
    expect((await verdict('a', a.lots[0].id, { qualityRevision: a.qualityRevision, counts: { ok: 2, rework: 0, reject: 0 }, findings: {} })).statusCode).toBe(200)
    expect(await readiness()).toMatchObject({ status: 'Ready to build', issue: false, ok: 3, awaiting: 0 })
    expect((await build('5069', '001', { action: 'start', revision: 0 })).statusCode).toBe(200)
    expect(await readiness()).toMatchObject({ status: 'In build', issue: false, ok: 3 })
    const b = (await assembly('5069:001')).parts[1]
    expect((await issue('b', { qualityRevision: b.qualityRevision, pieces: 1, remark: 'Wrong finish' })).statusCode).toBe(200)
    expect(await readiness()).toMatchObject({ status: 'In build', issue: true, ok: 2, awaiting: 1 })
  })
})
