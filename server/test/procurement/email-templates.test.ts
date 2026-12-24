import { describe, expect, it } from 'vitest'
import { vendorNoticeEmail } from '../../src/modules/procurement/domain/email-templates.js'
import { attachedText, attachmentsEmail, mfgPoEmail, mfgRfqEmail, PO_ACKNOWLEDGEMENT, type MfgLine } from '../../src/modules/procurement/domain/vendor-mail/mfg.js'
import { stdPoEmail, stdRfqEmail, type StdLine } from '../../src/modules/procurement/domain/vendor-mail/std.js'
import { inWords } from '../../src/modules/procurement/domain/vendor-mail/words.js'
import { COMPANY } from '../../src/modules/procurement/domain/company.js'

const vendor = { name: 'Precision & Sons', addressLines: ['B-34, Focal Point, Phase VIII', 'Ludhiana 141010, Punjab'], gstin: '03AABFP7781K1Z2', phone: '+91 98765-43210' }
const ppc = { name: 'Rohit Bansal', role: 'PPC', email: 'ppc@densotech.in' }
const purchase = { name: 'Neha Verma', role: 'Purchase', email: 'purchase@densotech.in' }
const date = new Date('2026-12-24T05:00:00Z')
const mfg = (partNo: string, extra: Partial<MfgLine> = {}): MfgLine => ({ partNo, partName: `Plate <${partNo.slice(-3)}>`, material: 'EN8', hardening: '50–55 HRC', surfaceTreatment: 'Black oxide', quantity: 2, files: ['PDF', 'STEP'], ...extra })
const attachments = { files: 4, kinds: ['PDF', 'STEP'] as const, emails: 1 }
/** Any web link but the company site and the font. */
const fileLink = /href="https?:\/\/(?!densotech\.in|fonts\.googleapis\.com)/
const all = (mail: { subject: string; html: string; text: string }) => [mail.subject, mail.html, mail.text]

describe('MFG RFQ', () => {
  const mail = mfgRfqEmail({ number: 'RFQ-26-00118', date, vendor, sender: ppc, lines: [mfg('5069-003-001'), mfg('5069-001-004', { materialTerms: { source: 'house', specification: 'EN31 flat', quantity: 2, unit: 'pcs', sizeNote: '70 × 50 × 95 mm', expectedReturn: 0 } })], instruction: 'Quote <both> as a set.', attachments: { ...attachments, kinds: [...attachments.kinds] } })

  it('is headed and subjected by its RFQ number, lists parts in part order and escapes values', () => {
    expect(mail.subject).toBe('RFQ-26-00118 · Request for quotation · 2 parts')
    expect(mail.html).toContain('<title>Request for Quotation RFQ-26-00118</title>')
    expect(mail.html).toContain('Plate &lt;004&gt;')
    expect(mail.html).toContain('Quote &lt;both&gt; as a set.')
    expect(mail.text.indexOf('5069-001-004')).toBeLessThan(mail.text.indexOf('5069-003-001'))
    expect(mail.text).toContain('Parts: 2 parts, total qty 4')
    expect(mail.text).toContain('Deliver to: Denso Tech, Mohali')
    expect(mail.html).toContain('src="cid:logo@densotech"')
  })

  it('names the attached files instead of linking them, and keeps hardening off the RFQ', () => {
    expect(mail.text).toContain('Attached: 4 files (drawings and STEP), named by part number.')
    expect(mail.text).toContain('Files: PDF, STEP')
    expect(mail.html).toContain('The attached drawings and CAD files are the property of Denso Tech')
    expect(mail.text).toContain('each made to its attached drawing')
    for (const body of all(mail)) for (const word of ['drive.google', 'STEP and DXF files are sent with the purchase order', '50–55 HRC', 'Rev ']) expect(body).not.toContain(word)
    expect(mail.html).not.toMatch(fileLink)
  })

  it('notes material Denso Tech supplies under its part', () => {
    expect(mail.text).toContain('Material supplied by Denso Tech: EN31 flat, 70 × 50 × 95 mm, 2 pcs. Quote machining and treatment only.')
  })

  it('shows the vendor block, the sender contact and RFQ terms; no GSTIN row in the RFQ details', () => {
    expect(mail.text).toContain('GSTIN 03AABFP7781K1Z2')
    // MFG letterheads carry the MFG phone; the contact person's phone is not printed.
    expect(mail.text).toContain(`${COMPANY.mfgPhones.join(' · ')} · info@densotech.in · GSTIN 03AANFD5415D1ZV`)
    expect(mail.text).toContain('Production Planning & Control, Denso Tech\nppc@densotech.in\n')
    expect(mail.text).not.toContain(COMPANY.stdPhone)
    expect(mail.text).toContain('Production Planning & Control, Denso Tech')
    expect(mail.text).not.toContain('Our GSTIN')
    expect(mail.text).toContain('Please send your quotation as a reply to this email, with RFQ-26-00118 as the reference.')
  })

  it('shows a part picture only when a preview Content-ID is given', () => {
    const pictured = mfgRfqEmail({ number: 'RFQ-1', vendor, sender: ppc, lines: [mfg('5069-003-001', { previewCid: 'part-a@densotech' })], attachments: { ...attachments, kinds: ['PDF'] } })
    expect(pictured.html).toContain('src="cid:part-a@densotech"')
    expect(mail.html).not.toContain('cid:part-')
  })
})

describe('MFG purchase order', () => {
  const lines = [mfg('5069-001-004', { price: '4850', quantity: 2, expectedDate: '2027-01-12' }), mfg('5069-003-002', { price: '1840.5', quantity: 4, expectedDate: '2027-01-20', materialTerms: { source: 'house', specification: 'EN31 flat', quantity: 5.2, unit: 'kg', expectedReturn: 0.8 } })]
  const mail = mfgPoEmail({ number: 'PO-26-00042', date, vendor, sender: ppc, lines, quotationRefs: ['PMW/Q/412, 18 Dec 2026', 'PMW/Q/412, 18 Dec 2026'], attachments: { files: 6, kinds: ['PDF', 'STEP', 'DXF'], emails: 2 } })

  it('carries the acknowledgement line word for word', () => {
    expect(mail.text).toContain('Please acknowledge this order within 3 working days by replying to this email, and confirm the delivery dates. Not replied within given time treated as approved PO.')
    expect(mail.html).toContain(PO_ACKNOWLEDGEMENT)
  })

  it('lists Our GSTIN in the order details, with the vendor quotation once and the delivery address', () => {
    expect(mail.text).toContain(`Our GSTIN: ${COMPANY.gstin}`)
    expect(mail.html).toContain(`>Our GSTIN</td><td class="t-ink" valign="top" style="font-family:'IBM Plex Sans','Segoe UI',Helvetica,Arial,sans-serif;padding:2px 12px 2px 0;font-size:13px;line-height:19px;color:#161a1f;">${COMPANY.gstin}</td>`)
    expect(mail.text).toContain('Your quotation: PMW/Q/412, 18 Dec 2026\n')
    expect(mail.text).toContain(`Deliver to: ${COMPANY.deliverTo}`)
    expect(mfgPoEmail({ number: 'PO-1', vendor, sender: ppc, lines, attachments }).text).not.toContain('Your quotation')
  })

  it('totals in paise with the amount in words, and dates each line when they differ', () => {
    expect(mail.subject).toBe('Purchase order PO-26-00042 · 2 parts')
    expect(mail.text).toContain('Total (excl. GST): ₹17,062.00')
    expect(mail.text).toContain('Amount in words: Rupees Seventeen Thousand Sixty Two Only, plus GST')
    expect(mail.text).toContain('Unit price: ₹1,840.50 · Amount: ₹7,362.00')
    expect(mail.text).toContain('Deliver on or before: See each part')
    expect(mail.text).toContain('Deliver on or before: 12 January 2027')
    const one = mfgPoEmail({ number: 'PO-2', vendor, sender: ppc, lines: lines.map((line) => ({ ...line, expectedDate: '2027-01-12' })), attachments })
    expect(one.text).toContain('Deliver on or before: 12 January 2027\n')
    expect(one.text).not.toContain('See each part')
  })

  it('states supplied material with the leftover to return, and says the files come in several emails', () => {
    expect(mail.text).toContain('Material supplied by Denso Tech: 5.2 kg of EN31 flat. Return about 0.8 kg of leftover with the parts.')
    expect(mail.text).toContain('Free-issue material: Return the leftover material')
    expect(mail.text).toContain('Attached: 6 files (drawings, STEP and DXF), named by part number. They come in 2 emails in this thread.')
    expect(mail.text).toContain('Drawings: Make each part to the attached drawing.')
    for (const body of all(mail)) for (const word of ['drive.google', 'Rev ', 'Assembly']) expect(body).not.toContain(word)
    expect(mail.html).not.toMatch(fileLink)
  })

  it('leaves out vendor lines the record does not have', () => {
    const bare = mfgPoEmail({ number: 'PO-3', vendor: { name: 'Apex', addressLines: [] }, sender: { name: 'Rohit', role: 'PPC' }, lines, attachments })
    expect(bare.text).toContain('Vendor\nApex\n\nOrder details')
    expect(bare.text).not.toContain('ppc@')
  })

  it('goes out with an unpriced MFG part: a dash for its price and amount, and no total or amount in words', () => {
    const mail = mfgPoEmail({ number: 'PO-26-00050', date, vendor, sender: ppc, lines: [mfg('5069-001-001', { price: '900', expectedDate: '2027-01-10' }), mfg('5069-001-002', { expectedDate: '2027-01-10' })], attachments })
    expect(mail.text).toContain('   Qty: 2 · Unit price: ₹900.00 · Amount: ₹1,800.00')
    expect(mail.text).toContain('   Qty: 2 · Unit price: — · Amount: —')
    expect(mail.text).toContain('Total quantity: 4')
    for (const body of [mail.html, mail.text]) for (const word of ['Total (excl. GST)', 'Amount in words', 'Rupees']) expect(body).not.toContain(word)
    expect(mail.text).toContain(PO_ACKNOWLEDGEMENT)
  })
})

describe('STD emails', () => {
  const std = (partNo: string, modelNo: string, description: string, extra: Partial<StdLine> = {}): StdLine => ({ partNo, partName: description || modelNo, modelNo, description, make: 'Mitsubishi', quantity: 2, ...extra })
  const items = [std('5070-901-003', 'FX5-4DA-ADP', 'PLC analog output'), std('5070-901-010', '', 'Hex bolt M6×20', { make: 'Any', quantity: 50 }), std('5070-901-002', 'FX5-4AD-ADP', 'PLC analog input')]

  it('asks for quotations by Model No., without part numbers, with remarks and the include-list', () => {
    const mail = stdRfqEmail({ number: 'RFQ-26-00119', date, vendor, sender: purchase, lines: items, terms: { remarks: 'Need <stock> first.' } })
    expect(mail.subject).toBe('RFQ-26-00119 · Request for quotation · 3 items')
    expect(mail.text).toContain('1. FX5-4AD-ADP · PLC analog input\n   Make: Mitsubishi · Qty: 2')
    expect(mail.text).toContain('3. Hex bolt M6×20\n   Make: Any · Qty: 50')
    expect(mail.html).toContain('Need &lt;stock&gt; first.')
    expect(mail.text).toContain('Please include in your quotation')
    // STD letterheads carry the STD phone; the contact person's phone is not printed.
    expect(mail.text).toContain('+91 75089-58518 · info@densotech.in · GSTIN 03AANFD5415D1ZV')
    expect(mail.text).toContain('Purchase, Denso Tech\npurchase@densotech.in\n')
    for (const phone of COMPANY.mfgPhones) expect(mail.text).not.toContain(phone)
    for (const body of all(mail)) for (const word of ['5070-901', 'Assembly', 'Our GSTIN']) expect(body).not.toContain(word)
  })

  it('orders with GST, grand total in words, Our GSTIN, written terms and the acknowledgement line', () => {
    const mail = stdPoEmail({ number: 'PO-26-00043', date, vendor, sender: purchase, lines: items.map((item) => ({ ...item, price: '100', expectedDate: '2027-01-03' })), terms: { paymentTerms: '30 days', freight: '' }, quotationRefs: ['SEA/Q/388'] })
    expect(mail.subject).toBe('Purchase order PO-26-00043 · 3 items')
    expect(mail.text).toContain('Subtotal: ₹5,400.00')
    expect(mail.text).toContain('GST 18%: ₹972.00')
    expect(mail.text).toContain('Grand total: ₹6,372.00')
    expect(mail.text).toContain('Amount in words: Rupees Six Thousand Three Hundred Seventy Two Only')
    expect(mail.text).toContain(`Our GSTIN: ${COMPANY.gstin}`)
    expect(mail.text).toContain('Your quotation: SEA/Q/388')
    expect(mail.text).toContain('Deliver on or before: 3 January 2027')
    expect(mail.text).toContain('Payment: 30 days')
    expect(mail.text).not.toContain('Freight:')
    expect(mail.text).toContain('Invoicing: Quote PO-26-00043 on your invoice and delivery challan.')
    expect(mail.text).toContain(PO_ACKNOWLEDGEMENT)
    for (const body of all(mail)) expect(body).not.toContain('5070-901')
  })
})

describe('mail helpers', () => {
  it('says amounts in Indian words with paise', () => {
    expect(inWords(2932200)).toBe('Rupees Twenty Nine Thousand Three Hundred Twenty Two Only')
    expect(inWords(7807470)).toBe('Rupees Seventy Eight Thousand Seventy Four and Seventy Paise Only')
    expect(inWords(1234567800)).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only')
  })

  it('describes the attachments, and a follow-up lists its files in the thread', () => {
    expect(attachedText({ files: 1, kinds: ['PDF'], emails: 1 })).toBe('Attached: 1 file (drawing), named by part number.')
    const follow = attachmentsEmail({ kind: 'ORDER', number: 'PO-26-00042', index: 2, total: 3, files: ['5069-001-004 plate.step'], sender: ppc })
    expect(follow.text).toContain('ATTACHMENTS 2 OF 3 · PO-26-00042')
    expect(follow.text).toContain('These files belong to purchase order PO-26-00042, sent earlier in this thread. More files follow in the next email.')
    expect(follow.html).toContain('5069-001-004 plate.step')
  })
})

describe('vendor notices (unchanged)', () => {
  it('cancels a purchase order with parts and quantities only, quoting the note and never a price, link or reason', () => {
    const director = { name: 'Asha Rao', role: 'Director' }
    const lines = [{ partNo: '5069-003-002', partName: 'Guide <pin>', assemblyName: 'Press head', quantity: 4 }, { partNo: '5069-003-001', partName: 'Punch block', assemblyName: 'Press head', quantity: 2 }]
    const mail = vendorNoticeEmail({ kind: 'CANCEL', machineCode: '5069-2', vendorName: 'Apex & Sons', lines, sender: director, poNumber: 'PO-26-00007', note: 'Hold the "steel" <please>', remaining: 3, date: new Date('2026-10-20T05:00:00Z') })
    expect(mail.subject).toBe('Order cancelled · PO-26-00007 · stop all work')
    expect(mail.text).toContain('The remaining 3 items on PO-26-00007 stay on order.')
    expect(mail.html).toContain('Hold the &quot;steel&quot; &lt;please&gt;')
    expect(mail.text.indexOf('5069-003-001')).toBeLessThan(mail.text.indexOf('5069-003-002'))
    for (const body of [mail.html, mail.text]) for (const word of ['₹', 'Unit price', 'drive.google', 'Reason']) expect(body).not.toContain(word)
  })

  it('withdraws a quotation request and cancels an STD order by Model No.', () => {
    const withdrawn = vendorNoticeEmail({ kind: 'WITHDRAW', machineCode: '5069-2', vendorName: 'Apex', lines: [{ partNo: '5069-003-001', partName: 'Punch block', quantity: 2 }], sender: { name: 'Asha Rao', role: 'Director' } })
    expect(withdrawn.subject).toBe('Quotation request withdrawn · Model 5069 #2')
    expect(withdrawn.html).toContain('src="cid:logo@densotech"')
    const cancelled = vendorNoticeEmail({ kind: 'CANCEL', machineCode: '5070', vendorName: 'Apex', std: true, sender: { name: 'Asha Rao', role: 'Director' }, poNumber: 'PO-26-00042', lines: [{ partNo: '5070-901-002', partName: 'PLC', modelNo: 'FX5-4AD-ADP', description: 'PLC ANALOG I/P CARD', quantity: 2 }] })
    expect(cancelled.text).toContain('1. FX5-4AD-ADP · PLC ANALOG I/P CARD\n   Part no.: 5070-901-002\n   Quantity: 2')
  })
})
