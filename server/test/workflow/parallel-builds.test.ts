import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { applyDelivery, assemblySummary, changeBuild, raiseIssue, recordVerdict, serialProgress, verdictNotices, type VerdictCounts } from '../../src/modules/workflow/application/quality.js'
import { assemblyView } from '../../src/modules/workflow/application/quality-views.js'
import { emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const PPC = { id: 'u-ppc', name: 'Priya PPC' }, QA = { id: 'u-qa', name: 'Quentin Quality' }, ASM = { id: 'u-asm', name: 'Asha Assembly' }
const at = (minute: number) => new Date(Date.UTC(2026, 9, 12, 4, minute)).toISOString()
const flow = (orderQty: number): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Request', rfqBody: 'Quote', rfqSentAt: at(0), rfqSentTo: { V1: at(0) }, quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-20' }],
  winningVendorCode: 'V1', orderSentAt: at(0), orderDate: '2026-10-12', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', orderQty,
})
/** An MFG part of order 5069 with `ok` of its pieces approved; `quantity` is per machine. */
function approved(id: string, partNo: string, quantity: number, counts: VerdictCounts): PartRecord {
  const ordered = counts.ok + counts.rework + counts.reject
  const part: PartRecord = { id, machineCode: '5069', kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: `Assembly ${partNo.split('-')[1]}`, priority: 'High', quantity,
    material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 1, drawing: { id: `pdf-${id}`, name: `${id}.pdf`, type: 'PDF', attachedAt: at(0) }, ppc: { route: 'Vendor', vendor: flow(ordered) } }
  const delivered = applyDelivery(part, { ...part, ppc: { ...part.ppc, vendor: { ...flow(ordered), deliveryStatus: 'Received' } } }, PPC, at(1))
  const findings = { ...(counts.rework ? { rework: { defects: ['Dimension'], remark: 'Oversize' } } : {}), ...(counts.reject ? { reject: { defects: ['Damage'], remark: 'Cracked' } } : {}) }
  return recordVerdict(delivered.part, delivered.created!.id, { qualityRevision: delivered.part.quality!.revision, counts, findings }, {}, QA, at(2)).part
}
/** Model 5069 "Bolt Press", order #1 building BP001–3-BP5069. */
const world = (parts: PartRecord[], extra: Partial<WorkflowState> = {}) => normalizeState({
  ...emptyState(), vendors: [{ code: 'V1', name: 'Apex' }], parts, ...extra,
  machines: [{ code: '5069', name: 'Bolt Press', status: 'Active', serials: [1, 2, 3] }],
})
const cells = (state: WorkflowState, code = '001') => assemblySummary(state, '5069', code).serials.map((cell) => [cell.serial, cell.status, cell.issue, cell.canComplete])

describe('machines of one order building in parallel', () => {
  // Assembly 001 needs 2 × A and 1 × B per machine. A: 6 OK. B: 3 delivered, 1 rejected, so 2 OK.
  const a = approved('a', '5069-001-001', 2, { ok: 6, rework: 0, reject: 0 })
  const b = approved('b', '5069-001-002', 1, { ok: 2, rework: 0, reject: 1 })

  it('counts complete kits from pooled OK pieces and lets any machine start while one is free', () => {
    let state = world([a, b])
    expect(assemblySummary(state, '5069', '001')).toMatchObject({ units: 3, kits: 2, free: 2, started: 0, short: 0, status: 'Ready to build' })
    expect(cells(state)).toEqual([[1, 'Ready to build', false, false], [2, 'Ready to build', false, false], [3, 'Ready to build', false, false]])
    // The floor picks which machines to build: 3-BP5069 first, then 1-BP5069.
    for (const serial of [3, 1]) state = { ...state, assemblyBuilds: changeBuild(state, '5069', '001', serial, { action: 'start', revision: 0 }, ASM, at(10)).assemblyBuilds }
    expect(assemblySummary(state, '5069', '001')).toMatchObject({ kits: 2, free: 0, started: 2, status: 'In build' })
    expect(cells(state)).toEqual([[1, 'In build', false, true], [2, 'Collecting parts', false, false], [3, 'In build', false, true]])
    expect(() => changeBuild(state, '5069', '001', 2, { action: 'start', revision: 0 }, ASM, at(11))).toThrow(/every part approved/)
    expect(() => changeBuild(state, '5069', '001', 4, { action: 'start', revision: 0 }, ASM, at(11))).toThrow(/not part of the order/)
    expect(Object.keys(state.assemblyBuilds!).sort()).toEqual(['5069:001:1', '5069:001:3'])
    expect(changeBuild(state, '5069', '001', 3, { action: 'complete', revision: 1 }, ASM, at(12)).changes).toEqual([{ field: 'Build · 3-BP5069 · 5069-001 Assembly 001', before: 'In build', after: 'Completed' }])
  })

  it('holds the machine an issue came out of, and lets the others complete', () => {
    let state = world([a, b])
    for (const serial of [1, 3]) state = { ...state, assemblyBuilds: changeBuild(state, '5069', '001', serial, { action: 'start', revision: 0 }, ASM, at(10)).assemblyBuilds }
    // 3-BP5069 sends one A back; its pieces still count towards its kit, so nothing else changes.
    const part = state.parts.find((item) => item.id === 'a')!
    expect(() => raiseIssue(part, { qualityRevision: part.quality!.revision, pieces: 3, remark: 'Burr' }, ASM, at(13), { serial: 3, serialStatus: 'In build' })).toThrow(/between 1 and 2/)
    expect(() => raiseIssue(part, { qualityRevision: part.quality!.revision, pieces: 1, remark: 'Burr' }, ASM, at(13), { serial: 2, serialStatus: 'Not started' })).toThrow(/while it is building/)
    const raised = raiseIssue(part, { qualityRevision: part.quality!.revision, pieces: 1, remark: 'Burr' }, ASM, at(13), { serial: 3, serialStatus: 'In build' })
    expect(raised.issue.serial).toBe(3)
    state = { ...state, parts: state.parts.map((item) => item.id === 'a' ? raised.part : item) }
    expect(assemblySummary(state, '5069', '001')).toMatchObject({ kits: 2, free: 0, short: 0, issue: true })
    expect(cells(state)).toEqual([[1, 'In build', false, true], [2, 'Collecting parts', false, false], [3, 'In build', true, false]])
    expect(() => changeBuild(state, '5069', '001', 3, { action: 'complete', revision: 1 }, ASM, at(14))).toThrow(/Resolve the open part issues/)
    state = { ...state, assemblyBuilds: changeBuild(state, '5069', '001', 1, { action: 'complete', revision: 1 }, ASM, at(14)).assemblyBuilds }

    // Quality rejects the piece; the pool still holds a spare A for 3-BP5069, so its issue settles.
    const lot = raised.lot.id
    const rejected = recordVerdict(raised.part, lot, { qualityRevision: raised.part.quality!.revision, counts: { ok: 0, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked' } } }, {}, QA, at(15), { started: 2 }).part
    expect(rejected.quality!.issues[0].resolvedAt).toBe(at(15))
    state = { ...state, parts: state.parts.map((item) => item.id === 'a' ? rejected : item) }
    expect(cells(state)).toEqual([[1, 'Completed', false, false], [2, 'Collecting parts', false, false], [3, 'In build', false, true]])
    expect(assemblySummary(state, '5069', '001')).toMatchObject({ kits: 2, free: 0, completed: 1 })
  })

  it('announces an assembly when a kit becomes free, and calls a machine assembled once it built every assembly', () => {
    const short = approved('b', '5069-001-002', 1, { ok: 0, rework: 0, reject: 3 })
    const before = world([a, short])
    expect(assemblySummary(before, '5069', '001').free).toBe(0)
    const after = world([a, b])
    expect(verdictNotices(before, after, 'b', { okDelta: 2, returned: 0 }, new Date(at(20))).find((notice) => notice.type === 'assembly-ready')).toMatchObject({
      body: '2 kits of 001 · Assembly 001 approved by Quality and ready to build.',
    })
    const other = approved('c', '5069-002-001', 1, { ok: 3, rework: 0, reject: 0 })
    let state = world([a, b, other])
    expect(serialProgress(state, '5069').map((item) => [item.name, item.status])).toEqual([['1-BP5069', 'Not started'], ['2-BP5069', 'Not started'], ['3-BP5069', 'Not started']])
    for (const code of ['001', '002']) {
      state = { ...state, assemblyBuilds: changeBuild(state, '5069', code, 2, { action: 'start', revision: 0 }, ASM, at(21)).assemblyBuilds }
      state = { ...state, assemblyBuilds: changeBuild(state, '5069', code, 2, { action: 'complete', revision: 1 }, ASM, at(22)).assemblyBuilds }
    }
    expect(serialProgress(state, '5069')).toEqual([
      { serial: 1, name: '1-BP5069', status: 'Not started', assembled: 0, assemblies: 2 },
      { serial: 2, name: '2-BP5069', status: 'Assembled', assembled: 2, assemblies: 2 },
      { serial: 3, name: '3-BP5069', status: 'Not started', assembled: 0, assemblies: 2 },
    ])
    expect(assemblyView(state, '5069', '002').serials.map((cell) => [cell.name, cell.status])).toEqual([['1-BP5069', 'Ready to build'], ['2-BP5069', 'Completed'], ['3-BP5069', 'Ready to build']])
  })

  it('takes builds and issues per machine over HTTP; the old route only serves single-machine orders', async () => {
    const database = workflowPool(world([a, b]))
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'assembly')
      const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers, payload })
      expect((await post('/api/assembly/builds/5069/001', { action: 'start', revision: 0 })).statusCode).toBe(409)
      const started = await post('/api/assembly/builds/5069/001/2', { action: 'start', revision: 0 })
      expect(started.statusCode, started.body).toBe(200)
      expect(started.json().assembly.serials.map((cell: { name: string; status: string }) => [cell.name, cell.status])).toEqual([['1-BP5069', 'Ready to build'], ['2-BP5069', 'In build'], ['3-BP5069', 'Ready to build']])
      expect(database.getState().audit[0]).toMatchObject({ serial: 2, changes: [{ field: 'Build · 2-BP5069 · 5069-001 Assembly 001' }] })
      const part = database.getState().parts.find((item) => item.id === 'a')!
      const issue = await post('/api/assembly/parts/a/issues', { qualityRevision: part.quality!.revision, pieces: 1, remark: 'Burr', serial: 2 })
      expect(issue.statusCode, issue.body).toBe(200)
      expect(issue.json().assembly.serials[1]).toMatchObject({ serial: 2, issue: true, canComplete: false })
      expect(issue.json().assembly.parts[0].openIssues).toMatchObject([{ pieces: 1, serial: 2 }])
      expect((await post('/api/assembly/parts/a/issues', { qualityRevision: part.quality!.revision + 1, pieces: 1, remark: 'Burr', serial: 9 })).statusCode).toBe(404)
    } finally { await app.close() }
  })
})
