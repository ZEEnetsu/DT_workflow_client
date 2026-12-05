import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { notify } from '../../src/modules/notifications/application/notify.js'
import type { MailDeps } from '../../src/modules/procurement/application/send-mail.js'
import type { OutgoingMail } from '../../src/modules/procurement/application/ports.js'
import { NOTICE_MAX_ATTEMPTS, retryNoticeDispatches } from '../../src/modules/workflow/application/cancel-mail.js'
import { vendorHistoryOf, type ArchivedOrder } from '../../src/modules/workflow/application/quality.js'
import { defaultVendor, emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { FakeDrive, FakeMailer, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const at = '2026-10-10T05:00:00.000Z'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const quote = (vendorCode: string) => ({ vendorCode, price: '150', expectedDate: '2026-12-30' })
const ordered: VendorFlow = { ...defaultVendor(), selectedVendorCodes: ['V1'], rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [quote('V1')], winningVendorCode: 'V1', orderSentAt: at, orderDate: '2026-10-10', poNumber: 'PO-26-00007', deliveryStatus: 'Ordered', orderQty: 2 }
const part = (n: number, vendor: VendorFlow): PartRecord => ({
  id: `p${n}`, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${n}`, partName: `Plate ${n}`, assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, revision: 2, ppc: { route: 'Vendor', vendor },
})
/** p1, p2 on PO-26-00007 to Apex; p3 chosen from Apex, not ordered; p4 with RFQs at Apex and Bharat. */
const world = (status: 'Active' | 'Completed' = 'Active'): WorkflowState => ({
  ...emptyState(), vendors: [{ code: 'V1', name: 'Apex', email: 'apex@supplier.test' }, { code: 'V2', name: 'Bharat', email: 'bharat@supplier.test' }],
  machines: [{ code: '5069', name: 'Press', status, serials: [1], publishedAt: at }],
  parts: [
    part(1, ordered), part(2, ordered),
    part(3, { ...defaultVendor(), selectedVendorCodes: ['V1'], rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [quote('V1')], winningVendorCode: 'V1', winnerChosenAt: at }),
    part(4, { ...defaultVendor(), selectedVendorCodes: ['V1', 'V2'], rfqSentAt: at, rfqSentTo: { V1: at, V2: '2026-10-11T05:00:00.000Z' }, quotes: [quote('V1')] }),
  ],
  poReservations: { p3: 'PO-26-00009' },
})

/** Rejects (a 4xx from the provider, so certainly not delivered) while `reject` is set. */
class RejectingMailer extends FakeMailer {
  reject = false
  async send(mail: OutgoingMail) {
    if (this.reject) throw Object.assign(new Error('Recipient mailbox full'), { code: 452 })
    return super.send(mail)
  }
}
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())) })

async function setup(state = world(), purchaseMailer?: FakeMailer) {
  const database = workflowPool(state)
  const mailer = new RejectingMailer()
  const mail: MailDeps = { mode: 'google', mailer, drive: new FakeDrive() }
  const { app } = await testApp({ pool: database.pool, mail, ...(purchaseMailer ? { purchaseMail: { mode: 'google', mailer: purchaseMailer } as const } : {}) }); apps.push(app)
  const director = await signIn(app, 'director')
  const ppc = await signIn(app, 'ppc')
  const cancel = (payload: Record<string, unknown>, headers = director) => app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/cancel', headers, payload })
  const lines = (...ids: string[]) => ids.map((partId) => ({ partId, revision: 2 }))
  return { app, database, mailer, mail, director, ppc, cancel, lines }
}
const flow = (state: WorkflowState, id: string) => state.parts.find((item) => item.id === id)!.ppc.vendor as VendorFlow
const archive = (state: WorkflowState, id: string): ArchivedOrder[] => vendorHistoryOf(state.parts.find((item) => item.id === id)!)

describe('Director cancellation over HTTP', () => {
  it('keeps MFG cancellation notices on PPC when Purchase has a separate sender', async () => {
    const purchaseMailer = new FakeMailer()
    const test = await setup(world(), purchaseMailer)
    expect((await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'Changed order' })).statusCode).toBe(200)
    expect(test.mailer.sent).toHaveLength(1)
    expect(purchaseMailer.sent).toHaveLength(0)
  })
  it('is the Director’s alone: PPC can neither read nor cancel vendor orders', async () => {
    const test = await setup()
    expect((await test.app.inject({ url: '/api/projects/5069/vendor-orders', headers: test.ppc })).statusCode).toBe(403)
    expect((await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'x' }, test.ppc)).statusCode).toBe(403)
    const view = (await test.app.inject({ url: '/api/projects/5069/vendor-orders', headers: test.director })).json()
    expect(view.orders.map((group: { poNumber: string }) => group.poNumber)).toEqual(['PO-26-00007'])
    expect(view.chosen[0].lines.map((line: { partId: string }) => line.partId)).toEqual(['p3'])
    expect(view.rfqs.map((group: { vendorName: string }) => group.vendorName)).toEqual(['Apex', 'Bharat'])
  })

  it('cancels part of a purchase order: emails the vendor, archives, notifies PPC, Quality and Assembly', async () => {
    const test = await setup()
    const preview = await test.app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/preview', headers: test.director, payload: { kind: 'PO', vendorCode: 'V1', partIds: ['p1'], note: 'Please <hold> material' } })
    expect(preview.json().subject).toBe('Order cancelled · PO-26-00007 · stop all work')
    expect(preview.json().html).toContain('Please &lt;hold&gt; material')
    const response = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'Client changed the design', note: 'Please <hold> material' })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().email).toMatchObject({ status: 'sent', to: 'apex@supplier.test' })
    // The email the vendor got matches the preview: parts and quantities, the note, never the internal reason or a price.
    expect(test.mailer.sent).toHaveLength(1)
    const [sent] = test.mailer.sent
    expect(sent).toMatchObject({ to: 'apex@supplier.test', subject: 'Order cancelled · PO-26-00007 · stop all work', html: preview.json().html })
    expect(sent.text).toContain('Please stop all work on these items immediately.')
    expect(sent.text).toContain('The remaining 1 item on PO-26-00007 stay on order.')
    for (const leak of ['Client changed the design', '₹', '150']) expect(sent.html + sent.text).not.toContain(leak)

    const state = test.database.getState()
    expect(flow(state, 'p1')).toEqual(defaultVendor())
    expect(flow(state, 'p2').poNumber).toBe('PO-26-00007')
    expect(state.parts.find((item) => item.id === 'p1')!.revision).toBe(3)
    const [archived] = archive(state, 'p1')
    expect(archived).toMatchObject({ reason: 'Cancelled', flow: { poNumber: 'PO-26-00007', orderQty: 2 }, cancellation: { kind: 'PO', vendorCode: 'V1', reason: 'Client changed the design', note: 'Please <hold> material', email: { status: 'sent' } } })
    expect(state.emails[0]).toMatchObject({ kind: 'CANCEL', partIds: ['p1'], vendorCode: 'V1', machineCode: '5069', vendorName: 'Apex', poNumber: 'PO-26-00007', subject: sent.subject, lines: [{ partNo: '5069-001-001', quantity: 2 }], attachmentNames: [], messageId: 'msg-1', mode: 'google' })
    expect(state.audit[0]).toMatchObject({ role: 'Director', machineCode: '5069', partId: 'p1', reason: 'Client changed the design', cancellation: { kind: 'PO' } })
    expect((state.audit[0].changes as { field: string }[]).map((change) => change.field)).toEqual(['Purchase order', 'Vendor', 'Cancelled parts', 'Email'])
    const notices = test.database.getNotifications().filter((notice) => notice.type === 'order-cancelled')
    expect(notices.map((notice) => notice.role)).toEqual(['ppc', 'quality', 'assembly'])
    expect(notices[0].body).toContain('Reason: Client changed the design')
    for (const notice of notices.slice(1)) for (const leak of ['PO-26', 'Client changed', '₹']) expect(String(notice.body) + String(notice.title)).not.toContain(leak)
    expect(String(notices[2].body)).not.toContain('Apex')
    expect(test.database.getDispatches()).toMatchObject([{ kind: 'CANCEL', status: 'sent', po_number: 'PO-26-00007', outcome: { attempts: 1 } }])
    // The cancelled entry shows under Vendor orders with its email status.
    expect(response.json().cancelled).toMatchObject([{ kind: 'PO', poNumber: 'PO-26-00007', vendorName: 'Apex', email: { status: 'sent' }, lines: [{ partId: 'p1' }] }])
  })

  it('withdraws one RFQ with a WITHDRAW email, and a chosen vendor without any email', async () => {
    const test = await setup()
    const withdrawn = await test.cancel({ kind: 'RFQ', vendorCode: 'V2', lines: test.lines('p4'), reason: 'Too far away' })
    expect(withdrawn.statusCode, withdrawn.body).toBe(200)
    expect(test.mailer.sent.map((mail) => [mail.to, mail.subject])).toEqual([['bharat@supplier.test', 'Quotation request withdrawn · Model 5069 #1']])
    expect(test.mailer.sent[0].text).toContain('Please do not quote')
    expect(flow(test.database.getState(), 'p4')).toMatchObject({ selectedVendorCodes: ['V1'], rfqSentTo: { V1: at } })
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'WITHDRAW', vendorCode: 'V2' })

    const chosen = await test.cancel({ kind: 'Winner', vendorCode: 'V1', lines: test.lines('p3'), reason: 'Wrong vendor', note: 'ignored' })
    expect(chosen.statusCode, chosen.body).toBe(200)
    expect(chosen.json().email).toBeUndefined()
    expect(test.mailer.sent).toHaveLength(1)
    const state = test.database.getState()
    expect(flow(state, 'p3')).toEqual(defaultVendor())
    expect(archive(state, 'p3')[0].cancellation).toEqual(expect.objectContaining({ kind: 'Winner' }))
    expect(archive(state, 'p3')[0].cancellation?.note).toBeUndefined()
    // The PO number held for its unsent single order is released.
    expect(state.poReservations).toEqual({})
    expect(test.database.getNotifications().filter((notice) => notice.type === 'order-cancelled').map((notice) => notice.role)).toEqual(['ppc', 'quality', 'assembly', 'ppc', 'quality', 'assembly'])
  })

  it('refuses stale revisions, received lines, a completed order, and parts whose RFQ or PO email is uncertain', async () => {
    const test = await setup()
    expect((await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: [{ partId: 'p1', revision: 1 }], reason: 'Vendor is late' })).statusCode).toBe(409)
    const state = world()
    state.parts[1] = part(2, { ...ordered, deliveryStatus: 'Received', receivedDate: '2026-10-12' })
    test.database.setState(state)
    expect((await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p2'), reason: 'Vendor is late' })).json().error).toMatch(/was received/)
    // An uncertain combined order email for p3 may already be with the vendor.
    const id = randomUUID()
    await test.database.pool.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, '5069', 'ORDER', 'V1', 'uncertain', 'PO-26-00009', JSON.stringify({ lines: [{ partId: 'p3' }], recipient: { name: 'Apex' } })])
    const refused = await test.cancel({ kind: 'Winner', vendorCode: 'V1', lines: test.lines('p3'), reason: 'Wrong vendor' })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error).toMatch(/check the sending mailbox/)
    expect(flow(test.database.getState(), 'p3').winningVendorCode).toBe('V1')
    test.database.setState(world('Completed'))
    expect((await test.cancel({ kind: 'RFQ', vendorCode: 'V2', lines: test.lines('p4'), reason: 'Too far away' })).json().error).toMatch(/completed order/)
    expect(test.mailer.sent).toHaveLength(0)
  })

  it('takes an optional reason, checked when given, and a note of at most 1,000 characters, stored cleaned', async () => {
    const test = await setup()
    const refused = async (payload: Record<string, unknown>, message: string) => {
      const response = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'Client changed the design', ...payload })
      expect(response.statusCode, JSON.stringify(payload)).toBe(400)
      expect(response.json().error).toBe(message)
    }
    await refused({ reason: 'x' }, 'Write a short reason in words (at least 4 characters).')
    await refused({ reason: '1234' }, 'Write a short reason in words (at least 4 characters).')
    await refused({ reason: 'r'.repeat(501) }, 'Reason can be at most 500 characters.')
    await refused({ reason: 'Late\u200b vendor' }, 'Reason contains hidden characters. Retype it.')
    await refused({ note: 'n'.repeat(1001) }, 'Note to the vendor can be at most 1000 characters.')
    await refused({ note: 'Stop\u202e work' }, 'Note to the vendor contains hidden characters. Retype it.')
    await refused({ extra: true }, 'Unknown field in the request: extra.')
    const preview = await test.app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/preview', headers: test.director, payload: { kind: 'PO', vendorCode: 'V1', partIds: ['p1'], note: 'n'.repeat(1001) } })
    expect(preview.json().error).toBe('Note to the vendor can be at most 1000 characters.')
    expect(test.mailer.sent).toHaveLength(0)
    const saved = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: '  Client   changed the design ', note: ' Please hold \r\nthe material \n\n' })
    expect(saved.statusCode, saved.body).toBe(200)
    expect(archive(test.database.getState(), 'p1')[0].cancellation).toMatchObject({ reason: 'Client changed the design', note: 'Please hold\nthe material' })
  })

  it('cancels without a reason: kept as blank, and the PPC notice names none', async () => {
    const test = await setup()
    const left = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1') })
    expect(left.statusCode, left.body).toBe(200)
    expect(archive(test.database.getState(), 'p1')[0].cancellation).toMatchObject({ reason: '' })
    const blank = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p2'), reason: '' })
    expect(blank.statusCode, blank.body).toBe(200)
    expect(archive(test.database.getState(), 'p2')[0].cancellation).toMatchObject({ reason: '' })
    const notices = test.database.getNotifications().filter((notice) => notice.type === 'order-cancelled' && notice.role === 'ppc')
    expect(notices).toHaveLength(2)
    for (const notice of notices) expect(notice.body).not.toContain('Reason')
  })

  it('supersedes unsent combined emails containing the cancelled parts and resolves their reminders', async () => {
    const test = await setup()
    const failed = randomUUID(), other = randomUUID()
    const insert = (id: string, status: string, partIds: string[]) => test.database.pool.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, '5069', 'ORDER', 'V1', status, 'PO-26-00010', JSON.stringify({ lines: partIds.map((partId) => ({ partId })), recipient: { name: 'Apex' } })])
    await insert(failed, 'failed', ['p3', 'p9'])
    await insert(other, 'failed', ['p9'])
    await notify(test.database.pool, { role: 'ppc', kind: 'reminder', type: 'mail-failed', severity: 'danger', title: 'x', body: 'x', link: '/ppc/orders', dedupeKey: `mail:${failed}` })
    expect((await test.cancel({ kind: 'Winner', vendorCode: 'V1', lines: test.lines('p3'), reason: 'Re-source' })).statusCode).toBe(200)
    expect(test.database.getDispatches().map((row) => [row.id, row.status])).toEqual([[failed, 'superseded'], [other, 'failed']])
    expect(test.database.getNotifications().find((notice) => notice.dedupe_key === `mail:${failed}`)?.resolved_at).toBeTruthy()
  })

  it('reports a failed email to the Director and PPC, and a retry sends it exactly once', async () => {
    const test = await setup()
    test.mailer.reject = true
    const response = await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1', 'p2'), reason: 'Order moved in-house' })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().email).toMatchObject({ status: 'failed', error: "The mail service refused this email. Check the vendor's email address, then try again." })
    // The cancellation took effect anyway.
    let state = test.database.getState()
    expect(flow(state, 'p1')).toEqual(defaultVendor())
    expect(archive(state, 'p2')[0].cancellation?.email?.status).toBe('failed')
    const [dispatch] = test.database.getDispatches()
    const alerts = test.database.getNotifications().filter((notice) => notice.dedupe_key === `mail:${dispatch.id}`)
    expect(alerts.map((notice) => [notice.role, notice.link])).toEqual([['director', '/director/projects/5069'], ['ppc', '/ppc/receiving']])
    expect(alerts[0].title).toBe('Cancellation email for PO-26-00007 to Apex not sent')

    test.mailer.reject = false
    const retry = () => test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${dispatch.id}/retry`, headers: test.ppc })
    const [first, second] = await Promise.all([retry(), retry()])
    expect([first.statusCode, second.statusCode]).toEqual([200, 200])
    expect([first.json().status, second.json().status]).toEqual(['sent', 'sent'])
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].text).not.toContain('remaining')
    state = test.database.getState()
    expect(state.emails.filter((email) => email.kind === 'CANCEL')).toHaveLength(1)
    expect(archive(state, 'p1')[0].cancellation?.email?.status).toBe('sent')
    expect(test.database.getNotifications().filter((notice) => notice.dedupe_key === `mail:${dispatch.id}`).every((notice) => notice.resolved_at)).toBe(true)
    expect(test.database.getDispatches()[0]).toMatchObject({ status: 'sent', outcome: { attempts: 2 } })
    // Quality and Assembly cannot retry; RFQ/PO mailbox review refuses a cancellation email.
    expect((await test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${dispatch.id}/retry`, headers: await signIn(test.app, 'quality') })).statusCode).toBe(403)
    expect((await test.app.inject({ method: 'POST', url: `/api/mail/dispatches/${dispatch.id}/reconcile`, headers: test.ppc, payload: { delivery: 'sent', mailboxChecked: true, messageId: 'x' } })).statusCode).toBe(409)
  })

  it('settles an uncertain email by mailbox review, and the job retries failed ones up to the limit', async () => {
    const test = await setup()
    // A provider error without a 4xx status leaves delivery unknown.
    test.mailer.failFor.add('apex@supplier.test')
    const uncertain = (await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'Vendor is late' })).json().email
    expect(uncertain.status).toBe('uncertain')
    expect((await test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${uncertain.dispatchId}/retry`, headers: test.director })).json().status).toBe('uncertain')
    const reviewed = await test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${uncertain.dispatchId}/reconcile`, headers: test.director, payload: { outcome: 'sent', messageId: '<abc@mail>' } })
    expect(reviewed.json()).toMatchObject({ status: 'sent', messageId: '<abc@mail>' })
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'CANCEL', messageId: '<abc@mail>' })
    expect((await test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${uncertain.dispatchId}/reconcile`, headers: test.director, payload: { outcome: 'sent' } })).statusCode).toBe(409)

    test.mailer.failFor.clear()
    test.mailer.reject = true
    const failed = (await test.cancel({ kind: 'RFQ', vendorCode: 'V2', lines: test.lines('p4'), reason: 'Too far away' })).json().email
    expect(failed.status).toBe('failed')
    // Still rejected: the job keeps trying until the attempt limit, then leaves it for a manual Retry.
    for (let run = 2; run <= NOTICE_MAX_ATTEMPTS; run++) expect(await retryNoticeDispatches(test.database.pool, test.mail)).toEqual({ sent: 0, failed: 1 })
    expect(await retryNoticeDispatches(test.database.pool, test.mail)).toEqual({ sent: 0, failed: 0 })
    test.mailer.reject = false
    expect((await test.app.inject({ method: 'POST', url: `/api/cancellations/dispatches/${failed.dispatchId}/retry`, headers: test.director })).json().status).toBe('sent')
    expect(test.mailer.sent.map((mail) => mail.subject)).toEqual(['Quotation request withdrawn · Model 5069 #1'])
  })

  it('declines a PPC cancellation request: clears it, closes the Director notice and tells PPC', async () => {
    const state = world()
    state.parts[2] = part(3, { ...(state.parts[2].ppc.vendor as VendorFlow), cancelRequest: { at, by: 'ppc user', byId: 'u-ppc', reason: 'Vendor is unresponsive' } })
    const test = await setup(state)
    await notify(test.database.pool, { role: 'director', kind: 'reminder', type: 'cancel-requested', severity: 'warning', title: 'x', body: 'x', link: '/director/projects/5069?line=p3', dedupeKey: 'cancel-requested:p3' })
    const view = (await test.app.inject({ url: '/api/projects/5069/vendor-orders', headers: test.director })).json()
    expect(view.chosen[0].lines[0].cancelRequest).toMatchObject({ reason: 'Vendor is unresponsive' })
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/requests/p3/dismiss', headers: test.ppc })).statusCode).toBe(403)
    const dismissed = await test.app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/requests/p3/dismiss', headers: test.director })
    expect(dismissed.statusCode, dismissed.body).toBe(200)
    expect(dismissed.json().chosen[0].lines[0].cancelRequest).toBeUndefined()
    const saved = test.database.getState().parts.find((item) => item.id === 'p3')!
    expect(saved.revision).toBe(3)
    expect((saved.ppc.vendor as VendorFlow).winningVendorCode).toBe('V1')
    const notices = test.database.getNotifications()
    expect(notices.find((notice) => notice.dedupe_key === 'cancel-requested:p3')?.resolved_at).toBeTruthy()
    expect(notices.find((notice) => notice.type === 'cancel-request-declined')).toMatchObject({ role: 'ppc', title: 'Cancellation request declined' })
    expect((await test.app.inject({ method: 'POST', url: '/api/projects/5069/vendor-orders/requests/p3/dismiss', headers: test.director })).statusCode).toBe(409)
    // Cancelling clears an open request too.
    const again = world()
    again.parts[0] = part(1, { ...ordered, cancelRequest: { at, by: 'ppc user', byId: 'u-ppc', reason: 'Late' } })
    test.database.setState(again)
    await test.cancel({ kind: 'PO', vendorCode: 'V1', lines: test.lines('p1'), reason: 'Late' })
    expect(flow(test.database.getState(), 'p1').cancelRequest).toBeUndefined()
    expect(archive(test.database.getState(), 'p1')[0].flow.cancelRequest).toBeUndefined()
  })
})
