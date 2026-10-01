import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { MailDeps } from '../src/mail/service.js'
import type { DriveStore, FileInput, Mailer, OutgoingMail } from '../src/mail/types.js'

class FakeMailer implements Mailer {
  sent: OutgoingMail[] = []
  failFor = new Set<string>()
  async send(mail: OutgoingMail) {
    if (this.failFor.has(mail.to)) throw new Error('Mailbox unavailable')
    this.sent.push(mail)
    return { messageId: `msg-${this.sent.length}` }
  }
}

class FakeDrive implements DriveStore {
  files: FileInput[] = []
  shares: { fileId: string; email: string }[] = []
  async ensureFile(file: FileInput) {
    if (file.fileId) return { fileId: file.fileId, url: `https://drive.test/${file.fileId}` }
    this.files.push(file)
    return { fileId: `file-${this.files.length}`, url: `https://drive.test/file-${this.files.length}` }
  }
  async shareWith(fileId: string, email: string) {
    this.shares.push({ fileId, email })
    return { invited: email.endsWith('.noaccount') }
  }
}

function setup(redirectTo?: string) {
  const mailer = new FakeMailer()
  const drive = new FakeDrive()
  const deps: MailDeps = { mode: 'preview', mailer, drive, redirectTo }
  return { mailer, drive, app: createApp(deps, { fromName: 'Denso Tech PPC', outboxDir: 'outbox-test' }) }
}

const part = { machineCode: '5069', partNo: '5069-003-001', partName: 'Punch mounting block', assemblyName: 'Press head', quantity: 2, material: 'EN24' }
const sender = { name: 'Rahul Mehta', role: 'PPC' }
const recipients = [
  { vendorCode: 'VEN-001', name: 'Apex Precision Works', email: 'quotes@apex.test' },
  { vendorCode: 'VEN-002', name: 'Meridian Toolcraft', email: 'sales@meridian.noaccount' },
]
const pdf = Buffer.from('%PDF-1.4 drawing')

describe('POST /api/mail/rfq', () => {
  it('uploads the drawing once, shares it with each vendor, and sends one email per vendor', async () => {
    const { app, mailer, drive } = setup()
    const response = await request(app).post('/api/mail/rfq')
      .field('payload', JSON.stringify({ part, recipients, sender, files: { drawing: { name: 'plate.pdf' }, step: { name: 'plate.step' } } }))
      .attach('drawing', pdf, 'plate.pdf')
      .attach('step', Buffer.from('ISO-10303-21;'), 'plate.step')
      .expect(200)
    expect(drive.files.map((file) => file.name)).toEqual(['plate.pdf', 'plate.step'])
    expect(drive.shares).toEqual([
      { fileId: 'file-1', email: 'quotes@apex.test' }, { fileId: 'file-2', email: 'quotes@apex.test' },
      { fileId: 'file-1', email: 'sales@meridian.noaccount' }, { fileId: 'file-2', email: 'sales@meridian.noaccount' },
    ])
    expect(mailer.sent.map((mail) => mail.to)).toEqual(['quotes@apex.test', 'sales@meridian.noaccount'])
    expect(mailer.sent[0].text).toContain('https://drive.test/file-1')
    expect(mailer.sent[0].text).toContain('https://drive.test/file-2')
    expect(response.body.results.map((result: { ok: boolean; invited: boolean }) => [result.ok, result.invited])).toEqual([[true, false], [true, true]])
    expect(response.body.links.drawing).toEqual({ fileId: 'file-1', url: 'https://drive.test/file-1' })
  })

  it('reuses a stored Drive file and reports a failed vendor without stopping the others', async () => {
    const { app, mailer, drive } = setup()
    mailer.failFor.add('quotes@apex.test')
    const response = await request(app).post('/api/mail/rfq')
      .field('payload', JSON.stringify({ part, recipients, sender, files: { drawing: { name: 'plate.pdf', fileId: 'drive-9' } } }))
      .expect(200)
    expect(drive.files).toHaveLength(0)
    expect(response.body.results[0]).toMatchObject({ vendorCode: 'VEN-001', ok: false, error: 'Mailbox unavailable' })
    expect(response.body.results[1]).toMatchObject({ vendorCode: 'VEN-002', ok: true })
  })

  it('sends everything to the test inbox when the redirect switch is on', async () => {
    const { app, mailer, drive } = setup('tester@company.test')
    await request(app).post('/api/mail/rfq')
      .field('payload', JSON.stringify({ part, recipients, sender, files: { drawing: { name: 'plate.pdf' } } }))
      .attach('drawing', pdf, 'plate.pdf')
      .expect(200)
    expect(mailer.sent.every((mail) => mail.to === 'tester@company.test')).toBe(true)
    expect(mailer.sent[0].subject).toMatch(/^\[TEST for quotes@apex.test\] Request for quotation/)
    expect(drive.shares.every((share) => share.email === 'tester@company.test')).toBe(true)
  })

  it('rejects a missing drawing, a wrong file type, and a bad payload', async () => {
    const { app } = setup()
    const payload = JSON.stringify({ part, recipients, sender, files: { drawing: { name: 'plate.pdf' } } })
    expect((await request(app).post('/api/mail/rfq').field('payload', payload).expect(400)).body.error).toMatch(/PDF drawing is required/)
    expect((await request(app).post('/api/mail/rfq').field('payload', payload).attach('drawing', pdf, 'plate.docx').expect(400)).body.error).toMatch(/\.pdf/)
    const noVendors = JSON.stringify({ part, recipients: [], sender, files: { drawing: { name: 'plate.pdf' } } })
    expect((await request(app).post('/api/mail/rfq').field('payload', noVendors).attach('drawing', pdf, 'plate.pdf').expect(400)).body.error).toMatch(/recipients/)
  })
})

describe('POST /api/mail/order', () => {
  it('sends the purchase order to the winning vendor', async () => {
    const { app, mailer } = setup()
    const order = { poNumber: 'PO-5069-003-001-20260930', price: '12500', expectedDate: '2026-10-08', quantity: 2 }
    const response = await request(app).post('/api/mail/order')
      .field('payload', JSON.stringify({ part, recipient: recipients[0], sender, order, files: { drawing: { name: 'plate.pdf' } } }))
      .attach('drawing', pdf, 'plate.pdf')
      .expect(200)
    expect(response.body.results).toHaveLength(1)
    expect(mailer.sent[0].subject).toBe('Purchase order PO-5069-003-001-20260930 · 5069-003-001 · Punch mounting block')
    expect(mailer.sent[0].text).toContain('Agreed price: ₹12,500')
  })
})

describe('GET /api/mail/status', () => {
  it('reports the mode and test redirect', async () => {
    const { app } = setup('tester@company.test')
    expect((await request(app).get('/api/mail/status').expect(200)).body).toMatchObject({ mode: 'preview', redirectTo: 'tester@company.test', ready: true })
  })
})
