import { describe, expect, it } from 'vitest'
import { combinedEmail, orderEmail, rfqEmail } from '../../src/modules/procurement/domain/email-templates.js'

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

  it('links the STEP model on a purchase order, never on an RFQ built from the drawing alone', () => {
    expect(rfqEmail({ part, vendorName: 'Apex', links: [pdf], sender }).html).not.toContain('STEP')
    const order = orderEmail({ part, vendorName: 'Apex', links: [pdf, step], sender, order: { poNumber: 'PO-1', price: '10', expectedDate: '2026-10-08', quantity: 1 } })
    expect(order.text).toContain(`- 3D model (STEP): ${step.url}`)
    expect(order.html).toContain('3D model (STEP)')
  })

  it('builds a purchase order with PO number, price and delivery date', () => {
    const mail = orderEmail({ part, vendorName: 'Apex', links: [pdf], sender, order: { poNumber: 'PO-5069-003-001-20260930', price: '12500', expectedDate: '2026-10-08', quantity: 2 } })
    expect(mail.subject).toBe('Purchase order PO-5069-003-001-20260930 · 5069-003-001 · Punch <mounting> block')
    expect(mail.text).toContain('Unit price: ₹12,500 · Amount: ₹25,000')
    expect(mail.text).toContain('Order total: ₹25,000')
    expect(mail.text).toContain('Required delivery: 08 October 2026')
    expect(mail.html).toContain('Order total')
  })

  it('brands every email with the logo, the company footer and the document reference', () => {
    const mail = rfqEmail({ part, vendorName: 'Apex', links: [pdf], sender, date: new Date('2026-10-09T08:00:00Z') })
    expect(mail.html).toContain('src="cid:logo@densotech"')
    expect(mail.html).toContain('REQUEST FOR QUOTATION')
    expect(mail.html).toContain('Model 5069 #1')
    expect(mail.html).toContain('09 October 2026')
    for (const detail of ['Plot No: 272, JLPL Industrial Area, Sector 82, Mohali-140308, Punjab, India.', '+91 94630-00105', '+91 94630-00106', 'info@densotech.in', 'densotech.in']) {
      expect(mail.html).toContain(detail)
      expect(mail.text).toContain(detail)
    }
    expect(mail.html).toContain('href="tel:+919463000105"')
    const order = orderEmail({ part, vendorName: 'Apex', links: [pdf], sender, order: { poNumber: 'PO-1', price: '500', expectedDate: '2026-10-08', quantity: 2 } })
    expect(order.html).toContain('PURCHASE ORDER')
    expect(order.html).toContain('₹1,000')
    // Each document type has its own colour: Denso blue for RFQs, green for purchase orders.
    expect(mail.html).toContain('#0a21c0')
    expect(mail.html).not.toContain('#0f6b4f')
    expect(order.html).toContain('#0f6b4f')
    expect(order.html).not.toContain('#0a21c0')
  })

  it('shows a part picture only when a preview Content-ID is given', () => {
    expect(rfqEmail({ part, vendorName: 'Apex', links: [pdf], sender, previewCid: 'part-a@densotech' }).html).toContain('src="cid:part-a@densotech"')
    const without = rfqEmail({ part, vendorName: 'Apex', links: [pdf], sender }).html
    expect(without).not.toContain('cid:part-')
  })

  it('groups a combined email by assembly in part-number order', () => {
    const line = (partNo: string, assemblyName: string) => ({ part: { ...part, partNo, assemblyName }, links: [pdf] })
    const mail = combinedEmail('RFQ', '5069', 'Apex', [line('5069-002-001', 'Drive'), line('5069-001-002', 'Frame'), line('5069-001-001', 'Frame')], sender)
    expect(mail.subject).toBe('Request for quotation · Model 5069 #1 · 3 parts')
    expect(mail.html.indexOf('ASSEMBLY 001 · FRAME')).toBeLessThan(mail.html.indexOf('ASSEMBLY 002 · DRIVE'))
    expect(mail.html.split('ASSEMBLY 001 · FRAME')).toHaveLength(2)
    expect(mail.html.indexOf('5069-001-001')).toBeLessThan(mail.html.indexOf('5069-001-002'))
    expect(mail.text).toContain('We invite your quotation for the items listed below.')
    expect(mail.text).toContain('3. 5069-002-001')
  })

  it('totals a multi-part order from unit prices and prints paise with two decimals', () => {
    const line = (partNo: string, price: string, quantity: number) => ({ part: { ...part, partNo, quantity }, links: [pdf], price, expectedDate: '2026-10-28' })
    const mail = combinedEmail('ORDER', '5069', 'Apex', [line('5069-001-001', '1840.5', 4), line('5069-001-002', '6250', 2)], sender, 'PO-5069-20261010')
    expect(mail.text).toContain('Unit price: ₹1,840.50 · Amount: ₹7,362')
    expect(mail.text).toContain('Unit price: ₹6,250 · Amount: ₹12,500')
    expect(mail.text).toContain('Total quantity: 6')
    expect(mail.text).toContain('Order total: ₹19,862')
  })
})
