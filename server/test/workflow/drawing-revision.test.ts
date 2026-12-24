import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MailDeps } from '../../src/modules/procurement/application/send-mail.js'
import type { OutgoingMail } from '../../src/modules/procurement/application/ports.js'
import { drawingLock } from '../../src/modules/workflow/application/design.js'
import { hasLiveLots, pieceLedger, type ArchivedOrder, type InspectionLot } from '../../src/modules/workflow/application/quality.js'
import { defaultVendor, emptyState, routeLockReason, usedStepIds, type MachineRecord, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { dxfFixture } from '../support/dxf-fixture.js'
import { FakeDrive, FakeMailer, multipart, signIn, testApp } from '../support/harness.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { workflowPool } from '../support/workflow-pool.js'

const files = vi.hoisted(() => new Map<string, Buffer>())
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({
  putPrivate: async (data: Buffer, group: string, extension: string) => { const key = `${group}/${randomUUID()}.${extension}`; files.set(key, data); return key },
  getPrivate: async (key: string) => files.get(key) ?? Buffer.from('stored file'),
  deletePrivate: async (key: string) => { files.delete(key) },
}))

const at = '2026-10-10T05:00:00.000Z'
const drawing = { id: 'pdf-1.pdf', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const step = { id: 'stp-1.stp', name: 'plate.stp', type: 'STEP' as const, attachedAt: at }
const dxf = { id: 'dxf-1.dxf', name: 'plate.dxf', type: 'DXF' as const, attachedAt: at }
const quote = (vendorCode: string) => ({ vendorCode, price: '150', expectedDate: '2026-12-30' })
const rfq: VendorFlow = { ...defaultVendor(), selectedVendorCodes: ['V1', 'V2'], rfqSentAt: at, rfqSentTo: { V1: at, V2: at }, quotes: [quote('V1')] }
const chosen: VendorFlow = { ...rfq, winningVendorCode: 'V1', winnerChosenAt: at }
const ordered: VendorFlow = { ...chosen, orderSentAt: at, orderDate: '2026-10-10', poNumber: 'PO-26-00007', deliveryStatus: 'Ordered', orderQty: 4 }
const lot = (qty: number, extra: Partial<InspectionLot> = {}): InspectionLot => ({ id: randomUUID(), round: 1, source: 'Delivery', qty, deliveredAt: at, vendorCode: 'V1', orderRef: 'PO-26-00007', ...extra } as InspectionLot)
const verdict = (ok: number, rework = 0, reject = 0) => ({ counts: { ok, rework, reject }, findings: {}, at, by: 'Quality user', drawingId: drawing.id })
const received: VendorFlow = { ...ordered, deliveryStatus: 'Received', receivedDate: '2026-10-12' }
const copy = (machineCode: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id: machineCode === '5069' ? 'p1' : `p1-${machineCode}`, machineCode, kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, step, dxf, revision: 3, ppc: { route: 'Unassigned' }, ...extra,
})
const order = (code: string, extra: Partial<MachineRecord> = {}): MachineRecord => ({ code, name: 'Press', status: 'Active', serials: [1, 2], publishedAt: at, ...extra }) as MachineRecord
/** Two machines per order, two plates each: four pieces. */
const world = (parts: PartRecord[], machines: MachineRecord[] = [order('5069')], extra: Partial<WorkflowState> = {}): WorkflowState => ({
  ...emptyState(), machines, parts,
  vendors: [{ code: 'V1', name: 'Apex', email: 'apex@supplier.test' }, { code: 'V2', name: 'Bharat', email: 'bharat@supplier.test' }], ...extra,
})

class RejectingMailer extends FakeMailer {
  reject = false
  async send(mail: OutgoingMail) {
    if (this.reject) throw Object.assign(new Error('Recipient mailbox full'), { code: 452 })
    return super.send(mail)
  }
}
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
beforeEach(() => files.clear())
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

async function setup(state: WorkflowState, redirectTo?: string) {
  const database = workflowPool(state)
  const mailer = new RejectingMailer()
  const drive = new FakeDrive()
  const mail: MailDeps = { mode: 'google', mailer, drive, ...(redirectTo ? { redirectTo } : {}) }
  const { app } = await testApp({ pool: database.pool, mail }); apps.push(app)
  const as = { designer: await signIn(app, 'designer'), director: await signIn(app, 'director'), ppc: await signIn(app, 'ppc'), quality: await signIn(app, 'quality') }
  const designRevision = () => database.getState().designParts?.find((part) => part.id === 'p1')?.revision ?? state.parts.find((part) => part.id === 'p1')!.revision ?? 0
  const submit = async (withFiles: ('drawing' | 'step' | 'dxf')[] = ['drawing'], fields: Record<string, string> = {}, headers = as.designer) => {
    const content = { drawing: { name: '5069-001-001-rev1.pdf', content: pdfFixture() }, step: { name: '5069-001-001-rev1.stp', content: Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n') }, dxf: { name: '5069-001-001-rev1.dxf', content: dxfFixture() } }
    const form = await multipart({ reason: 'Hole moved by two millimetres', revision: String(designRevision()), ...fields }, withFiles.map((field) => ({ field, ...content[field] })))
    return app.inject({ method: 'POST', url: '/api/parts/p1/revisions', ...form, headers: { ...form.headers, ...headers } })
  }
  const post = (url: string, payload: Record<string, unknown> = {}, headers = as.director) => app.inject({ method: 'POST', url: `/api/revisions/${url}`, headers, payload })
  const list = async () => (await app.inject({ url: '/api/revisions', headers: as.director })).json()
  /** Requests, then decides every order with a choice as given (one value for all, or per order). */
  const decide = (outcome: 'record' | 'reorder' | Record<string, 'record' | 'reorder'>, options: { emailVendors?: boolean; note?: string } = {}) => list().then((view) => ({
    id: view.pending[0].id as string,
    decisions: view.pending[0].orders.filter((row: { choice: boolean }) => row.choice).map((row: { orderCode: string; partRevision: number }) => ({ orderCode: row.orderCode, partRevision: row.partRevision, outcome: typeof outcome === 'string' ? outcome : outcome[row.orderCode], emailVendors: options.emailVendors ?? true, ...(options.note ? { note: options.note } : {}) })),
  }))
  const approve = async (...args: Parameters<typeof decide>) => { const { id, decisions } = await decide(...args); return post(`${id}/approve`, { decisions }) }
  const part = (id = 'p1') => database.getState().parts.find((item) => item.id === id)!
  const design = () => database.getState().designParts!.find((item) => item.id === 'p1')!
  return { app, database, mailer, drive, mail, as, submit, post, list, decide, approve, part, design }
}
const flowOf = (part: PartRecord) => part.ppc.vendor as VendorFlow | undefined
const history = (part: PartRecord) => (part.ppc.vendorHistory ?? []) as ArchivedOrder[]
const notices = (test: Awaited<ReturnType<typeof setup>>, type: string) => test.database.getNotifications().filter((row) => row.type === type)

describe('asking for a drawing revision', () => {
  it('refuses revised files that are not named after the part, and keeps none of them', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    const before = files.size
    const form = await multipart({ reason: 'Hole moved by two millimetres', revision: String(test.database.getState().designParts?.find((item) => item.id === 'p1')?.revision ?? test.part().revision ?? 0) }, [{ field: 'drawing', name: 'plate-rev1.pdf', content: pdfFixture() }])
    const response = await test.app.inject({ method: 'POST', url: '/api/parts/p1/revisions', ...form, headers: { ...form.headers, ...test.as.designer } })
    expect(response.statusCode, response.body).toBe(400)
    expect(response.json().error).toBe('The file name must start with the part number 5069-001-001, e.g. 5069-001-001.pdf. This file is named "plate-rev1.pdf".')
    expect((await test.list()).pending).toEqual([])
    expect(files.size).toBe(before)
  })

  it.each<[string, Partial<PartRecord>, Partial<WorkflowState>]>([
    ['RFQ sent', { ppc: { route: 'Vendor', vendor: rfq } }, {}],
    ['Vendor chosen', { ppc: { route: 'Vendor', vendor: chosen } }, {}],
    ['PO sent', { ppc: { route: 'Vendor', vendor: ordered } }, {}],
    ['Received', { ppc: { route: 'Vendor', vendor: received }, quality: { revision: 1, lots: [lot(4)], reworks: [], issues: [] } }, {}],
    ['In machining', { ppc: { route: 'In-house', operations: [{ id: 'op-1', type: 'CNC' }] } }, { machineJobs: { 'p1/op-1': { status: 'Paused', completedPieces: 1, actualSeconds: 60 } } }],
    ['Machined', { ppc: { route: 'In-house' }, quality: { revision: 1, lots: [lot(4, { source: 'In-house machining', vendorCode: undefined, orderRef: undefined })], reworks: [], issues: [] } }, {}],
    // After a Quality reject the re-order has not gone out yet, but the approved pieces were made to this drawing.
    ['Pieces received', { ppc: { route: 'Vendor', vendor: { ...defaultVendor(), reorder: { qty: 1, lotIds: [], at, by: 'PPC user' } as never, orderQty: 1 } }, quality: { revision: 1, lots: [lot(4, { verdict: verdict(3, 0, 1) as never })], reworks: [], issues: [] } }, {}],
  ])('locks direct changes and takes a request once the part is at: %s', async (stage, extra, more) => {
    const test = await setup(world([copy('5069', extra)], undefined, more))
    const form = await multipart({}, [{ field: 'file', name: '5069-001-001 new.pdf', content: pdfFixture() }])
    const direct = await test.app.inject({ method: 'POST', url: '/api/parts/p1/attachments?type=PDF&revision=3&reason=New%20drawing', ...form, headers: { ...form.headers, ...test.as.designer } })
    expect(direct.statusCode).toBe(409)
    expect(direct.json().error).toBe(`5069-001-001 is locked: ${stage}. Request a revision instead.`)
    const response = await test.submit()
    expect(response.statusCode, response.body).toBe(200)
    expect((await test.list()).pending[0].orders[0]).toMatchObject({ orderCode: '5069', stage, choice: true, quantity: 4 })
  })

  it('leaves an open part to direct replacement, with work only planned or a direct vendor chosen but nothing sent', async () => {
    for (const ppc of [{ route: 'Unassigned' as const }, { route: 'In-house' as const, operations: [{ id: 'op-1', type: 'CNC' }] }, { route: 'Vendor' as const, vendor: { ...defaultVendor(), sourcing: 'Direct' as const, selectedVendorCodes: ['V1'], winningVendorCode: 'V1' } }]) {
      const test = await setup(world([copy('5069', { ppc })], undefined, { machineJobs: { 'p1/op-1': { status: 'Queued', completedPieces: 0, actualSeconds: 0 } } }))
      const response = await test.submit()
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toContain('replace it directly')
      // The uploaded file is not kept.
      expect(files.size).toBe(0)
    }
  })

  it('changes nothing in use while it waits, tags the part for everyone and holds back direct uploads', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    expect((await test.submit(['drawing', 'step'])).statusCode).toBe(200)
    expect(test.part().drawing).toEqual(drawing)
    expect(test.design().drawing).toMatchObject(drawing)
    const designer = (await test.app.inject({ url: '/api/workspace', headers: test.as.designer })).json()
    expect(designer.designParts[0]).toMatchObject({ drawingLock: 'PO sent', pendingRevision: { rev: 1, reason: 'Hole moved by two millimetres', requestedBy: 'designer user' }, drawingStages: [{ orderCode: '5069', stage: 'PO sent', detail: '4 pcs · Apex · PO-26-00007' }] })
    expect(designer.drawingRevisions).toBeUndefined()
    const ppc = (await test.app.inject({ url: '/api/workspace', headers: test.as.ppc })).json()
    expect(ppc.revisions).toEqual({ p1: { pending: { rev: 1, reason: 'Hole moved by two millimetres', requestedBy: 'designer user', requestedAt: expect.any(String) } } })
    expect(ppc.drawingRevisions).toBeUndefined()
    const board = (await test.app.inject({ url: '/api/quality/board', headers: test.as.quality })).json()
    expect(board.parts[0]).toMatchObject({ revisionPending: 1 })
    expect(notices(test, 'revision-requested')).toMatchObject([{ role: 'director', title: 'Revision requested: 5069-001-001 · Rev 1', resolved_at: null }])

    const second = await test.submit()
    expect(second.statusCode).toBe(409)
    expect(second.json().error).toContain('already waiting for the Director')
    // The second request's file is gone; the first one's two files stay.
    expect(files.size).toBe(2)
  })

  it('checks the files, the reason, the revision and the permission', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    expect((await test.submit(['step'])).json().error).toBe('Choose the revised PDF drawing.')
    expect((await test.submit(['drawing'], { reason: '' })).statusCode).toBe(400)
    expect((await test.submit(['drawing'], { revision: '99' })).statusCode).toBe(409)
    expect((await test.submit(['drawing'], {}, test.as.ppc)).statusCode).toBe(403)
    expect((await test.submit(['drawing'], {}, test.as.director)).statusCode).toBe(403)
    expect(files.size).toBe(0)
  })

  it('shows the requested drawing to the Designer and the Director only', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit(['drawing', 'step'])
    const { drawing: pdf, step: model } = (await test.list()).pending[0].files
    const get = (id: string, headers: Record<string, string>) => test.app.inject({ url: `/api/attachments/${id}`, headers })
    expect((await get(model.id, test.as.director)).statusCode).toBe(200)
    expect((await get(pdf.id, test.as.designer)).statusCode).toBe(200)
    expect((await get(pdf.id, test.as.director)).statusCode).toBe(403)
    for (const headers of [test.as.ppc, test.as.quality]) expect((await get(model.id, headers)).statusCode).toBe(404)
  })

  it('lets the Designer withdraw it, which deletes the files and closes the Director\'s notice', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit(['drawing', 'dxf'])
    const { id } = (await test.list()).pending[0]
    expect((await test.post(`${id}/withdraw`, {}, test.as.designer)).json()).toEqual({ id, status: 'Withdrawn' })
    expect(files.size).toBe(0)
    expect(notices(test, 'revision-requested')[0].resolved_at).not.toBeNull()
    expect((await test.submit()).statusCode).toBe(200)
    expect((await test.post(`${id}/approve`, { decisions: [] })).statusCode).toBe(409)
  })
})

describe('the Director decides', () => {
  it('rejects with a reason: the drawing stays and the files are deleted', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit()
    const { id } = (await test.list()).pending[0]
    expect((await test.post(`${id}/reject`, { reason: '' })).statusCode).toBe(400)
    expect((await test.post(`${id}/reject`, { reason: 'Keep the current hole' }, test.as.designer)).statusCode).toBe(403)
    expect((await test.post(`${id}/reject`, { reason: 'Keep the current hole' })).statusCode).toBe(200)
    expect(test.design()).toMatchObject({ drawing, step, dxf })
    expect(test.design().revisions).toBeUndefined()
    expect(files.size).toBe(0)
    expect((await test.list()).decided[0]).toMatchObject({ status: 'Rejected', decisionReason: 'Keep the current hole', filesKept: false })
    expect(notices(test, 'revision-rejected')).toMatchObject([{ role: 'designer', body: expect.stringContaining('Keep the current hole') }])
    expect(test.mailer.sent).toHaveLength(0)
  })

  it('records only: replaces the drawing, keeps the order, and emails the vendor in the purchase order\'s own thread without a new PO', async () => {
    const state = world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })], undefined, {
      poCounter: { year: 2026, last: 7 },
      emails: [{ id: 'dispatch-1', kind: 'ORDER', vendorCode: 'V1', partIds: ['p1'], poNumber: 'PO-26-00007', subject: 'Purchase order PO-26-00007 · 5069-001-001 · Plate', messageId: '18f0a1b2c3d4e5f6', mode: 'google', at }],
    })
    const test = await setup(state)
    await test.submit(['drawing', 'step'])
    const response = await test.approve('record', { note: 'Same delivery date' })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().emails).toMatchObject([{ status: 'sent' }])
    const after = test.part()
    expect(after.ppc).toEqual(test.part().ppc)
    expect(flowOf(after)).toEqual(ordered)
    expect(after.rerouteRev).toBeUndefined()
    expect(after.drawing).toMatchObject({ name: '5069-001-001-rev1.pdf', rev: 1 })
    expect(after.step).toMatchObject({ name: '5069-001-001-rev1.stp' })
    // No revised DXF came, so the old one is gone and its slot is open.
    expect(after.dxf).toBeUndefined()
    expect(test.design().revisions).toMatchObject([{ rev: 0, drawing: { id: drawing.id }, step: { id: step.id }, dxf: { id: dxf.id }, reason: 'Hole moved by two millimetres', requestedBy: 'designer user', approvedBy: 'director user' }])
    expect(test.database.getState().poCounter).toEqual({ year: 2026, last: 7 })

    expect(test.mailer.sent).toHaveLength(1)
    const [sent] = test.mailer.sent
    expect(sent).toMatchObject({ to: 'apex@supplier.test', subject: 'Re: Purchase order PO-26-00007 · 5069-001-001 · Plate', thread: { root: '<dispatch-1@densotech.in>', reply: true, gmailThreadId: '18f0a1b2c3d4e5f6' } })
    expect(sent.text).toContain('This is not a new order. Purchase order PO-26-00007 stays as it is')
    expect(sent.text).toContain('Same delivery date')
    expect(sent.text).toContain('Drawing (PDF): https://drive.test/')
    expect(sent.text).toContain('3D model (STEP): https://drive.test/')
    expect(sent.text).toContain('The STEP and DXF files we sent earlier belong to the old drawing')
    expect(test.drive.linkShares).toHaveLength(2)
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'REVISION', poNumber: 'PO-26-00007', rev: 1, replyTo: 'dispatch-1', attachmentNames: ['5069-001-001-rev1.pdf', '5069-001-001-rev1.stp'] })
    expect(notices(test, 'revision-approved')).toMatchObject([{ role: 'designer', body: expect.stringContaining('DXF is open for upload') }])
    expect(notices(test, 'drawing-revised').map((row) => row.role)).toEqual(['ppc'])
  })

  it('keeps the test prefix inside the reply subject and sends no file links when the tick box is off', async () => {
    const emails = [{ id: 'dispatch-1', kind: 'ORDER', vendorCode: 'V1', partIds: ['p1'], poNumber: 'PO-26-00007', subject: '[TEST for apex@supplier.test] Purchase order PO-26-00007', messageId: 'checked in mailbox by PPC', mode: 'google', at }]
    const redirected = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })], undefined, { emails }), 'tests@denso.test')
    await redirected.submit()
    await redirected.approve('record')
    expect(redirected.mailer.sent[0]).toMatchObject({ to: 'tests@denso.test', subject: 'Re: [TEST for apex@supplier.test] Purchase order PO-26-00007' })
    // A typed mailbox reference is no Gmail thread.
    expect(redirected.mailer.sent[0].thread).toEqual({ root: '<dispatch-1@densotech.in>', reply: true })

    const quiet = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await quiet.submit()
    expect((await quiet.approve('record', { emailVendors: false })).json().emails).toEqual([])
    expect(quiet.mailer.sent).toHaveLength(0)
  })

  it('records only on an open RFQ: every vendor gets the PDF, never the CAD files', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: rfq } })]))
    await test.submit(['drawing', 'step', 'dxf'])
    await test.approve('record')
    expect(test.mailer.sent.map((mail) => mail.to).sort()).toEqual(['apex@supplier.test', 'bharat@supplier.test'])
    for (const mail of test.mailer.sent) { expect(mail.text).toContain('Please quote to Rev 1'); expect(mail.text).not.toContain('STEP') }
    expect(flowOf(test.part())).toEqual(rfq)
  })

  it('reports a failed revised-drawing email, retries it once with the same files, and tells the Director and PPC', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit()
    test.mailer.reject = true
    const [failed] = (await test.approve('record')).json().emails
    expect(failed.status).toBe('failed')
    // The approval stands.
    expect(test.part().drawing).toMatchObject({ rev: 1 })
    expect((await test.list()).emails[failed.dispatchId]).toMatchObject({ status: 'failed' })
    expect(notices(test, 'mail-failed').map((row) => row.role).sort()).toEqual(['director', 'ppc'])
    test.mailer.reject = false
    const retry = () => test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${failed.dispatchId}/retry`, headers: test.as.director })
    expect((await retry()).json().status).toBe('sent')
    expect((await retry()).json().status).toBe('sent')
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.drive.files).toHaveLength(1)
    expect(notices(test, 'mail-failed').every((row) => row.resolved_at)).toBe(true)
  })

  it('reorders an open purchase order: cancels it with the vendor and sends the full quantity back to PPC', async () => {
    const partly: VendorFlow = { ...ordered, deliveryStatus: 'Partially received' }
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: partly }, quality: { revision: 1, lots: [lot(1)], reworks: [], issues: [] } })], undefined, { poReservations: { p1: 'PO-26-00008' } }))
    await test.submit()
    const preview = await test.decide('reorder').then(({ id, decisions }) => test.post(`${id}/preview`, { decisions }))
    expect(preview.json().emails).toMatchObject([{ kind: 'CANCEL', vendorName: 'Apex', poNumber: 'PO-26-00007' }])
    expect(test.mailer.sent).toHaveLength(0)
    const response = await test.approve('reorder')
    expect(response.statusCode, response.body).toBe(200)
    const after = test.part()
    expect(after.ppc.route).toBe('Unassigned')
    expect(flowOf(after)).toBeUndefined()
    expect(after.rerouteRev).toBe(1)
    expect(history(after)).toMatchObject([{ reason: 'Cancelled', closedByRev: 1, cancellation: { kind: 'PO', email: { status: 'sent' } } }])
    expect(hasLiveLots(after)).toBe(false)
    expect(pieceLedger(after)).toMatchObject({ required: 4, ok: 0, awaiting: 0, originalPending: 4 })
    expect(routeLockReason(after)).toBeNull()
    expect(test.database.getState().poReservations).toEqual({})
    expect(test.mailer.sent).toMatchObject([{ subject: 'Order cancelled · PO-26-00007 · stop all work' }])
    expect(drawingLock(test.database.getState(), test.design())).toBeUndefined()
  })

  it('reorders at quotation: withdraws the open RFQs; a vendor chosen without a PO gets no email', async () => {
    const open = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: rfq } })]))
    await open.submit()
    await open.approve('reorder')
    expect(open.mailer.sent.map((mail) => [mail.to, mail.subject]).sort()).toEqual([['apex@supplier.test', 'Quotation request withdrawn · Model 5069 #1'], ['bharat@supplier.test', 'Quotation request withdrawn · Model 5069 #1']])
    expect(open.part().ppc).toMatchObject({ route: 'Unassigned' })

    const winner = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: chosen } })]))
    await winner.submit()
    await winner.approve('reorder')
    expect(winner.mailer.sent.map((mail) => mail.to)).toEqual(['bharat@supplier.test'])
    expect(history(winner.part()).map((item) => item.cancellation?.kind)).toEqual(['RFQ', 'Winner'])
    expect(routeLockReason(winner.part())).toBeNull()
  })

  it('reorders a received part: old pieces are obsolete, the order leaves Receiving but stays in history, and PPC can route it', async () => {
    const quality = { revision: 4, lots: [lot(4, { verdict: verdict(2, 1, 1) as never })], reworks: [{ id: 'r1', lotId: 'l1', qty: 1 } as never], issues: [], reorderBacklog: { qty: 1, lotIds: [] } }
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: received }, quality })]))
    await test.submit()
    const response = await test.approve('reorder')
    expect(response.statusCode, response.body).toBe(200)
    expect(test.mailer.sent).toHaveLength(0)
    const after = test.part()
    expect(after.ppc).toMatchObject({ route: 'Unassigned', vendorHistory: [{ reason: 'Drawing revision', closedByRev: 1, flow: { poNumber: 'PO-26-00007', orderQty: 4, deliveryStatus: 'Received' } }] })
    expect(after.quality).toMatchObject({ reworks: [], issues: [], obsolete: [{ rev: 1, reworks: [{ id: 'r1' }], reorderBacklog: { qty: 1 } }], lots: [{ supersededByRev: 1, supersededBy: 'director user' }] })
    expect(after.quality!.reorderBacklog).toBeUndefined()
    expect(pieceLedger(after)).toMatchObject({ required: 4, ok: 0, atVendor: 0, reworkToConfirm: 0, rejectToConfirm: 0, reordered: 0 })
    expect(notices(test, 'drawing-revised').map((row) => [row.role, row.title])).toEqual([['ppc', '5069-001-001 revised to Rev 1: route it again'], ['quality', '5069-001-001: pieces obsolete']])

    // PPC takes it in-house on the main page.
    const sheet = (await test.app.inject({ url: '/api/workspace', headers: test.as.ppc })).json()
    const row = sheet.parts[0]
    expect(sheet.revisions.p1.past).toMatchObject([{ rev: 0 }])
    const { quality: _quality, units: _units, designId: _design, rerouteRev: _rev, retiredStepIds: _steps, ...sent } = row
    const saved = await test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: test.as.ppc, payload: { sheet: 'PPC', reason: '', parts: [{ ...sent, ppc: { ...row.ppc, route: 'In-house' } }] } })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(test.part()).toMatchObject({ ppc: { route: 'In-house' }, rerouteRev: 1, quality: { obsolete: [{ rev: 1 }] } })

    // Superseded pieces stay visible to Quality as history.
    const board = (await test.app.inject({ url: '/api/quality/board', headers: test.as.quality })).json()
    expect(board.parts[0]).toMatchObject({ lots: [], supersededLots: [{ supersededByRev: 1 }], drawing: { rev: 1 } })
  })

  it('records only on a received part: nothing but the drawing changes', async () => {
    const quality = { revision: 4, lots: [lot(4, { verdict: verdict(4) as never })], reworks: [], issues: [] }
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: received }, quality })]))
    await test.submit()
    const before = test.part()
    await test.approve('record')
    const after = test.part()
    expect(after.ppc).toEqual(before.ppc)
    expect(after.quality).toEqual(before.quality)
    expect(after.drawing).toMatchObject({ rev: 1 })
    expect(test.mailer.sent).toHaveLength(0)
    expect(notices(test, 'drawing-revised').map((row) => row.role)).toEqual(['ppc', 'quality'])
  })

  it('reorders in-house work: removes its jobs, keeps the machine\'s worked time, and never reuses their ids', async () => {
    const machine = '22222222-2222-4222-8222-222222222222'
    const startedAt = new Date(Date.now() - 10 * 60_000).toISOString()
    const test = await setup(world([copy('5069', { ppc: { route: 'In-house', material: { status: 'Received' } as never, operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30' }] } })], undefined, {
      shopMachines: [{ id: machine, code: 'CNC-1', type: 'CNC', status: 'Active', revision: 0, createdAt: '', createdBy: '', workedSeconds: 100 } as never],
      machineJobs: { 'p1/op-1': { machineId: machine, status: 'Running', startedAt, completedPieces: 1, actualSeconds: 40 }, 'p1/op-2': { machineId: machine, status: 'Queued', completedPieces: 0, actualSeconds: 0 } },
    }))
    await test.submit()
    const response = await test.approve('reorder')
    expect(response.statusCode, response.body).toBe(200)
    const state = test.database.getState()
    expect(state.machineJobs).toEqual({})
    const worked = (state.shopMachines![0] as { workedSeconds?: number }).workedSeconds!
    expect(worked).toBeGreaterThanOrEqual(700)
    expect(worked).toBeLessThan(720)
    expect(state.machineWorkEvents![0]).toMatchObject({ key: 'p1/op-1', action: 'Stop', reason: 'Drawing revision 1' })
    expect(test.part().ppc).toEqual({ route: 'Unassigned' })
    expect(usedStepIds(state, test.part()).sort()).toEqual(['op-1', 'op-2'])
  })

  it('keeps in-house work running when only recorded', async () => {
    const jobs = { 'p1/op-1': { status: 'Finished' as const, completedPieces: 4, actualSeconds: 40 } }
    const test = await setup(world([copy('5069', { ppc: { route: 'In-house', operations: [{ id: 'op-1', type: 'CNC', hoursPerPiece: '0:30' }] } })], undefined, { machineJobs: jobs }))
    await test.submit()
    expect((await test.approve('record')).statusCode).toBe(200)
    expect(test.database.getState().machineJobs).toEqual(jobs)
    expect(test.part().ppc.route).toBe('In-house')
  })

  it('decides each order on its own; an order with nothing sent takes the drawing by itself, a completed one keeps the old', async () => {
    const test = await setup(world([
      copy('5069', { ppc: { route: 'Vendor', vendor: ordered } }), copy('5069-2', { ppc: { route: 'Vendor', vendor: received }, quality: { revision: 1, lots: [lot(4)], reworks: [], issues: [] } }),
      copy('5069-3'), copy('5069-4', { ppc: { route: 'Vendor', vendor: received } }),
    ], [order('5069'), order('5069-2', { status: 'On hold', serials: [3, 4] }), order('5069-3', { serials: [5, 6] }), order('5069-4', { status: 'Completed', serials: [7, 8] })]))
    await test.submit()
    expect((await test.list()).pending[0].orders.map((row: { orderCode: string; choice: boolean }) => [row.orderCode, row.choice])).toEqual([['5069', true], ['5069-2', true], ['5069-3', false]])
    expect((await test.approve({ '5069': 'record', '5069-2': 'reorder' })).statusCode).toBe(200)
    expect(flowOf(test.part())).toEqual(ordered)
    expect(test.part('p1-5069-2').ppc.route).toBe('Unassigned')
    expect(test.part('p1-5069-3').drawing).toMatchObject({ rev: 1 })
    expect(test.part('p1-5069-4').drawing).toEqual(drawing)
    expect((await test.list()).decided[0].outcomes).toMatchObject([{ orderCode: '5069', outcome: 'record' }, { orderCode: '5069-2', outcome: 'reorder' }, { orderCode: '5069-3', outcome: 'auto' }])
  })

  it('refuses Reorder once the assembly is being built, but still records', async () => {
    const quality = { revision: 1, lots: [lot(4, { verdict: verdict(4) as never })], reworks: [], issues: [] }
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: received }, quality })], undefined, { assemblyBuilds: { '5069:001:1': { machineCode: '5069', assemblyCode: '001', serial: 1, startedAt: at, startedBy: 'Assembly user' } as never } }))
    await test.submit()
    expect((await test.list()).pending[0].orders[0].reorderBlocked).toContain('already being built')
    const refused = await test.approve('reorder')
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error).toContain('only Record only is possible')
    expect((await test.approve('record')).statusCode).toBe(200)
  })

  it('refuses a decision on orders that moved on, one left out, and an email still on its way', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit()
    const { id, decisions } = await test.decide('record')
    expect((await test.post(`${id}/approve`, { decisions: [] })).json().error).toContain('Choose Record only or Reorder')
    expect((await test.post(`${id}/approve`, { decisions: [...decisions, { ...decisions[0], orderCode: '5069-9' }] })).statusCode).toBe(409)
    expect((await test.post(`${id}/approve`, { decisions }, test.as.ppc)).statusCode).toBe(403)
    const state = test.database.getState()
    test.database.setState({ ...state, parts: state.parts.map((part) => ({ ...part, revision: part.revision! + 1 })) })
    const stale = await test.post(`${id}/approve`, { decisions })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().error).toContain('changed after you opened this request')
    await test.database.pool.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), '5069', 'ORDER', 'V1', 'uncertain', 'PO-26-00007', JSON.stringify({ lines: [{ partId: 'p1' }] })])
    expect((await test.approve('record')).json().error).toContain('may already have reached the vendor')
    expect(test.part().drawing).toEqual(drawing)
  })

  it('opens the empty CAD slots until each is filled once, then locks them again; the next revision counts on', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit()
    await test.approve('record', { emailVendors: false })
    const upload = async (type: 'STEP' | 'DXF' | 'PDF') => {
      const form = await multipart({}, [{ field: 'file', name: `5069-001-001 new.${type === 'STEP' ? 'stp' : type.toLowerCase()}`, content: type === 'DXF' ? dxfFixture() : type === 'PDF' ? pdfFixture() : Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n') }])
      return test.app.inject({ method: 'POST', url: `/api/parts/p1/attachments?type=${type}&revision=${test.design().revision}&reason=Better%20file`, ...form, headers: { ...form.headers, ...test.as.designer } })
    }
    const view = async () => (await test.app.inject({ url: '/api/workspace', headers: test.as.designer })).json().designParts[0]
    expect((await view()).lateCadUpload).toEqual(['STEP', 'DXF'])
    expect((await upload('PDF')).statusCode).toBe(409)
    expect((await upload('DXF')).statusCode).toBe(200)
    expect((await upload('DXF')).statusCode).toBe(409)
    expect((await view()).lateCadUpload).toEqual(['STEP'])
    // A file uploaded afterwards is never emailed.
    expect(test.mailer.sent).toHaveLength(0)
    await test.submit()
    expect((await test.list()).pending[0]).toMatchObject({ rev: 2 })
    await test.approve('record', { emailVendors: false })
    expect(test.design().revisions!.map((item) => item.rev)).toEqual([0, 1])
    expect(test.design().drawing).toMatchObject({ rev: 2 })
    // Earlier drawings stay viewable for PPC; the original PDF download stays the Designer's.
    expect((await test.app.inject({ url: `/api/attachments/${step.id}`, headers: test.as.ppc })).statusCode).toBe(200)
  })

  it('lets a re-routed part be replaced directly again without a new number', async () => {
    const test = await setup(world([copy('5069', { ppc: { route: 'Vendor', vendor: ordered } })]))
    await test.submit()
    await test.approve('reorder')
    const form = await multipart({}, [{ field: 'file', name: '5069-001-001 fixed.pdf', content: pdfFixture() }])
    const response = await test.app.inject({ method: 'POST', url: `/api/parts/p1/attachments?type=PDF&revision=${test.design().revision}&reason=Typing%20error`, ...form, headers: { ...form.headers, ...test.as.designer } })
    expect(response.statusCode, response.body).toBe(200)
    expect(test.design()).toMatchObject({ drawing: { name: '5069-001-001 fixed.pdf', rev: 1 }, revisions: [{ rev: 0 }] })
  })
})
