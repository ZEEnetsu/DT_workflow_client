import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { orderQuantity } from '../../src/modules/workflow/application/quality.js'
import { demoMachines, emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'
import { PreviewDrive, PreviewMailer } from '../../src/modules/procurement/infrastructure/preview.js'
import type { MailDeps } from '../../src/modules/procurement/application/send-mail.js'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({
  getPrivate: async (key: string) => {
    if (key === 'attachments/missing.png') throw new Error('Stored file not found.')
    if (key.includes('unreadable')) throw new Error("EACCES: permission denied, open 'C:\\srv\\outbox\\files\\drawing.pdf'")
    // Large CAD files, to fill an email: 10 MB each.
    if (key.includes('big-')) return Buffer.alloc(10 * 1024 * 1024, 1)
    // A tiny valid PNG stands in for a workbook preview picture.
    if (key.endsWith('.png')) return (await import('../../src/modules/procurement/infrastructure/email-images.js')).placeholderImage('x').content
    return Buffer.from('%PDF-1.4 test drawing')
  },
}))
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { vi.useRealTimers(); await Promise.all(apps.splice(0).map((app) => app.close())) })

function part(n: number, vendors = ['VEN-001'], machineCode = '5069'): PartRecord {
  return { id: `part-${machineCode}-${n}`, machineCode, kind: 'MFG', partNo: `${machineCode}-00${n > 3 ? 2 : 1}-00${n}`, partName: `Mounting plate ${n}`, assemblyName: n > 3 ? 'Head' : 'Base', priority: 'Normal', quantity: n, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Designer', revision: 1, drawing: { id: `pdf-${n}`, name: `plate-${n}.pdf`, type: 'PDF', attachedAt: '2026-10-01' }, ppc: { route: 'Vendor', vendor: { selectedVendorCodes: vendors, rfqSubject: 'CUSTOM SUBJECT', rfqBody: 'CUSTOM BODY', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' } } }
}
function orderPart(n: number, code = 'VEN-001') {
  const value = part(n, [code])
  value.ppc.vendor = { selectedVendorCodes: [code], rfqSentTo: { [code]: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: code, price: String(n * 500), expectedDate: `2026-10-${10 + n}` }], winningVendorCode: code, orderDate: '', deliveryStatus: 'Not ordered' }
  return value
}
/** One vendor at an agreed price, no RFQ: the direct-order path. */
function directPart(n: number, code = 'VEN-001') {
  const value = part(n, [code])
  value.ppc.vendor = { sourcing: 'Direct', selectedVendorCodes: [code], quotes: [{ vendorCode: code, price: String(n * 300), expectedDate: `2026-11-${10 + n}` }], winningVendorCode: code, orderDate: '', deliveryStatus: 'Not ordered' }
  return value
}
async function setup(parts: PartRecord[], redirectTo?: string, mail?: MailDeps, autoMailTerms = true) {
  const state = { ...emptyState(), machines: demoMachines }; state.parts = parts
  state.vendors = state.vendors.map((vendor, i) => ({ ...vendor, email: `vendor-${i + 1}@supplier.test` }))
  const database = workflowPool(state)
  const app = await testApp({ pool: database.pool, redirectTo, mail, autoMailTerms }); apps.push(app.app)
  const headers = await signIn(app.app, 'ppc')
  const request = (kind = 'rfq', requestId = randomUUID(), excludedPartIds: string[] = []) => app.app.inject({ method: 'POST', url: `/api/mail/${kind}/batch`, headers, payload: { machineCode: '5069', requestId, excludedPartIds } })
  return { ...app, database, headers, request }
}

describe('combined vendor mail', () => {
  it('requires reviewed terms, enforces 250 words, and sends the material contract in text and HTML', async () => {
    const test = await setup([orderPart(1)], undefined, undefined, false)
    const payload = { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [], onlyPartIds: [orderPart(1).id] }
    const send = (termsByVendor?: unknown) => test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers: test.headers, payload: { ...payload, requestId: randomUUID(), ...(termsByVendor ? { termsByVendor } : {}) } })
    expect((await send()).statusCode).toBe(400)
    const terms = { 'VEN-001': { instruction: 'Return unused material with the finished parts.', materials: { [orderPart(1).id]: { source: 'house', specification: 'EN8 round bar', quantity: 10, unit: 'kg', sizeNote: '25 mm diameter', expectedReturn: 2 } } } }
    expect((await send({ ...terms, 'VEN-001': { ...terms['VEN-001'], instruction: Array(251).fill('word').join(' ') } })).statusCode).toBe(400)
    const sent = await send(terms)
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().results[0].ok).toBe(true)
    expect(test.mailer.sent[0].text).toContain('Special instructions\nReturn unused material with the finished parts.')
    expect(test.mailer.sent[0].text).toContain('Material supplied by Denso Tech: 10 kg of EN8 round bar (25 mm diameter). Return about 2 kg of leftover with the parts.')
    expect(test.mailer.sent[0].html).toContain('Return about 2 kg of leftover with the parts.')
    expect(test.database.getState().parts[0].ppc.vendor?.poTerms).toMatchObject({ material: { expectedReturn: 2 } })
    expect(test.database.getDispatches()[0].data).toMatchObject({ instruction: terms['VEN-001'].instruction, lines: [{ materialTerms: terms['VEN-001'].materials[orderPart(1).id] }] })
  })

  it('keeps an RFQ vendor instruction and material terms per part', async () => {
    const test = await setup([part(1)], undefined, undefined, false)
    const termsByVendor = { 'VEN-001': { instruction: 'Quote separately for material and machining.', materials: { [part(1).id]: { source: 'vendor', specification: 'EN8', quantity: 3, unit: 'pcs' } } } }
    const sent = await test.app.inject({ method: 'POST', url: '/api/mail/rfq/batch', headers: test.headers, payload: { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [], termsByVendor } })
    expect(sent.statusCode, sent.body).toBe(200)
    // A vendor who supplies the material needs no note: the quotation terms say so.
    expect(test.mailer.sent[0].text).not.toContain('Material supplied by Denso Tech')
    expect(test.mailer.sent[0].text).toContain('Special instructions\nQuote separately for material and machining.')
    expect(test.database.getState().parts[0].ppc.vendor?.rfqTermsByVendor?.['VEN-001']).toMatchObject({ instruction: termsByVendor['VEN-001'].instruction, material: { source: 'vendor' } })
  })

  it('does not pull other failed PO lines into a send when PPC changes the reviewed terms', async () => {
    const test = await setup([directPart(1), directPart(2)], undefined, undefined, false)
    const sendMail = test.mailer.send.bind(test.mailer)
    let reject = true
    test.mailer.send = async (mail) => { if (reject) { reject = false; throw Object.assign(new Error('Rejected'), { code: 400 }) } return sendMail(mail) }
    const materials = Object.fromEntries([directPart(1), directPart(2)].map((line) => [line.id, { source: 'vendor', specification: 'EN8', quantity: 1, unit: 'pcs' }]))
    const request = (instruction: string, onlyPartIds?: string[]) => test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers: test.headers, payload: { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [], ...(onlyPartIds ? { onlyPartIds } : {}), termsByVendor: { 'VEN-001': { instruction, materials } } } })
    expect((await request('Machine both parts.')).json().results[0].status).toBe('failed')
    const changed = await request('Machine the first part only.', [directPart(1).id])
    expect(changed.statusCode, changed.body).toBe(200)
    expect(changed.json().results[0].partIds).toEqual([directPart(1).id])
    expect(test.mailer.sent[0].text).not.toContain(directPart(2).partNo)
    expect(test.database.getDispatches().map((dispatch) => dispatch.status).sort()).toEqual(['sent', 'superseded'])
  })

  it('sends only the listed parts for a direct bulk order, one PO per vendor, without listing the rest as skipped', async () => {
    const test = await setup([directPart(1), directPart(2), directPart(3, 'VEN-002'), orderPart(4)])
    const response = await test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers: test.headers, payload: { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [], onlyPartIds: [directPart(1).id, directPart(2).id] } })
    const body = response.json()
    expect(body.results).toHaveLength(1)
    expect(body.results[0].partIds.sort()).toEqual([directPart(1).id, directPart(2).id])
    expect(body.skippedPartIds).toEqual([])
    expect(test.mailer.sent).toHaveLength(1)
    const sent = test.database.getState().parts.filter((item) => (item.ppc.vendor as { orderSentAt?: string }).orderSentAt).map((item) => item.id).sort()
    expect(sent).toEqual([directPart(1).id, directPart(2).id])
  })

  it('orders direct parts without RFQs: never in an RFQ batch, PO through single and combined sends', async () => {
    const test = await setup([directPart(1), directPart(2, 'VEN-002'), part(3)])
    const rfqs = (await test.request('rfq')).json()
    expect(rfqs.results.flatMap((result: { partIds: string[] }) => result.partIds)).toEqual([part(3).id])
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/rfq', headers: test.headers, payload: { partId: directPart(1).id } })).json().error).toBe('Direct orders do not send RFQs.')
    const single = await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: directPart(1).id } })
    expect(single.json().poNumber).toMatch(/^PO-\d{2}-\d{5}$/)
    const bulk = (await test.request('order')).json()
    expect(bulk.results.flatMap((result: { partIds: string[] }) => result.partIds)).toEqual([directPart(2).id])
    const state = test.database.getState()
    expect(state.parts.filter((item) => (item.ppc.vendor as { orderSentAt?: string }).orderSentAt).map((item) => item.id).sort()).toEqual([directPart(1).id, directPart(2).id])
    const orders = test.mailer.sent.filter((mail) => mail.subject.includes('PO-'))
    expect(orders).toHaveLength(2)
    expect(orders[0].text).toContain('Unit price: ₹300.00 · Amount: ₹300.00')
  })

  it('sends a direct order without a unit price (no amount, no total), but holds back an RFQ winner without its quote price', async () => {
    const unpriced = (n: number) => { const value = directPart(n); (value.ppc.vendor as { quotes: { price: string }[] }).quotes[0].price = ''; return value }
    const rfq = orderPart(4, 'VEN-002'); (rfq.ppc.vendor as { quotes: { price: string }[] }).quotes[0].price = ''
    const test = await setup([directPart(1), unpriced(2), unpriced(3), rfq])
    const single = await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: unpriced(3).id } })
    expect(single.statusCode, single.body).toBe(200)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].text).toContain('Unit price: —')
    expect(test.mailer.sent[0].text).not.toContain('Total (excl. GST)')
    const bulk = (await test.request('order')).json()
    // The RFQ winner still needs its quoted price; the two direct orders go together, one priced and one not.
    expect(bulk.skippedPartIds).toEqual([rfq.id])
    expect(bulk.skippedParts[0].reason).toBe('Record a unit price for the winning quotation.')
    expect(bulk.results.flatMap((result: { partIds: string[] }) => result.partIds).sort()).toEqual([directPart(1).id, unpriced(2).id].sort())
    expect(test.mailer.sent).toHaveLength(2)
    expect(test.mailer.sent[1].text).toContain('₹')
    expect(test.mailer.sent[1].text).not.toContain('Total (excl. GST)')
    const state = test.database.getState()
    expect(state.parts.filter((item) => (item.ppc.vendor as { orderSentAt?: string }).orderSentAt).map((item) => item.id).sort()).toEqual([directPart(1).id, unpriced(2).id, unpriced(3).id].sort())
  })

  const yy = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: '2-digit' }).format(new Date())

  it('numbers purchase orders in sequence across bulk and single sends, keeping a number through a rejected single send', async () => {
    const test = await setup([orderPart(1), orderPart(2, 'VEN-002'), orderPart(3, 'VEN-003')])
    // Single order for part 3: the provider refuses the first attempt, the retry keeps the same number.
    const vendor3 = String(test.database.getState().vendors.find((vendor) => vendor.code === 'VEN-003')!.email)
    const send = test.mailer.send.bind(test.mailer)
    let reject = true
    test.mailer.send = async (mail) => { if (mail.to === vendor3 && reject) throw Object.assign(new Error('550 5.1.1 rejected by smtp.internal:/srv/mail/queue'), { code: 400 }); return send(mail) }
    const single = (partId: string) => test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId } })
    const refused = await single(part(3).id)
    // The person reads what to do; the provider's own words and paths stay in the server log.
    expect(refused.json().results[0]).toMatchObject({ ok: false, status: 'failed', poNumber: `PO-${yy}-00001`, error: "The mail service refused this email. Check the vendor's email address, then try again." })
    expect(refused.body).not.toContain('/srv/mail')
    // The number is held by the failed email itself, not a separate reservation.
    expect(test.database.getState().poReservations).toBeUndefined()
    reject = false
    const sent = await single(part(3).id)
    expect(sent.json().poNumber).toBe(`PO-${yy}-00001`)
    expect(test.mailer.sent[0].subject).toContain(`PO-${yy}-00001`)
    const state = test.database.getState()
    expect((state.parts[2].ppc.vendor as { poNumber: string }).poNumber).toBe(`PO-${yy}-00001`)
    expect(state.emails[0].poNumber).toBe(`PO-${yy}-00001`)
    expect(state.poReservations).toBeUndefined()
    // The bulk send continues the count: one PO per winning vendor.
    const bulk = (await test.request('order')).json().results.map((result: { poNumber: string }) => result.poNumber).sort()
    expect(bulk).toEqual([`PO-${yy}-00002`, `PO-${yy}-00003`])
  })

  /** A Quality re-order: a fresh order cycle for `orderQty` replaced pieces of a part of 5, after an archived order for all 5. */
  function reorderPart(n: number, orderQty: number, sourcing: 'RFQ' | 'Direct' = 'Direct') {
    const value = sourcing === 'Direct' ? directPart(n) : part(n)
    value.quantity = 5
    value.ppc.vendor = { ...(value.ppc.vendor as object), orderQty, reorder: { lotIds: ['lot-1'], startedAt: '2026-10-10T00:00:00Z', startedBy: 'ppc user' } }
    value.ppc.vendorHistory = [{ flow: { ...(orderPart(n).ppc.vendor as object), poNumber: `PO-${yy}-00001`, orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', deliveryStatus: 'Received', orderQty: 5 }, archivedAt: '2026-10-10T00:00:00Z', archivedBy: 'ppc user', reason: 'Quality reject' }]
    return value
  }
  const year = Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(new Date()))
  /** The archived order used this year's first number. */
  const afterArchivedOrder = (test: Awaited<ReturnType<typeof setup>>) => test.database.setState({ ...test.database.getState(), poCounter: { year, last: 1 } })

  it("asks for a re-order's quantity, not the part's, in RFQ and purchase-order mail, under new PO numbers", async () => {
    const test = await setup([reorderPart(1, 2, 'RFQ'), reorderPart(2, 3), reorderPart(3, 1)])
    afterArchivedOrder(test)
    // RFQ (combined): the vendor quotes for the two replaced pieces.
    expect((await test.request('rfq')).statusCode).toBe(200)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].text).toContain('Qty: 2')
    expect(test.mailer.sent[0].text).not.toContain('Qty: 5')
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'RFQ', lines: [{ partId: part(1).id, quantity: 2 }] })
    // RFQ (single part).
    const rfq = await test.app.inject({ method: 'POST', url: '/api/mail/rfq', headers: test.headers, payload: { partId: part(1).id } })
    expect(rfq.statusCode).toBe(400)
    const state = test.database.getState(); (state.parts[0].ppc.vendor as { selectedVendorCodes: string[] }).selectedVendorCodes.push('VEN-002'); test.database.setState(state)
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/rfq', headers: test.headers, payload: { partId: part(1).id } })).statusCode).toBe(200)
    expect(test.mailer.sent[1].text).toContain('Qty: 2')
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'RFQ', vendorCode: 'VEN-002', lines: [{ quantity: 2 }] })

    // Purchase order (single part): a new number, never the archived order's.
    const single = await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: reorderPart(3, 1).id } })
    expect(single.json().poNumber).toBe(`PO-${yy}-00002`)
    expect(test.mailer.sent[2].subject).toContain(`PO-${yy}-00002`)
    expect(test.mailer.sent[2].text).toContain('Qty: 1')
    expect(test.mailer.sent[2].text).toContain('Unit price: ₹900.00 · Amount: ₹900.00')
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'ORDER', poNumber: `PO-${yy}-00002`, lines: [{ quantity: 1, price: '900' }], orderTotal: 900 })

    // Purchase order (combined): line quantity, amount and totals use the order quantity.
    const bulk = (await test.request('order')).json()
    expect(bulk.results.map((result: { poNumber: string; partIds: string[] }) => [result.poNumber, result.partIds])).toEqual([[`PO-${yy}-00003`, [reorderPart(2, 3).id]]])
    const order = test.mailer.sent[3]
    expect(order.text).toContain('Qty: 3')
    expect(order.text).toContain('Unit price: ₹600.00 · Amount: ₹1,800.00')
    expect(order.text).toContain('Total quantity: 3')
    expect(order.text).not.toContain('Qty: 5')
    expect(test.database.getState().emails[0]).toMatchObject({ kind: 'ORDER', poNumber: `PO-${yy}-00003`, lines: [{ partId: reorderPart(2, 3).id, quantity: 3, price: '600' }], orderTotal: 1800 })
    const parts = test.database.getState().parts
    expect(parts.map((item) => (item.ppc.vendor as { poNumber?: string }).poNumber)).toEqual([undefined, `PO-${yy}-00003`, `PO-${yy}-00002`])
    // The archived orders are untouched.
    expect(parts.map((item) => (item.ppc.vendorHistory as { flow: { poNumber: string } }[])[0].flow.poNumber)).toEqual([`PO-${yy}-00001`, `PO-${yy}-00001`, `PO-${yy}-00001`])
  })

  it('keeps the quantity each purchase order asked for on its order, so a later quantity change does not rewrite it', async () => {
    const test = await setup([directPart(2), directPart(3, 'VEN-002'), reorderPart(1, 1)])
    afterArchivedOrder(test)
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: directPart(2).id } })).statusCode).toBe(200)
    expect((await test.request('order')).json().results.every((result: { ok: boolean }) => result.ok)).toBe(true)
    const quantities = () => test.database.getState().parts.map((item) => [item.quantity, (item.ppc.vendor as { orderQty?: number }).orderQty])
    expect(quantities()).toEqual([[2, 2], [3, 3], [5, 1]])
    // The Designer raises every part afterwards: the orders still ask for what the vendors were sent.
    const state = test.database.getState()
    test.database.setState({ ...state, parts: state.parts.map((item) => ({ ...item, quantity: item.quantity + 4 })) })
    expect(test.database.getState().parts.map(orderQuantity)).toEqual([2, 3, 1])
  })

  it('treats a re-order whose quantity grew as a new order and never resends the old snapshot', async () => {
    const test = await setup([reorderPart(1, 1)])
    afterArchivedOrder(test)
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async () => { throw Object.assign(new Error('Rejected'), { code: 400 }) }
    const requestId = randomUUID()
    expect((await test.request('order', requestId)).json().results[0]).toMatchObject({ ok: false, status: 'failed', poNumber: `PO-${yy}-00002` })
    // Quality rejected another piece and PPC confirmed it before anything was sent: the re-order grows.
    const state = test.database.getState()
    state.parts[0].ppc.vendor = { ...(state.parts[0].ppc.vendor as object), orderQty: 2 }
    test.database.setState(state)
    test.mailer.send = send
    // Replaying the old request finds its snapshot stale and sends nothing.
    expect((await test.request('order', requestId)).json().results[0]).toMatchObject({ ok: false, status: 'stale' })
    expect(test.mailer.sent).toHaveLength(0)
    // A new request snapshots the grown order under a new number and supersedes the old one.
    const sent = (await test.request('order')).json().results[0]
    expect(sent).toMatchObject({ ok: true, status: 'sent', poNumber: `PO-${yy}-00003` })
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].text).toContain('Qty: 2')
    expect(test.database.getDispatches().map((dispatch) => [dispatch.status, (dispatch.data as { lines: { part: { quantity: number } }[] }).lines[0].part.quantity])).toEqual([['superseded', 1], ['sent', 2]])
  })

  it('sends files as attachments, never as Drive links, in vendor mail, responses or stored evidence', async () => {
    const test = await setup([part(1), part(2)])
    const requestId = randomUUID()
    const result = await test.request('rfq', requestId)
    expect(result.statusCode).toBe(200)
    expect((await test.request('rfq', requestId)).statusCode).toBe(200)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].attachments?.map((file) => file.filename)).toEqual(['5069-001-001 plate-1.pdf', '5069-001-002 plate-2.pdf'])
    expect(test.drive.files).toEqual([])
    expect(test.drive.linkShares).toEqual([])
    for (const body of [test.mailer.sent[0].text, test.mailer.sent[0].html, JSON.stringify(test.database.getState().emails), result.body]) expect(body).not.toContain('https://drive.test/')
    expect(test.database.getState().emails[0]).toMatchObject({ attachmentNames: ['5069-001-001 plate-1.pdf', '5069-001-002 plate-2.pdf'], links: [], rfqNumber: `RFQ-${yy}-00001` })
    const workspace = await test.app.inject({ url: '/api/workspace', headers: test.headers })
    expect(workspace.body).not.toContain('driveFileId')
  })

  it('sends five RFQ parts as one vendor email, stores one email and five audit entries', async () => {
    const test = await setup([1, 2, 3, 4, 5].map((n) => part(n)))
    const response = await test.request()
    expect(response.statusCode).toBe(200)
    expect(response.json().results[0].rfqNumber).toBe(`RFQ-${yy}-00001`)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.mailer.sent[0].subject).toBe(`RFQ-${yy}-00001 · Request for quotation · 5 parts`)
    for (const value of [1, 2, 3, 4, 5]) expect(test.mailer.sent[0].text).toContain(`Mounting plate ${value}`)
    // No assembly grouping or machine model on the new MFG emails.
    for (const word of ['Assembly', 'ASSEMBLY', 'Model 5069']) expect(test.mailer.sent[0].html).not.toContain(word)
    expect(test.mailer.sent[0].images?.map((image) => image.cid)).toEqual(['logo@densotech'])
    expect(test.mailer.sent[0].attachments).toHaveLength(5)
    expect(test.mailer.sent[0].text).not.toContain('CUSTOM BODY')
    expect(test.mailer.sent[0].subject).not.toContain('CUSTOM SUBJECT')
    expect(test.database.getState().emails).toHaveLength(1)
    expect(test.database.getState().emails[0].partIds).toHaveLength(5)
    expect(test.database.getEvents()).toHaveLength(5)
  })

  it('embeds each part preview picture and falls back to a neutral tile when one cannot be loaded', async () => {
    const withPreview = { ...part(1), preview: { id: 'shown.png', name: '5069-001-001.png', type: 'IMAGE', attachedAt: '2026-10-01' } }
    const missing = { ...part(2), preview: { id: 'missing.png', name: '5069-001-002.png', type: 'IMAGE', attachedAt: '2026-10-01' } }
    const test = await setup([withPreview, missing, part(3)])
    expect((await test.request()).statusCode).toBe(200)
    const mail = test.mailer.sent[0]
    expect(mail.html).toContain('cid:part-shown.png@densotech')
    expect(mail.html).toContain('cid:part-missing.png@densotech')
    expect(mail.images?.map((image) => image.cid).sort()).toEqual(['logo@densotech', 'part-missing.png@densotech', 'part-shown.png@densotech'])
    expect(JSON.stringify(test.database.getState())).not.toContain('base64')
  })

  it('groups overlapping vendor selections, one RFQ number per vendor email', async () => {
    const test = await setup([part(1, ['VEN-001', 'VEN-002']), part(2), part(3, ['VEN-002'])])
    await test.request()
    expect(test.mailer.sent).toHaveLength(2)
    expect(test.mailer.sent[0].text).toContain('Mounting plate 2')
    expect(test.mailer.sent[0].text).not.toContain('Mounting plate 3')
    expect(test.mailer.sent[1].text).toContain('Mounting plate 3')
    expect(test.mailer.sent[1].text).not.toContain('Mounting plate 2')
    expect(test.mailer.sent.map((mail) => mail.subject.split(' · ')[0]).sort()).toEqual([`RFQ-${yy}-00001`, `RFQ-${yy}-00002`])
    expect(test.drive.files).toEqual([])
  })

  it('excludes other machines, STD, in-house, completed RFQs and unsaved parts', async () => {
    const sent = part(3); (sent.ppc.vendor as { rfqSentTo?: object }).rfqSentTo = { 'VEN-001': '2026-10-01' }
    const std = { ...part(4), kind: 'STD' as const }
    const house = { ...part(5), ppc: { route: 'In-house' } }
    const test = await setup([part(1), part(2), sent, std, house, part(6, ['VEN-001'], '5070')])
    const response = await test.request('rfq', randomUUID(), [part(2).id])
    expect(response.json().skippedPartIds).toEqual([part(2).id])
    expect(response.json().results[0].partIds).toEqual([part(1).id])
    expect(test.mailer.sent[0].text).not.toContain('5070')
  })

  it('skips incomplete parts while sending eligible parts', async () => {
    const missing = part(2); missing.drawing = undefined
    const test = await setup([part(1), missing, part(3, [])])
    const response = await test.request()
    expect(response.json().skippedPartIds).toEqual([part(2).id, part(3).id])
    expect(response.json().results[0].partIds).toEqual([part(1).id])
  })

  it('creates one shared PO per winning vendor and keeps each line price and delivery date', async () => {
    const test = await setup([orderPart(1), orderPart(2), orderPart(3, 'VEN-002')])
    const response = await test.request('order')
    expect(response.statusCode).toBe(200)
    expect(test.mailer.sent).toHaveLength(2)
    const numbers = response.json().results.map((result: { poNumber: string }) => result.poNumber)
    expect(new Set(numbers).size).toBe(2)
    expect(test.mailer.sent[0].text).toContain('Unit price: ₹500.00 · Amount: ₹500.00')
    expect(test.mailer.sent[0].text).toContain('Unit price: ₹1,000.00 · Amount: ₹2,000.00')
    expect(test.mailer.sent[0].text).toContain('Total (excl. GST): ₹2,500.00')
    expect(test.mailer.sent[0].text).toContain('Amount in words: Rupees Two Thousand Five Hundred Only, plus GST')
    expect(test.mailer.sent[0].text).toContain('Deliver on or before: 11 October 2026')
    expect(test.mailer.sent[0].text).toContain('Our GSTIN: 03AANFD5415D1ZV')
    const state = test.database.getState()
    expect((state.parts[0].ppc.vendor as { poNumber: string }).poNumber).toBe(numbers[0])
    expect((state.parts[1].ppc.vendor as { poNumber: string }).poNumber).toBe(numbers[0])
    expect(state.emails).toHaveLength(2)
    // The record keeps what was ordered as data, so mail history can show it as a table.
    const email = state.emails.find((item) => item.poNumber === numbers[0])!
    expect(email).toMatchObject({ machineCode: '5069', vendorName: expect.any(String), orderTotal: 2500 })
    expect((email.lines as { partNo: string; quantity: number; price: string }[]).map((line) => [line.partNo, line.quantity, line.price])).toEqual([[part(1).partNo, 1, '500'], [part(2).partNo, 2, '1000']])
    // The sheet history says which PO went to whom, and the parts of one email are one entry.
    const events = state.audit.filter((event) => event.batchId === email.id)
    expect(events).toHaveLength(2)
    expect(events[0].changes).toEqual([{ field: 'Order sent', before: null, after: `${numbers[0]} · ${email.vendorName}` }])
  })

  it('dates a sent purchase order with the India day it went out', async () => {
    // 01:30 on 22 Oct in India is still 21 Oct in UTC.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T20:00:00Z'))
    const test = await setup([orderPart(1)])
    expect((await test.request('order')).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor).toMatchObject({ orderDate: '2026-10-22', deliveryStatus: 'Ordered' })
  })

  it('dates a single purchase order with the India day it went out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-21T20:00:00Z'))
    const test = await setup([orderPart(1)])
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: orderPart(1).id } })).statusCode).toBe(200)
    expect(test.database.getState().parts[0].ppc.vendor).toMatchObject({ orderDate: '2026-10-22', deliveryStatus: 'Ordered' })
  })

  it('skips orders without priced RFQs or delivery dates and retains them as pending', async () => {
    const missing = orderPart(2); (missing.ppc.vendor as { quotes: { expectedDate: string }[] }).quotes[0].expectedDate = ''
    const test = await setup([orderPart(1), missing])
    const response = await test.request('order')
    expect(response.json().skippedPartIds).toEqual([missing.id])
    expect(response.json().skippedParts).toEqual([{ id: missing.id, partNo: missing.partNo, reason: 'Add a valid delivery date on Get quotation.' }])
    expect((test.database.getState().parts[1].ppc.vendor as { orderSentAt?: string }).orderSentAt).toBeUndefined()
  })

  it('explains every skipped PO when no vendor email can be prepared', async () => {
    const drawing = orderPart(1); drawing.drawing = undefined
    const price = orderPart(2); (price.ppc.vendor as { quotes: { price: string }[] }).quotes[0].price = ''
    const date = orderPart(3); (date.ppc.vendor as { quotes: { expectedDate: string }[] }).quotes[0].expectedDate = ''
    const unsaved = orderPart(4)
    const test = await setup([drawing, price, date, unsaved])
    const reply = (await test.request('order', randomUUID(), [unsaved.id])).json()
    expect(reply.results).toEqual([])
    expect(reply.skippedParts).toEqual([
      { id: drawing.id, partNo: drawing.partNo, reason: 'Add a PDF drawing before sending.' },
      { id: price.id, partNo: price.partNo, reason: 'Record a unit price for the winning quotation.' },
      { id: date.id, partNo: date.partNo, reason: 'Add a valid delivery date on Get quotation.' },
      { id: unsaved.id, partNo: unsaved.partNo, reason: 'This request excluded unsaved changes. Save or discard them, then send again.' },
    ])
    expect(test.mailer.sent).toHaveLength(0)
  })

  it('reports an invalid chosen vendor email without sending a PO', async () => {
    const selected = orderPart(1)
    const test = await setup([selected])
    const state = test.database.getState()
    test.database.setState({ ...state, vendors: state.vendors.map((vendor) => vendor.code === 'VEN-001' ? { ...vendor, email: '' } : vendor) })
    const reply = (await test.request('order')).json()
    expect(reply.results).toEqual([])
    expect(reply.skippedParts).toEqual([{ id: selected.id, partNo: selected.partNo, reason: expect.stringContaining('no valid email address') }])
    expect(test.mailer.sent).toHaveLength(0)
  })

  it('replays a request and concurrent duplicate clicks without resending', async () => {
    const test = await setup([part(1), part(2)])
    const id = randomUUID()
    const responses = await Promise.all([test.request('rfq', id), test.request('rfq', id)])
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200])
    expect(responses[0].json().results).toEqual(responses[1].json().results)
    await test.request('rfq', id)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.database.getState().emails).toHaveLength(1)
  })

  it('retries a rejected order with its original PO without resending successful vendor groups', async () => {
    const test = await setup([orderPart(1), orderPart(2, 'VEN-002')])
    const send = test.mailer.send.bind(test.mailer)
    let reject = true
    test.mailer.send = async (mail) => { if (mail.to === 'vendor-1@supplier.test' && reject) throw Object.assign(new Error('Rejected by provider'), { code: 400 }); return send(mail) }
    const first = await test.request('order')
    expect(first.json().results.map((result: { ok: boolean }) => result.ok)).toEqual([false, true])
    const originalPo = first.json().results[0].poNumber
    // PPC is reminded about the rejected order; Director hears about the one that went out.
    const failure = test.database.getNotifications().find((notice) => notice.role === 'ppc')!
    expect(failure).toMatchObject({ kind: 'reminder', type: 'mail-failed', severity: 'danger', link: '/ppc/orders', dedupe_key: `mail:${first.json().results[0].dispatchId}`, resolved_at: null })
    expect(failure.title).toContain(`Purchase order ${originalPo}`)
    expect(test.database.getNotifications().filter((notice) => notice.role === 'director').map((notice) => notice.title)).toEqual([`Purchase order ${first.json().results[1].poNumber} sent to Meridian Toolcraft`])
    reject = false
    const second = await test.request('order')
    expect(second.json().results).toHaveLength(1)
    expect(second.json().results[0].poNumber).toBe(originalPo)
    expect(test.mailer.sent).toHaveLength(2)
    expect(test.database.getState().emails).toHaveLength(2)
    expect(test.database.getNotifications().find((notice) => notice.role === 'ppc')!.resolved_at).toBeTruthy()
    expect(test.database.getNotifications().filter((notice) => notice.role === 'director')).toHaveLength(2)
  })

  it('does not automatically resend an uncertain provider timeout, including through row actions', async () => {
    const test = await setup([part(1)])
    test.mailer.send = async () => { throw Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }) }
    const first = await test.request()
    expect(first.json().results[0].status).toBe('uncertain')
    const retry = await test.request()
    expect(retry.json().results[0].status).toBe('uncertain')
    // A row's Send goes through the same dispatch: it reports the uncertain email instead of sending another.
    const individual = await test.app.inject({ method: 'POST', url: '/api/mail/rfq', headers: test.headers, payload: { partId: part(1).id } })
    expect(individual.statusCode).toBe(200)
    expect(individual.json().results).toMatchObject([{ dispatchId: first.json().results[0].dispatchId, ok: false, status: 'uncertain' }])
    expect(test.database.getState().emails).toHaveLength(0)
    expect(test.database.getDispatches()).toHaveLength(1)
  })

  it('attaches PDF, STEP and DXF to RFQs too, and keeps separate vendor groups under a test redirect', async () => {
    const value = part(1, ['VEN-001', 'VEN-002']); value.step = { id: 'step-1', name: 'plate.step', type: 'STEP', attachedAt: '2026-10-01' }
    value.dxf = { id: 'dxf-1', name: 'plate.dxf', type: 'DXF', attachedAt: '2026-10-01' }
    const test = await setup([value], 'tester@company.test')
    await test.request()
    expect(test.mailer.sent).toHaveLength(2)
    expect(test.mailer.sent.every((mail) => mail.to === 'tester@company.test')).toBe(true)
    expect(test.mailer.sent[0].subject).toMatch(/^\[TEST for vendor-\d@supplier.test\] RFQ-/)
    expect(test.mailer.sent[0].attachments?.map((file) => [file.filename, file.contentType])).toEqual([['5069-001-001 plate-1.pdf', 'application/pdf'], ['5069-001-001 plate.step', 'model/step'], ['5069-001-001 plate.dxf', 'image/vnd.dxf']])
    expect(test.mailer.sent[0].text).toContain('Files: PDF, STEP, DXF')
    expect(test.drive.shares).toEqual([])
    expect(test.database.getState().emails[0].attachmentNames).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 plate.step', '5069-001-001 plate.dxf'])
  })

  it('attaches STEP and DXF to the purchase order, with the quotation reference, and writes no Drive ids', async () => {
    const value = orderPart(1); value.step = { id: 'step-1', name: 'plate.step', type: 'STEP', attachedAt: '2026-10-01' }
    value.dxf = { id: 'dxf-1', name: 'plate.dxf', type: 'DXF', attachedAt: '2026-10-01' }
    ;(value.ppc.vendor as { quotes: { reference?: string }[] }).quotes[0].reference = 'PMW/Q/412, 18 Dec 2026'
    const test = await setup([value])
    expect((await test.request('order')).statusCode).toBe(200)
    expect(test.mailer.sent[0].attachments?.map((file) => file.filename)).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 plate.step', '5069-001-001 plate.dxf'])
    expect(test.mailer.sent[0].text).toContain('Your quotation: PMW/Q/412, 18 Dec 2026')
    expect(test.mailer.sent[0].text).toContain('Please acknowledge this order within 3 working days by replying to this email, and confirm the delivery dates. Not replied within given time treated as approved PO.')
    expect(test.drive.files).toEqual([])
    expect(test.database.getState().emails[0].attachmentNames).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 plate.step', '5069-001-001 plate.dxf'])
    expect(test.database.getState().parts[0].dxf?.driveFileId).toBeUndefined()
  })

  it('refuses retrying a purchase-order snapshot after its DXF changes', async () => {
    const value = orderPart(1)
    value.dxf = { id: 'dxf-1', name: 'plate.dxf', type: 'DXF', attachedAt: '2026-10-01' }
    const test = await setup([value]), requestId = randomUUID(), send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async () => { throw Object.assign(new Error('Rejected'), { code: 400 }) }
    expect((await test.request('order', requestId)).json().results[0]).toMatchObject({ ok: false, status: 'failed' })
    const state = test.database.getState(), replacement = { ...value.dxf, id: 'dxf-2', name: 'revised.dxf' }
    test.database.setState({ ...state, parts: state.parts.map((item) => ({ ...item, dxf: replacement })), designParts: state.designParts?.map((item) => ({ ...item, dxf: replacement })) })
    test.mailer.send = send
    expect((await test.request('order', requestId)).json().results[0]).toMatchObject({ ok: false, status: 'stale' })
    expect(test.mailer.sent).toHaveLength(0)
    expect((await test.request('order')).json().results[0]).toMatchObject({ ok: true, status: 'sent' })
    expect(test.mailer.sent[0].attachments?.map((file) => file.filename)).toContain('5069-001-001 revised.dxf')
    expect(test.database.getState().emails[0].attachmentNames).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 revised.dxf'])
  })

  it('keeps individual sends and serializes a concurrent bulk send against them', async () => {
    const test = await setup([part(1), part(2)])
    const individual = await test.app.inject({ method: 'POST', url: '/api/mail/rfq', headers: test.headers, payload: { partId: part(1).id } })
    expect(individual.statusCode).toBe(200)
    expect(test.mailer.sent[0].subject).toBe(`RFQ-${yy}-00001 · Request for quotation · 1 part`)
    expect(test.mailer.sent[0].text).not.toContain('CUSTOM BODY')
    const combined = await test.request()
    expect(combined.json().results[0].partIds).toEqual([part(2).id])
    expect(test.mailer.sent).toHaveLength(2)
  })

  it('enforces PPC permissions and rejects caller-supplied recipients', async () => {
    const test = await setup([part(1)])
    const payload = { machineCode: '5069', requestId: randomUUID() }
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/rfq/batch', payload })).statusCode).toBe(401)
    for (const role of ['designer', 'developer', 'quality']) {
      const headers = await signIn(test.app, role)
      expect((await test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers, payload })).statusCode).toBe(403)
    }
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/rfq/batch', headers: test.headers, payload: { ...payload, recipients: ['attacker@test.com'] } })).statusCode).toBe(400)
    expect(test.mailer.sent).toHaveLength(0)
  })

  it('exposes a combined email once through the workspace alongside legacy history', async () => {
    const test = await setup([part(1), part(2)])
    await test.request()
    const workspace = await test.app.inject({ method: 'GET', url: '/api/workspace', headers: test.headers })
    expect(workspace.statusCode).toBe(200)
    expect(workspace.json().emails).toHaveLength(1)
    expect(workspace.json().emails[0].partIds).toHaveLength(2)
  })

  it('reuses durable dispatch outcomes after the application restarts', async () => {
    const test = await setup([part(1), part(2)])
    const requestId = randomUUID()
    await test.request('rfq', requestId)
    const restarted = await testApp({ pool: test.database.pool }); apps.push(restarted.app)
    const headers = await signIn(restarted.app, 'ppc')
    const response = await restarted.app.inject({ method: 'POST', url: '/api/mail/rfq/batch', headers, payload: { machineCode: '5069', requestId } })
    expect(response.statusCode).toBe(200)
    expect(response.json().results[0].ok).toBe(true)
    expect(restarted.mailer.sent).toHaveLength(0)
    expect(test.database.getState().emails).toHaveLength(1)
  })

  it('combines newly pending lines into one retry email without losing the rejected PO number or earlier snapshot', async () => {
    const test = await setup([orderPart(1)])
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async () => { throw Object.assign(new Error('Rejected'), { code: 400 }) }
    const first = await test.request('order')
    const state = test.database.getState(); state.parts.push(orderPart(2)); test.database.setState(state)
    test.mailer.send = send
    const second = await test.request('order')
    expect(second.json().results).toHaveLength(1)
    expect(second.json().results[0].partIds).toHaveLength(2)
    expect(second.json().results[0].poNumber).toBe(first.json().results[0].poNumber)
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.database.getDispatches().find((dispatch) => dispatch.status === 'superseded')?.data).toMatchObject({ lines: [{ partId: part(1).id }] })
  })

  it('never holds the workflow lock while the mail service answers; the parts being sent wait for the outcome', async () => {
    const value = part(1)
    const test = await setup([value, part(2)])
    let finish!: () => void
    let started!: () => void
    const entered = new Promise<void>((resolve) => { started = resolve })
    const wait = new Promise<void>((resolve) => { finish = resolve })
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async (mail) => { started(); await wait; return send(mail) }
    const sending = test.request('rfq', randomUUID(), [part(2).id])
    await entered
    // Another part saves while the email is with the mail service.
    const workspace = (await test.app.inject({ url: '/api/workspace', headers: test.headers })).json()
    const other = workspace.parts.find((item: PartRecord) => item.id === part(2).id)
    other.ppc.vendor.selectedVendorCodes = ['VEN-001', 'VEN-002']
    expect((await test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: test.headers, payload: { sheet: 'Quotation', parts: [other], reason: '' } })).statusCode).toBe(200)
    // The part in the email keeps its terms until the send settles.
    const mine = workspace.parts.find((item: PartRecord) => item.id === value.id)
    mine.ppc.vendor.selectedVendorCodes = ['VEN-001', 'VEN-003']
    const blocked = await test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: test.headers, payload: { sheet: 'Quotation', parts: [mine], reason: '' } })
    expect([blocked.statusCode, blocked.json().error]).toEqual([409, `An email with ${value.partNo} is being sent, or its delivery is uncertain. Wait for the result, or settle it after checking the sending mailbox, then save again.`])
    // The Designer's edit is not held up either; the vendor got the earlier design, so PPC is told after the send.
    const updated = { ...value, partName: 'Changed while sending' }
    expect((await test.app.inject({ method: 'POST', url: '/api/parts/batch', headers: await signIn(test.app, 'designer'), payload: { sheet: 'Designer', parts: [updated], reason: 'Correct part name' } })).statusCode).toBe(200)
    expect(test.mailer.sent).toHaveLength(0)
    finish()
    expect((await sending).json().results).toMatchObject([{ ok: true, status: 'sent', partIds: [value.id] }])
    expect(test.mailer.sent[0].text).toContain('Mounting plate 1')
    expect(test.database.getState().parts[0]).toMatchObject({ partName: 'Changed while sending', ppc: { vendor: { rfqSentTo: { 'VEN-001': expect.any(String) } } } })
    expect(test.database.getNotifications().filter((notice) => notice.type === 'design-changed')).toMatchObject([{ role: 'ppc', body: expect.stringContaining(`designer user changed 1 part (${value.partNo}) after the RFQ or purchase order went out`) }])
  })

  it('sends files that do not fit one email as replies in the same thread', async () => {
    const value = orderPart(1); value.step = { id: 'big-step-1', name: 'plate.step', type: 'STEP', attachedAt: '2026-10-01' }
    value.dxf = { id: 'big-dxf-1', name: 'plate.dxf', type: 'DXF', attachedAt: '2026-10-01' }
    const test = await setup([value])
    const result = (await test.request('order')).json().results[0]
    expect(result).toMatchObject({ ok: true, status: 'sent' })
    expect(result.attachmentsPending).toBeUndefined()
    expect(test.mailer.sent).toHaveLength(2)
    const [first, second] = test.mailer.sent
    expect(first.attachments?.map((file) => file.filename)).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 plate.step'])
    expect(first.text).toContain('They come in 2 emails in this thread.')
    expect(second.subject).toBe(`Re: ${first.subject}`)
    expect(second.attachments?.map((file) => file.filename)).toEqual(['5069-001-001 plate.dxf'])
    expect(second.text).toContain('ATTACHMENTS 2 OF 2')
    expect(second.thread).toMatchObject({ root: first.thread!.root, reply: true })
    expect(test.database.getState().emails[0].attachmentNames).toEqual(['5069-001-001 plate-1.pdf', '5069-001-001 plate.step', '5069-001-001 plate.dxf'])
  })

  it('keeps an order sent when a follow-up with files fails, and sends only that follow-up with the next Send all pending', async () => {
    const value = orderPart(1); value.step = { id: 'big-step-1', name: 'plate.step', type: 'STEP', attachedAt: '2026-10-01' }
    value.dxf = { id: 'big-dxf-1', name: 'plate.dxf', type: 'DXF', attachedAt: '2026-10-01' }
    const test = await setup([value])
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async (mail) => { if (mail.subject.startsWith('Re:')) throw Object.assign(new Error('Timeout'), { code: 503 }); return send(mail) }
    const first = (await test.request('order')).json().results[0]
    expect(first).toMatchObject({ ok: true, status: 'sent', attachmentsPending: 1 })
    expect(first.error).toContain('Attachments 2 of 2')
    expect((test.database.getState().parts[0].ppc.vendor as { orderSentAt?: string }).orderSentAt).toBeTruthy()
    const reminders = () => test.database.getNotifications().filter((notice) => notice.kind === 'reminder' && !notice.resolved_at)
    expect(reminders().map((notice) => notice.title)).toEqual([`Files for the purchase order PO-${yy}-00001 to Apex Precision Works not all sent`])
    test.mailer.send = send
    const retry = (await test.request('order')).json().results
    expect(retry).toMatchObject([{ ok: true, status: 'sent' }])
    expect(retry[0].attachmentsPending).toBeUndefined()
    expect(test.mailer.sent.map((mail) => mail.subject.startsWith('Re:'))).toEqual([false, true])
    expect(reminders()).toEqual([])
  })

  it('writes exactly one complete RFQ and one complete order preview message for five parts', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'denso-combined-mail-'))
    try {
      const mail: MailDeps = { mode: 'preview', mailer: new PreviewMailer(directory, 'Denso Tech PPC'), drive: new PreviewDrive(directory, 'http://localhost:4000') }
      const test = await setup([1, 2, 3, 4, 5].map((n) => part(n)), undefined, mail)
      const rfq = await test.request()
      expect(rfq.json().mode).toBe('preview')
      const state = test.database.getState()
      state.parts = state.parts.map((part, i) => ({ ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor as object, quotes: [{ vendorCode: 'VEN-001', price: String((i + 1) * 100), expectedDate: '2026-10-20' }], winningVendorCode: 'VEN-001' } } }))
      test.database.setState(state)
      const order = await test.request('order')
      expect(order.json().results[0].ok).toBe(true)
      const files = await readdir(directory)
      expect(files.filter((name) => name.endsWith('.eml'))).toHaveLength(2)
      const html = await Promise.all(files.filter((name) => name.endsWith('.html')).map((name) => readFile(path.join(directory, name), 'utf8')))
      for (const content of html) for (const n of [1, 2, 3, 4, 5]) expect(content).toContain(`Mounting plate ${n}`)
      expect(html.some((content) => content.includes(order.json().results[0].poNumber))).toBe(true)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('requires a mailbox review before retrying an uncertain order and retains its PO', async () => {
    const test = await setup([orderPart(1), orderPart(2)])
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async () => { throw new Error('Network response lost') }
    const first = await test.request('order')
    const result = first.json().results[0]
    const url = `/api/mail/dispatches/${result.dispatchId}/reconcile`
    expect((await test.app.inject({ method: 'POST', url, headers: test.headers, payload: { delivery: 'not-sent', mailboxChecked: false } })).statusCode).toBe(400)
    const review = await test.app.inject({ method: 'POST', url, headers: test.headers, payload: { delivery: 'not-sent', mailboxChecked: true } })
    expect(review.statusCode).toBe(200)
    expect(review.body).not.toContain('https://drive.test/')
    expect(test.mailer.sent).toHaveLength(0)
    test.mailer.send = send
    const retry = await test.request('order')
    expect(retry.json().results[0].poNumber).toBe(result.poNumber)
    expect(test.mailer.sent).toHaveLength(1)
  })

  it('records confirmed delivery after a lost response without sending again', async () => {
    const test = await setup([part(1), part(2)])
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async (mail) => { await send(mail); throw new Error('Response lost') }
    const first = await test.request()
    const url = `/api/mail/dispatches/${first.json().results[0].dispatchId}/reconcile`
    const denied = await test.app.inject({ method: 'POST', url, headers: await signIn(test.app, 'designer'), payload: { delivery: 'sent', mailboxChecked: true, messageId: 'msg-1' } })
    expect(denied.statusCode).toBe(403)
    const review = await test.app.inject({ method: 'POST', url, headers: test.headers, payload: { delivery: 'sent', mailboxChecked: true, messageId: 'msg-1' } })
    expect(review.statusCode).toBe(200)
    expect(review.body).not.toContain('https://drive.test/')
    await test.request()
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.database.getState().emails).toHaveLength(1)
    expect(test.database.getState().audit[0].reason).toBe('RFQ confirmed sent after mailbox review')
  })
  it("retries a failed combined PO whole from one row's Send, under its number, and never resends a sent one", async () => {
    const test = await setup([directPart(1), directPart(2), directPart(3)])
    const send = test.mailer.send.bind(test.mailer)
    test.mailer.send = async () => { throw Object.assign(new Error('Rejected'), { code: 400 }) }
    // A direct order of three parts: one PO, refused by the provider.
    const first = (await test.app.inject({ method: 'POST', url: '/api/mail/order/batch', headers: test.headers, payload: { machineCode: '5069', requestId: randomUUID(), excludedPartIds: [], onlyPartIds: [directPart(1).id, directPart(2).id, directPart(3).id] } })).json()
    expect(first.results).toMatchObject([{ ok: false, status: 'failed', poNumber: `PO-${yy}-00001` }])
    test.mailer.send = send
    // Retry on one row sends that same PO, with all three lines.
    const retry = await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: directPart(2).id, requestId: randomUUID() } })
    expect(retry.json()).toMatchObject({ poNumber: `PO-${yy}-00001`, results: [{ ok: true, status: 'sent', dispatchId: first.results[0].dispatchId }] })
    expect(retry.json().results[0].partIds.sort()).toEqual([directPart(1).id, directPart(2).id, directPart(3).id])
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.database.getState().parts.map((item) => (item.ppc.vendor as { poNumber?: string }).poNumber)).toEqual([`PO-${yy}-00001`, `PO-${yy}-00001`, `PO-${yy}-00001`])
    // A replayed request reports the outcome instead of sending again.
    expect((await test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: directPart(2).id } })).json().error).toBe('The order was already sent.')
    expect(test.mailer.sent).toHaveLength(1)
  })

  it('sends one email for concurrent clicks on a row and replays its outcome for the same request', async () => {
    const test = await setup([orderPart(1)])
    const requestId = randomUUID()
    const click = () => test.app.inject({ method: 'POST', url: '/api/mail/order', headers: test.headers, payload: { partId: part(1).id, requestId } })
    const responses = await Promise.all([click(), click()])
    expect(responses.map((response) => response.json().results[0].status)).toEqual(['sent', 'sent'])
    expect(test.mailer.sent).toHaveLength(1)
    expect(test.database.getState().emails).toHaveLength(1)
  })

  it('uses up a number an older single send held for the part, and clears it once the order goes out', async () => {
    const test = await setup([orderPart(1), orderPart(2, 'VEN-002')])
    test.database.setState({ ...test.database.getState(), poReservations: { [part(1).id]: 'PO-26-00042', other: 'PO-26-00043' } })
    const results = (await test.request('order')).json().results.map((result: { poNumber: string; partIds: string[] }) => [result.partIds[0], result.poNumber])
    expect(results).toEqual([[part(1).id, 'PO-26-00042'], [part(2).id, `PO-${yy}-00001`]])
    expect(test.database.getState().poReservations).toEqual({ other: 'PO-26-00043' })
  })

  it('reports a storage failure in plain words, without server paths or the provider reply', async () => {
    const broken = part(1); broken.drawing = { id: 'unreadable-1', name: 'plate-1.pdf', type: 'PDF', attachedAt: '2026-10-01' }
    const test = await setup([broken])
    const failed = await test.request()
    expect(failed.json().results).toMatchObject([{ ok: false, status: 'failed', error: 'Could not read a drawing or CAD file for the email. Try again.' }])
    expect(failed.body).not.toContain('EACCES')
    expect(failed.body).not.toContain('outbox')
    expect(test.mailer.sent).toEqual([])
    const state = test.database.getState()
    test.database.setState({ ...state, parts: state.parts.map((item) => ({ ...item, drawing: { ...item.drawing!, id: 'pdf-1' } })) })
    expect((await test.request()).json().results).toMatchObject([{ ok: true, status: 'sent' }])
  })

})
