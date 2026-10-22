import { describe, expect, it } from 'vitest'
import { multipart, signIn, testApp } from '../support/harness.js'

const part = { machineCode: '5069', partNo: '5069-003-001', partName: 'Punch mounting block', assemblyName: 'Press head', quantity: 2, material: 'EN24' }
const sender = { name: 'Rahul Mehta', role: 'PPC' }
const recipients = [
  { vendorCode: 'VEN-001', name: 'Apex Precision Works', email: 'quotes@apex.test' },
  { vendorCode: 'VEN-002', name: 'Meridian Toolcraft', email: 'sales@meridian.noaccount' },
]
const pdf = Buffer.from('%PDF-1.4 drawing')
const rfq = (files: object) => JSON.stringify({ part, recipients, sender, files })

describe('POST /api/mail/rfq', () => {
  it.each(['drawing', 'step'] as const)('rejects oversized %s uploads before sharing or sending', async (field) => {
    const { app, mailer, drive } = await testApp()
    try {
      const response = await app.inject({ method: 'POST', url: '/api/mail/rfq', ...await multipart({ payload: rfq({ drawing: { name: 'plate.pdf' } }) }, [
        { field, name: field === 'drawing' ? 'plate.pdf' : 'plate.step', content: Buffer.alloc(50 * 1024 + 1) },
      ]) })
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toContain('50 KB')
      expect(drive.files).toHaveLength(0)
      expect(mailer.sent).toHaveLength(0)
    } finally { await app.close() }
  })
  it('uploads the drawing once, shares it with each vendor, sends one email per vendor, and keeps the STEP model for the order', async () => {
    const { app, mailer, drive } = await testApp()
    const response = await app.inject({
      method: 'POST', url: '/api/mail/rfq',
      ...await multipart({ payload: rfq({ drawing: { name: 'plate.pdf' }, step: { name: 'plate.step' } }) }, [
        { field: 'drawing', name: 'plate.pdf', content: pdf },
        { field: 'step', name: 'plate.step', content: Buffer.from('ISO-10303-21;') },
      ]),
    })
    expect(response.statusCode).toBe(200)
    const body = response.json()
    // An RFQ carries the PDF drawing only; the uploaded STEP model is neither stored nor shared.
    expect(drive.files.map((file) => file.name)).toEqual(['plate.pdf'])
    expect(drive.shares).toEqual([{ fileId: 'file-1', email: 'quotes@apex.test' }, { fileId: 'file-1', email: 'sales@meridian.noaccount' }])
    expect(mailer.sent.map((mail) => mail.to)).toEqual(['quotes@apex.test', 'sales@meridian.noaccount'])
    expect(mailer.sent[0].text).toContain('https://drive.test/file-1')
    expect(mailer.sent[0].text).not.toContain('STEP')
    expect(body.links.step).toBeUndefined()
    expect(body.results.map((result: { ok: boolean; invited: boolean }) => [result.ok, result.invited])).toEqual([[true, false], [true, true]])
    expect(body.links.drawing).toEqual({ fileId: 'file-1', url: 'https://drive.test/file-1' })
  })

  it('reuses a stored Drive file and reports a failed vendor without stopping the others', async () => {
    const { app, mailer, drive } = await testApp()
    mailer.failFor.add('quotes@apex.test')
    const response = await app.inject({ method: 'POST', url: '/api/mail/rfq', ...await multipart({ payload: rfq({ drawing: { name: 'plate.pdf', fileId: 'drive-9' } }) }) })
    expect(response.statusCode).toBe(200)
    expect(drive.files).toHaveLength(0)
    // The person reads what happened; the provider's own words go to the server log.
    expect(response.json().results[0]).toMatchObject({ vendorCode: 'VEN-001', ok: false, error: 'The email could not be sent. Try again.' })
    expect(response.json().results[1]).toMatchObject({ vendorCode: 'VEN-002', ok: true })
  })

  it('sends everything to the test inbox when the redirect switch is on', async () => {
    const { app, mailer, drive } = await testApp({ redirectTo: 'tester@company.test' })
    await app.inject({ method: 'POST', url: '/api/mail/rfq', ...await multipart({ payload: rfq({ drawing: { name: 'plate.pdf' } }) }, [{ field: 'drawing', name: 'plate.pdf', content: pdf }]) })
    expect(mailer.sent.every((mail) => mail.to === 'tester@company.test')).toBe(true)
    expect(mailer.sent[0].subject).toMatch(/^\[TEST for quotes@apex.test\] Request for quotation/)
    expect(drive.shares.every((share) => share.email === 'tester@company.test')).toBe(true)
  })

  it('rejects a missing drawing, a wrong file type, and a bad payload', async () => {
    const { app } = await testApp()
    const send = async (fields: Record<string, string>, files: { field: string; name: string; content: Buffer }[] = []) =>
      app.inject({ method: 'POST', url: '/api/mail/rfq', ...await multipart(fields, files) })
    const missing = await send({ payload: rfq({ drawing: { name: 'plate.pdf' } }) })
    expect([missing.statusCode, missing.json().error]).toEqual([400, 'The PDF drawing is required.'])
    const wrongType = await send({ payload: rfq({ drawing: { name: 'plate.pdf' } }) }, [{ field: 'drawing', name: 'plate.docx', content: pdf }])
    expect(wrongType.statusCode).toBe(400)
    expect(wrongType.json().error).toMatch(/\.pdf/)
    const noVendors = await send({ payload: JSON.stringify({ part, recipients: [], sender, files: { drawing: { name: 'plate.pdf' } } }) }, [{ field: 'drawing', name: 'plate.pdf', content: pdf }])
    expect(noVendors.statusCode).toBe(400)
    expect(noVendors.json().error).toMatch(/recipients/)
  })
})

describe('POST /api/mail/order', () => {
  it('sends the purchase order to the winning vendor', async () => {
    const { app, mailer } = await testApp()
    const order = { poNumber: 'PO-5069-003-001-20260930', price: '12500', expectedDate: '2026-10-08', quantity: 2 }
    const response = await app.inject({
      method: 'POST', url: '/api/mail/order',
      ...await multipart({ payload: JSON.stringify({ part, recipient: recipients[0], sender, order, files: { drawing: { name: 'plate.pdf' }, step: { name: 'plate.step' } } }) }, [
        { field: 'drawing', name: 'plate.pdf', content: pdf },
        { field: 'step', name: 'plate.step', content: Buffer.from('ISO-10303-21;') },
      ]),
    })
    expect(response.statusCode).toBe(200)
    expect(response.json().results).toHaveLength(1)
    expect(mailer.sent[0].subject).toBe('Purchase order PO-5069-003-001-20260930 · 5069-003-001 · Punch mounting block')
    // Unit price × quantity, with the order total, and the STEP model shared with the winner.
    expect(mailer.sent[0].text).toContain('Unit price: ₹12,500 · Amount: ₹25,000')
    expect(mailer.sent[0].text).toContain('Order total: ₹25,000')
    expect(mailer.sent[0].text).toContain('3D model (STEP): https://drive.test/file-2')
    expect(response.json().links.step).toEqual({ fileId: 'file-2', url: 'https://drive.test/file-2' })
  })
})

describe('mail permissions', () => {
  it('stays open while MAIL_REQUIRES_AUTH is off, as the app has no login screen yet', async () => {
    const { app } = await testApp()
    expect((await app.inject({ method: 'GET', url: '/api/mail/status' })).json()).toMatchObject({ mode: 'google', requiresAuth: false, ready: true })
  })

  it('needs rfq:send once MAIL_REQUIRES_AUTH is on: PPC may send, Designer may not', async () => {
    const { app, mailer } = await testApp({ env: { MAIL_REQUIRES_AUTH: 'true' } })
    const form = async () => multipart({ payload: rfq({ drawing: { name: 'plate.pdf' } }) }, [{ field: 'drawing', name: 'plate.pdf', content: pdf }])
    const anonymous = await app.inject({ method: 'POST', url: '/api/mail/rfq', ...await form() })
    expect(anonymous.statusCode).toBe(401)
    const designer = await signIn(app, 'designer')
    const designerForm = await form()
    const denied = await app.inject({ method: 'POST', url: '/api/mail/rfq', payload: designerForm.payload, headers: { ...designerForm.headers, ...designer } })
    expect([denied.statusCode, denied.json().error]).toEqual([403, 'Missing permission: rfq:send.'])
    const ppc = await signIn(app, 'ppc')
    const { payload, headers } = await form()
    const allowed = await app.inject({ method: 'POST', url: '/api/mail/rfq', payload, headers: { ...headers, ...ppc } })
    expect(allowed.statusCode).toBe(200)
    expect(mailer.sent).toHaveLength(2)
  })
})
