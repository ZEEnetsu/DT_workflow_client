import { describe, expect, it } from 'vitest'
import { combinedEmail, orderEmail, rfqEmail, vendorNoticeEmail } from '../../src/modules/procurement/domain/email-templates.js'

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

  it('allows vendor colleagues to receive forwarded MFG and STD RFQs and orders', () => {
    for (const kind of ['RFQ', 'ORDER'] as const) {
      for (const links of [[pdf, step], []]) {
        const mail = combinedEmail(kind, '5069', 'Apex & Sons', [{ part, links }], sender, kind === 'ORDER' ? 'PO-1' : undefined)
        const notice = `Prepared for Apex & Sons. You may forward this ${kind === 'ORDER' ? 'purchase order' : 'quotation request'}${links.length ? ' and its drawing links' : ''} to colleagues working on it.`
        expect(mail.text).toContain(notice)
        expect(mail.html).toContain(notice.replace('&', '&amp;'))
        expect(mail.text).not.toContain('Please do not forward')
        if (kind === 'ORDER' && !links.length) expect(mail.text).not.toContain('linked drawings')
      }
    }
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

  it('adds STD GST and optional terms after parts only when every vendor line is priced', () => {
    const priced = combinedEmail('ORDER', '5069', 'Apex', [
      { part: { ...part, partNo: '5069-003-001', quantity: 2 }, links: [], price: '1.01' },
      { part: { ...part, partNo: '5069-003-002', quantity: 1 }, links: [], price: '2.01' },
    ], sender, 'PO-26-00100', undefined, undefined, { paymentTerms: 'Net 30', freight: 'At actuals', warranty: '<12 months>', delivery: '', packingAndForwarding: 'Included' })
    expect(priced.text).toContain('Subtotal: ₹4.03\nGST (18%): ₹0.73\nGrand total: ₹4.76')
    expect(priced.text.indexOf('2. 5069-003-002')).toBeLessThan(priced.text.indexOf('PO terms'))
    expect(priced.text).toContain('Warranty: <12 months>')
    expect(priced.text).not.toContain('\nDelivery:')
    expect(priced.html).toContain('Warranty')
    expect(priced.html).toContain('&lt;12 months&gt;')
    expect(priced.html).not.toContain('Delivery</td>')
    const partial = combinedEmail('ORDER', '5069', 'Apex', [
      { part: { ...part, partNo: '5069-003-001' }, links: [], price: '1.01' },
      { part: { ...part, partNo: '5069-003-002' }, links: [] },
    ], sender, 'PO-26-00101', undefined, undefined, {})
    for (const body of [partial.text, partial.html]) {
      expect(body).toContain('18%')
      for (const word of ['₹', 'Subtotal', 'Grand total', 'GST (18%)']) expect(body).not.toContain(word)
    }
    expect(partial.text).toContain('GST rate: 18%')
    expect(combinedEmail('ORDER', '5069', 'Apex', [{ part, links: [], price: '1.01' }], sender, 'MFG-1').text).toContain('Order total: ₹2.02')
  })

  it('sends a purchase order with any unpriced line as quantities only, with no price anywhere', () => {
    const line = (partNo: string, price: string, quantity: number) => ({ part: { ...part, partNo, quantity }, links: [pdf], price, expectedDate: '2026-10-28' })
    const mail = combinedEmail('ORDER', '5069', 'Apex', [line('5069-001-001', '1840.5', 4), line('5069-001-002', '', 2)], sender, 'PO-26-00007')
    for (const body of [mail.html, mail.text]) {
      for (const word of ['₹', 'Unit price', 'UNIT PRICE', 'Amount', 'AMOUNT', 'Order total', 'ORDER TOTAL', 'per piece']) expect(body).not.toContain(word)
    }
    expect(mail.text).toContain('Total quantity: 6')
    expect(mail.text).toContain('PO date:')
    expect(mail.text).toMatch(/Deliver by: 28 October 2026 · Total quantity: 6/)
    expect(mail.text).toContain('Required delivery: 28 October 2026')
    expect(mail.text).toContain('Quote PO-26-00007 on your invoice and delivery challan.')
    expect(mail.html).toContain('TOTAL QUANTITY')
    // A single-part order without a price reads the same way.
    const single = orderEmail({ part, vendorName: 'Apex', links: [pdf], sender, order: { poNumber: 'PO-1', expectedDate: '2026-10-08', quantity: 2 } })
    expect(single.text).not.toContain('₹')
    expect(single.text).toContain('Total quantity: 2')
  })

  it('cancels a purchase order with parts and quantities only, quoting the note and never a price, link or reason', () => {
    const director = { name: 'Asha Rao', role: 'Director' }
    const lines = [{ partNo: '5069-003-002', partName: 'Guide <pin>', assemblyName: 'Press head', quantity: 4 }, { partNo: '5069-003-001', partName: 'Punch block', assemblyName: 'Press head', quantity: 2 }]
    const mail = vendorNoticeEmail({ kind: 'CANCEL', machineCode: '5069-2', vendorName: 'Apex & Sons', lines, sender: director, poNumber: 'PO-26-00007', note: 'Hold the "steel" <please>', remaining: 3, date: new Date('2026-10-20T05:00:00Z') })
    expect(mail.subject).toBe('Order cancelled · PO-26-00007 · stop all work')
    expect(mail.text).toContain('Please stop all work on these items immediately.')
    expect(mail.text).toContain('The remaining 3 items on PO-26-00007 stay on order.')
    expect(mail.text).toContain('Note from Asha Rao: "Hold the "steel" <please>"')
    expect(mail.html).toContain('Hold the &quot;steel&quot; &lt;please&gt;')
    expect(mail.html).toContain('Guide &lt;pin&gt;')
    expect(mail.text.indexOf('5069-003-001')).toBeLessThan(mail.text.indexOf('5069-003-002'))
    expect(mail.text).toContain('Quantity: 4')
    expect(mail.text).toContain('Model: 5069 #2')
    for (const body of [mail.html, mail.text]) for (const word of ['₹', 'Unit price', 'Amount', 'Order total', 'drive.google', 'Drawing (PDF)', 'http://', 'Reason']) expect(body).not.toContain(word)
    // A whole-order cancellation says nothing about remaining items; without a note there is no quote.
    const whole = vendorNoticeEmail({ kind: 'CANCEL', machineCode: '5069', vendorName: 'Apex', lines, sender: director, poNumber: 'PO-26-00007' })
    expect(whole.text).not.toContain('remaining')
    expect(whole.text).not.toContain('Note from')
  })

  it('withdraws a quotation request: do not quote, named by the vendor order label', () => {
    const mail = vendorNoticeEmail({ kind: 'WITHDRAW', machineCode: '5069-2', vendorName: 'Apex', lines: [{ partNo: '5069-003-001', partName: 'Punch block', quantity: 2 }], sender: { name: 'Asha Rao', role: 'Director' }, note: 'Thanks for your time' })
    expect(mail.subject).toBe('Quotation request withdrawn · Model 5069 #2')
    expect(mail.text).toContain('Please do not quote for it.')
    expect(mail.text).toContain('Note from Asha Rao: "Thanks for your time"')
    expect(mail.html).toContain('src="cid:logo@densotech"')
    for (const body of [mail.html, mail.text]) for (const word of ['₹', 'Unit price', 'Drawing (PDF)', 'Purchase order']) expect(body).not.toContain(word)
  })
  it('heads a purchase order with its one delivery day, or with "See each line" and the day on every line when they differ', () => {
    const line = (partNo: string, expectedDate: string) => ({ part: { ...part, partNo }, links: [pdf], price: '100', expectedDate })
    const same = combinedEmail('ORDER', '5069', 'Apex', [line('5069-001-001', '2026-11-12'), line('5069-001-002', '2026-11-12')], sender, 'PO-26-00001')
    expect(same.text).toMatch(/Deliver by: 12 November 2026 · Order total/)
    expect(same.html).not.toContain('Deliver by 12 November 2026')
    const mixed = combinedEmail('ORDER', '5069', 'Apex', [line('5069-001-001', '2026-11-21'), line('5069-001-002', '2026-11-12')], sender, 'PO-26-00002')
    expect(mixed.text).toMatch(/Deliver by: See each line · Order total/)
    for (const date of ['12 November 2026', '21 November 2026']) {
      expect(mixed.text).toContain(`Required delivery: ${date}`)
      expect(mixed.html).toContain(`Deliver by ${date}`)
    }
  })

  describe('STD parts', () => {
    const std = (partNo: string, modelNo: string, description: string, assemblyName = 'Control panel') => ({ machineCode: '5070', partNo, partName: description || modelNo || partNo, assemblyName, quantity: 2, material: '', modelNo, make: 'Mitsubishi', description })
    const parts = [std('5070-901-003', 'FX5-4DA-ADP', 'PLC ANALOG O/P CARD'), std('5070-901-010', '', 'HEX BOLT M6x20', 'Frame'), std('5070-901-002', 'FX5-4AD-ADP', 'PLC ANALOG I/P CARD')]
    const purchase = { name: 'Neha Purchase', role: 'Purchase' }
    const noMachine = (mail: { subject: string; html: string; text: string }) => {
      for (const body of [mail.subject, mail.html, mail.text]) {
        for (const word of ['Assembly', 'ASSEMBLY', 'Control panel', 'CONTROL PANEL', 'Model 5070', 'Model: 5070', '5070 #1', 'Frame']) expect(body).not.toContain(word)
      }
    }

    it('asks for quotations by Model No., with no assembly and no machine model', () => {
      const mail = combinedEmail('RFQ', '5070', 'Apex', parts.map((part) => ({ part, links: [] })), purchase, undefined, new Date('2026-12-24T05:00:00Z'), undefined, undefined, {}, { std: true })
      noMachine(mail)
      expect(mail.subject).toBe('Request for quotation · 3 parts')
      expect(mail.html).toContain('24 December 2026')
      expect(mail.text).toMatch(/^REQUEST FOR QUOTATION 24 December 2026\nItems: 3 · Total quantity: 6/)
      expect(mail.html).toContain('font-weight:600;color:#111827;">FX5-4AD-ADP</div>')
      expect(mail.html).toContain('PLC ANALOG I/P CARD &middot; Make Mitsubishi')
      // Model No. order, parts without one last.
      expect(mail.text.indexOf('1. FX5-4AD-ADP · PLC ANALOG I/P CARD')).toBeLessThan(mail.text.indexOf('2. FX5-4DA-ADP · PLC ANALOG O/P CARD'))
      expect(mail.text).toContain('3. HEX BOLT M6x20\n   Part no.: 5070-901-010 · Make: Mitsubishi')
      expect(mail.text).toContain('   Part no.: 5070-901-002 · Make: Mitsubishi')
      expect(mail.text).not.toContain('Model No.:')
    })

    it('orders by Model No. without the assembly or machine model, and names one part by its Model No.', () => {
      const lines = parts.map((part) => ({ part, links: [], price: '100', expectedDate: '2026-12-30' }))
      const mail = combinedEmail('ORDER', '5070', 'Apex', lines, purchase, 'PO-26-00042', undefined, undefined, {}, undefined, { std: true })
      noMachine(mail)
      expect(mail.subject).toBe('Purchase order PO-26-00042 · 3 parts')
      expect(mail.text).toMatch(/PO date: [^\n]+ · Deliver by: 30 December 2026 · Total quantity: 6/)
      expect(mail.text).toContain('Grand total')
      expect(combinedEmail('ORDER', '5070', 'Apex', [lines[0]], purchase, 'PO-26-00043', undefined, undefined, {}, undefined, { std: true }).subject).toBe('Purchase order PO-26-00043 · FX5-4DA-ADP · PLC ANALOG O/P CARD')
      expect(combinedEmail('RFQ', '5070', 'Apex', [{ part: parts[1], links: [] }], purchase, undefined, undefined, undefined, undefined, {}, { std: true }).subject).toBe('Request for quotation · 5070-901-010 · HEX BOLT M6x20')
    })

    it('cancels an STD purchase order by Model No., with no assembly and no machine model', () => {
      const mail = vendorNoticeEmail({ kind: 'CANCEL', machineCode: '5070', vendorName: 'Apex', std: true, sender: { name: 'Asha Rao', role: 'Director' }, poNumber: 'PO-26-00042',
        lines: parts.map((part) => ({ partNo: part.partNo, partName: part.partName, modelNo: part.modelNo, description: part.description, quantity: 2 })) })
      noMachine(mail)
      expect(mail.subject).toBe('Order cancelled · PO-26-00042 · stop all work')
      expect(mail.text).toContain('1. FX5-4AD-ADP · PLC ANALOG I/P CARD\n   Part no.: 5070-901-002\n   Quantity: 2')
      expect(mail.html).toContain('font-weight:600;color:#111827;">FX5-4AD-ADP</div>')
    })
  })

  it("names the part in a one-part combined email's subject, as a row's own send did", () => {
    const one = [{ part, links: [pdf], price: '100', expectedDate: '2026-11-12' }]
    expect(combinedEmail('RFQ', '5069', 'Apex', one, sender).subject).toBe('Request for quotation · 5069-003-001 · Punch <mounting> block')
    expect(combinedEmail('ORDER', '5069-2', 'Apex', one, sender, 'PO-26-00003').subject).toBe('Purchase order PO-26-00003 · 5069-003-001 · Punch <mounting> block')
  })
})
