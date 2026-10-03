import { describe, expect, it } from 'vitest'
import { orderEmail, rfqEmail } from '../../src/modules/procurement/domain/email-templates.js'

const part = { machineCode: '5069', partNo: '5069-003-001', partName: 'Punch <mounting> block', assemblyName: 'Press head', quantity: 2, material: 'EN24', hardening: '52–56 HRC', surfaceTreatment: '—' }
const sender = { name: 'Rahul Mehta', role: 'PPC' }
const pdf = { label: 'Drawing (PDF)', name: '5069-003-001.pdf', url: 'https://drive.google.com/file/d/abc/view' }
const step = { label: '3D model (STEP)', name: 'block.step', url: 'https://drive.google.com/file/d/def/view' }

describe('email templates', () => {
  it('builds an RFQ with the part details and escaped values', () => {
    const mail = rfqEmail({ part, vendorName: 'Apex & Sons', links: [pdf], sender })
    expect(mail.subject).toBe('Request for quotation · 5069-003-001 · Punch <mounting> block')
    expect(mail.html).toContain('Punch &lt;mounting&gt; block')
    expect(mail.html).toContain('Dear Apex &amp; Sons,')
    expect(mail.html).toContain('52–56 HRC')
    expect(mail.html).toContain(pdf.url)
    expect(mail.text).toContain('Quantity: 2')
    expect(mail.text).toContain(`- Drawing (PDF): ${pdf.url}`)
    expect(mail.text).toContain('unit price')
  })

  it('links the STEP model only when one is given', () => {
    expect(rfqEmail({ part, vendorName: 'Apex', links: [pdf], sender }).html).not.toContain('STEP')
    expect(rfqEmail({ part, vendorName: 'Apex', links: [pdf, step], sender }).text).toContain(`- 3D model (STEP): ${step.url}`)
  })

  it('builds a purchase order with PO number, price and delivery date', () => {
    const mail = orderEmail({ part, vendorName: 'Apex', links: [pdf], sender, order: { poNumber: 'PO-5069-003-001-20260930', price: '12500', expectedDate: '2026-10-08', quantity: 2 } })
    expect(mail.subject).toBe('Purchase order PO-5069-003-001-20260930 · 5069-003-001 · Punch <mounting> block')
    expect(mail.text).toContain('Agreed price: ₹12,500')
    expect(mail.text).toContain('Required delivery: 08 October 2026')
  })
})
