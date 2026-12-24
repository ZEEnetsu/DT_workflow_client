import type { MaterialTerms } from '../../../../shared/domain/vendor-terms.js'
import { COMPANY } from '../company.js'
import {
  amountCell, block, box, C, dash, dayText, esc, F, footerText, infoGrid, issuedText, itemsTable, letterhead, letterheadText, money, NUM,
  opening, page, para, phoneOnly, priceCell, qty, respond, serial, signature, signatureText, spanCells, strong, td, terms, th, titleRow, toPaise,
  totalRow, wordsRow, type DocSender, type DocVendor,
} from './frame.js'
import { inWords } from './words.js'

/** The letterhead phone of MFG (PPC) emails. */
const MFG_PHONE = COMPANY.mfgPhones.join(' · ')

export type FileKind = 'PDF' | 'STEP' | 'DXF'

/** One machined part as its RFQ or purchase order lists it. */
export interface MfgLine {
  partNo: string
  partName: string
  material: string
  hardening?: string
  surfaceTreatment?: string
  quantity: number
  /** The part's files attached to the email thread, in this order. */
  files: FileKind[]
  /** Content-ID of the part's preview picture; without it the row shows an empty tile. */
  previewCid?: string
  /** Unit price in rupees, as recorded (purchase orders). */
  price?: string
  /** YYYY-MM-DD (purchase orders). */
  expectedDate?: string
  materialTerms?: MaterialTerms
}

/** What the thread carries: the number of files, their kinds, and how many emails they need. */
export interface AttachmentSummary { files: number; kinds: FileKind[]; emails: number }

export interface MfgDoc {
  /** RFQ-26-00118 or PO-26-00042. */
  number: string
  date?: Date
  vendor: DocVendor
  sender: DocSender
  lines: MfgLine[]
  instruction?: string
  attachments: AttachmentSummary
}

export interface EmailContent { subject: string; html: string; text: string }

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const contactOf = (sender: DocSender) => `${sender.name}, ${sender.role}`
const byPartNo = (lines: MfgLine[]) => [...lines].sort((a, b) => a.partNo.localeCompare(b.partNo))
const filled = (value?: string) => !!value?.trim() && value.trim() !== '—'
const fileLabels = (line: MfgLine) => line.files.join(' · ')
const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((total, item) => total + pick(item), 0)

/** "drawings, STEP and DXF": what kinds of file the thread carries. */
function kindsText({ files, kinds }: AttachmentSummary) {
  const words = kinds.map((kind) => kind === 'PDF' ? (files === 1 ? 'drawing' : 'drawings') : kind)
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? ''
}
/** The line under the items table that tells the vendor where the files are. */
export function attachedText(summary: AttachmentSummary) {
  if (!summary.files) return ''
  return `Attached: ${plural(summary.files, 'file')} (${kindsText(summary)}), named by part number.${summary.emails > 1 ? ` They come in ${summary.emails} emails in this thread.` : ''}`
}
const attachedRow = (summary: AttachmentSummary) => summary.files ? block(`<div class="t-muted" style="${F}font-size:12px;line-height:1.5;color:${C.muted};">${esc(attachedText(summary))}</div>`, 8) : ''

/** Material Denso Tech supplies, as the RFQ asks for it and as the purchase order states it. */
function suppliedText(material: MaterialTerms | undefined, po: boolean) {
  if (material?.source !== 'house') return ''
  const amount = `${material.quantity} ${material.unit}`
  if (!po) return `${material.specification}${material.sizeNote ? `, ${material.sizeNote}` : ''}, ${amount}. Quote machining and treatment only.`
  const back = material.expectedReturn ? ` Return about ${material.expectedReturn} ${material.unit} of leftover with the parts.` : ''
  return `${amount} of ${material.specification}${material.sizeNote ? ` (${material.sizeNote})` : ''}.${back}`
}

const preview = (line: MfgLine, { hide, valign = 'top' }: { hide: boolean; valign?: string }) => td(line.previewCid
  ? `<img class="b-line" src="cid:${esc(line.previewCid)}" width="48" height="36" alt="" style="display:block;width:48px;height:36px;object-fit:contain;border:1px solid ${C.line};border-radius:4px;background:#ffffff;">`
  : `<table role="presentation" cellpadding="0" cellspacing="0" width="48"><tr><td class="b-line" height="36" bgcolor="${C.page}" style="height:36px;border:1px solid ${C.line};border-radius:4px;background:${C.page};font-size:0;line-height:0;">&nbsp;</td></tr></table>`, { hide, valign, style: 'padding-right:4px;width:50px;' })

/** Material Denso Tech supplies: a note row under its part, no line between them. */
function suppliedRow(line: MfgLine, { po, cols: [cols, phoneCols] }: { po: boolean; cols: [number, number] }) {
  const text = suppliedText(line.materialTerms, po)
  if (!text) return ''
  const note = `${strong('Material supplied by Denso Tech:')} ${esc(text)}`
  // The first two cells stay empty: S.No and Preview on the PO, Part no. and Preview on the RFQ.
  // The first is hidden on phones; the RFQ keeps its Preview column there, the PO hides it.
  const noteCell = (span: number, cls: string, hidden: string) => `<td colspan="${span}" class="c t-soft ${cls}" valign="top" style="${hidden}padding:0 8px 9px;${F}font-size:12px;line-height:1.5;color:${C.soft};">${note}</td>`
  return `<tr>${serial(0, false)}${td('', { hide: po, line: false })}${spanCells(cols - 2, po ? phoneCols : phoneCols - 1, noteCell)}</tr>`
}

const instructionBox = (instruction?: string) => instruction?.trim() ? box('Special instructions', para(instruction.trim())) : ''

/** RFQ row, one fact per column: Part no. | Preview | Part name | Material | Drawing | Qty. Phones show the hidden ones around the name. */
function rfqRow(line: MfgLine) {
  const mid = { valign: 'middle' }
  return `<tr>${[
    td(esc(line.partNo), { ...mid, hide: true, style: `font-size:13px;${NUM}` }),
    preview(line, { hide: false, ...mid }),
    td(`${phoneOnly(esc(line.partNo), true)}<div class="t-ink" style="font-size:13px;font-weight:600;color:${C.ink};">${esc(line.partName)}</div>${filled(line.material) ? phoneOnly(`Material: ${esc(line.material)}`) : ''}${line.files.length ? phoneOnly(`Files: ${esc(fileLabels(line))}`) : ''}`, mid),
    td(filled(line.material) ? esc(line.material) : dash, { ...mid, hide: true, cls: 't-ink', style: `font-size:13px;color:${C.ink};white-space:nowrap;` }),
    td(line.files.length ? esc(fileLabels(line)) : dash, { ...mid, hide: true, style: 'font-size:12px;white-space:nowrap;' }),
    qty(line.quantity, 'middle'),
  ].join('')}</tr>`
}

export function mfgRfqEmail(doc: MfgDoc): EmailContent {
  const lines = byPartNo(doc.lines)
  const date = issuedText(doc.date ?? new Date())
  const total = sum(lines, (line) => line.quantity)
  const subject = `${doc.number} · Request for quotation · ${plural(lines.length, 'part')}`
  const rfqTerms: [string, string][] = [
    ['Price', 'Per piece, made to the attached drawing.'],
    ['Material', 'Supplied by you, except where a part says Denso Tech supplies it. For those parts, quote machining and treatment only.'],
    ['Taxes', 'Show GST separately.'],
    ['Lead time', 'Delivery time in days from the date of our purchase order.'],
    ['Validity', '30 days.'],
    ['Drawings', 'The attached drawings and CAD files are the property of Denso Tech and are shared only for this quotation.'],
  ]
  const ask = `Please send your quotation for the ${plural(lines.length, 'part')} below, each made to its attached drawing.`
  const reply = `Please send your quotation as a reply to this email, with ${doc.number} as the reference. For questions about a drawing, write to ${doc.sender.name} at the address below.`
  const html = page({
    title: `Request for Quotation ${doc.number}`,
    preheader: `${doc.number}: ${plural(lines.length, 'machined part')} to drawing.`,
    rows: [
      letterhead(MFG_PHONE),
      titleRow({ title: 'Request for Quotation', sub: 'Machined parts to drawing', ref: doc.number, date }),
      infoGrid(doc.vendor, 'RFQ details', [['Parts', esc(`${plural(lines.length, 'part')}, total qty ${total}`)], ['Deliver to', esc(COMPANY.deliverToShort)], ['Contact', esc(contactOf(doc.sender))]]),
      opening(ask),
      itemsTable([th('Part no.', { hide: true }), th('Preview'), th('Part<span class="sm-hide"> name</span>', { width: '100%' }), th('Material', { hide: true }), th('Drawing', { hide: true }), th('Qty', { align: 'right' })],
        lines.map((line) => `${rfqRow(line)}${suppliedRow(line, { po: false, cols: [6, 3] })}`)),
      attachedRow(doc.attachments),
      instructionBox(doc.instruction),
      box('Quotation terms', terms(rfqTerms)),
      respond(`Please send your quotation as a reply to this email, with ${strong(esc(doc.number))} as the reference. For questions about a drawing, write to ${esc(doc.sender.name)} at the address below.`),
      signature({ po: false, sender: doc.sender }),
    ],
  })
  const text = [
    ...letterheadText(MFG_PHONE),
    `REQUEST FOR QUOTATION ${doc.number}`,
    `Machined parts to drawing · ${date}`,
    '',
    ...vendorText(doc.vendor),
    '',
    'RFQ details',
    `Parts: ${plural(lines.length, 'part')}, total qty ${total}`,
    `Deliver to: ${COMPANY.deliverToShort}`,
    `Contact: ${contactOf(doc.sender)}`,
    '',
    'Dear Sir or Madam,',
    ask,
    '',
    ...lines.flatMap((line, index) => [
      `${index + 1}. ${line.partNo} · ${line.partName}`,
      `   ${[filled(line.material) ? `Material: ${line.material}` : '', `Qty: ${line.quantity}`, line.files.length ? `Files: ${line.files.join(', ')}` : ''].filter(Boolean).join(' · ')}`,
      ...(suppliedText(line.materialTerms, false) ? [`   Material supplied by Denso Tech: ${suppliedText(line.materialTerms, false)}`] : []),
    ]),
    ...(attachedText(doc.attachments) ? ['', attachedText(doc.attachments)] : []),
    ...(doc.instruction?.trim() ? ['', 'Special instructions', doc.instruction.trim()] : []),
    '',
    'Quotation terms',
    ...rfqTerms.map(([name, value]) => `${name}: ${value}`),
    '',
    reply,
    '',
    ...signatureText({ po: false, sender: doc.sender }),
    '',
    ...footerText,
  ].join('\n')
  return { subject, html, text }
}

/** PO part cell: part no., name, phone-only specs, date and price, then the attached file kinds. */
function partCell(line: MfgLine, perLine: boolean) {
  const unit = toPaise(line.price)
  return td(`<div class="t-muted" style="color:${C.muted};${NUM}">${esc(line.partNo)}</div>
<div class="t-ink" style="font-size:13px;font-weight:600;color:${C.ink};">${esc(line.partName)}</div>
${specText(line) ? phoneOnly(esc(specText(line))) : ''}${perLine && line.expectedDate ? phoneOnly(`Deliver on or before ${esc(dayText(line.expectedDate, true))}`, true) : ''}${unit !== undefined ? phoneOnly(`${line.quantity} × ${money(unit)}`, true) : ''}
${line.files.length ? `<div class="t-muted" style="padding-top:2px;color:${C.muted};white-space:nowrap;">${esc(fileLabels(line))}</div>` : ''}`)
}
const specText = (line: MfgLine) => [line.material, line.hardening, line.surfaceTreatment].filter(filled).join(', ')

/** The PO's acknowledgement line, word for word as Denso Tech set it. */
export const PO_ACKNOWLEDGEMENT = 'Please acknowledge this order within 3 working days by replying to this email, and confirm the delivery dates. Not replied within given time treated as approved PO.'

export function mfgPoEmail(doc: MfgDoc & { quotationRefs?: string[] }): EmailContent {
  const lines = byPartNo(doc.lines)
  const date = issuedText(doc.date ?? new Date())
  const amounts = lines.map((line) => { const unit = toPaise(line.price); return unit === undefined ? undefined : unit * line.quantity })
  const priced = amounts.every((amount) => amount !== undefined)
  const total = priced ? sum(amounts, (amount) => amount!) : undefined
  const days = [...new Set(lines.map((line) => line.expectedDate ?? '').filter(Boolean))].sort()
  const perLine = days.length > 1
  const cols = perLine ? 8 : 7
  const refs = [...new Set((doc.quotationRefs ?? []).map((ref) => ref.trim()).filter(Boolean))]
  const deliverBy = perLine ? 'See each part' : days[0] ? dayText(days[0]) : '—'
  const houseMaterial = lines.some((line) => line.materialTerms?.source === 'house')
  const totalQuantity = sum(lines, (line) => line.quantity)
  const subject = `Purchase order ${doc.number} · ${plural(lines.length, 'part')}`
  const details: [string, string][] = [
    ...(refs.length ? [['Your quotation', refs.join(', ')] as [string, string]] : []),
    ['Deliver on or before', deliverBy],
    ['Deliver to', COMPANY.deliverTo],
    ['Our GSTIN', COMPANY.gstin],
    ['Contact', contactOf(doc.sender)],
  ]
  const poTerms: [string, string][] = [
    ['Delivery', perLine ? 'By the date shown against each part, to the address above. Part deliveries are accepted.' : 'By the date in the order details, to the address above. Part deliveries are accepted.'],
    ['Drawings', 'Make each part to the attached drawing. The attached files are the property of Denso Tech and are for this order only.'],
    ...(houseMaterial ? [['Free-issue material', 'Return the leftover material with the parts, listed on your delivery challan.'] as [string, string]] : []),
    ['Inspection', 'Parts are inspected on receipt. Rejected parts are returned for rework or replacement at your cost.'],
    ['Taxes', 'GST extra as applicable, shown separately on your invoice.'],
    ['Payment', '30 days from receipt of accepted parts and a correct invoice.'],
    ['Invoicing', `Quote ${doc.number} and the part number on your invoice and delivery challan.`],
  ]
  const ask = `Please supply the ${plural(lines.length, 'part')} below, made to the attached drawings, at the prices and on the dates in this order.`
  const html = page({
    title: `Purchase Order ${doc.number}`,
    preheader: `${doc.number}: ${plural(lines.length, 'machined part')}${total === undefined ? '' : `, ${money(total)} excluding GST`}.`,
    rows: [
      letterhead(MFG_PHONE),
      titleRow({ title: 'Purchase Order', sub: 'Machined parts to drawing', ref: doc.number, date }),
      infoGrid(doc.vendor, 'Order details', details.map(([name, value]) => [name, esc(value)])),
      opening(ask),
      itemsTable([th('S.No', { hide: true }), th('Preview', { hide: true }), th('Part', { width: '24%' }), th('Specification', { hide: true }), ...(perLine ? [th('Deliver on or before', { hide: true, wrap: true })] : []), th('Qty', { align: 'right' }), th('Unit price', { align: 'right', hide: true, wrap: true }), th('Amount', { align: 'right' })],
        lines.map((line, index) => `<tr>${serial(index + 1)}${preview(line, { hide: true })}${partCell(line, perLine)}${td(`${filled(line.material) ? `<div class="t-ink" style="font-size:13px;color:${C.ink};">${esc(line.material)}</div>` : ''}${[line.hardening, line.surfaceTreatment].filter(filled).map((value) => esc(value!)).join(', ')}`, { hide: true })}${perLine ? td(line.expectedDate ? esc(dayText(line.expectedDate, true)) : dash, { hide: true, cls: 't-ink', style: `font-size:13px;color:${C.ink};${NUM}` }) : ''}${qty(line.quantity)}${priceCell(toPaise(line.price))}${amountCell(amounts[index])}</tr>${suppliedRow(line, { po: true, cols: [cols, 3] })}`),
        [totalRow('Total quantity', String(totalQuantity), [cols, 3]), ...(total === undefined ? [] : [totalRow('Total (excl. GST)', money(total), [cols, 3], { bold: true }), wordsRow(`${inWords(total)}, plus GST`, [cols, 3])])]),
      attachedRow(doc.attachments),
      instructionBox(doc.instruction),
      box('Terms and conditions', terms(poTerms)),
      respond(esc(PO_ACKNOWLEDGEMENT)),
      signature({ po: true, sender: doc.sender }),
    ],
  })
  const text = [
    ...letterheadText(MFG_PHONE),
    `PURCHASE ORDER ${doc.number}`,
    `Machined parts to drawing · ${date}`,
    '',
    ...vendorText(doc.vendor),
    '',
    'Order details',
    ...details.map(([name, value]) => `${name}: ${value}`),
    '',
    'Dear Sir or Madam,',
    ask,
    '',
    ...lines.flatMap((line, index) => [
      `${index + 1}. ${line.partNo} · ${line.partName}`,
      ...(specText(line) ? [`   Specification: ${specText(line)}`] : []),
      ...(perLine && line.expectedDate ? [`   Deliver on or before: ${dayText(line.expectedDate)}`] : []),
      `   Qty: ${line.quantity} · Unit price: ${toPaise(line.price) === undefined ? '—' : money(toPaise(line.price)!)} · Amount: ${amounts[index] === undefined ? '—' : money(amounts[index]!)}`,
      ...(line.files.length ? [`   Files: ${line.files.join(', ')}`] : []),
      ...(suppliedText(line.materialTerms, true) ? [`   Material supplied by Denso Tech: ${suppliedText(line.materialTerms, true)}`] : []),
    ]),
    '',
    `Total quantity: ${totalQuantity}`,
    ...(total === undefined ? [] : [`Total (excl. GST): ${money(total)}`, `Amount in words: ${inWords(total)}, plus GST`]),
    ...(attachedText(doc.attachments) ? ['', attachedText(doc.attachments)] : []),
    ...(doc.instruction?.trim() ? ['', 'Special instructions', doc.instruction.trim()] : []),
    '',
    'Terms and conditions',
    ...poTerms.map(([name, value]) => `${name}: ${value}`),
    '',
    PO_ACKNOWLEDGEMENT,
    '',
    ...signatureText({ po: true, sender: doc.sender }),
    '',
    ...footerText,
  ].join('\n')
  return { subject, html, text }
}

export function vendorText(vendor: DocVendor) {
  return ['Vendor', vendor.name, ...vendor.addressLines.filter((line) => line.trim()), ...(vendor.gstin ? [`GSTIN ${vendor.gstin}`] : []), ...(vendor.phone ? [vendor.phone] : [])]
}

/**
 * A follow-up in the RFQ's or purchase order's thread that carries the files the first email had no room for.
 * `index` counts from 2: the first email is the document itself.
 */
export function attachmentsEmail({ kind, number, index, total, files, sender, date }: { kind: 'RFQ' | 'ORDER'; number: string; index: number; total: number; files: string[]; sender: DocSender; date?: Date }): Omit<EmailContent, 'subject'> {
  const label = kind === 'RFQ' ? 'request for quotation' : 'purchase order'
  const heading = `Attachments ${index} of ${total}`
  const note = `These files belong to ${label} ${number}, sent earlier in this thread.${index < total ? ' More files follow in the next email.' : ''}`
  const list = `<div style="padding:8px 12px 10px;${F}font-size:13px;line-height:1.7;">${files.map((name) => `<div class="t-ink" style="color:${C.ink};overflow-wrap:anywhere;">${esc(name)}</div>`).join('')}</div>`
  const html = page({
    title: `${heading} · ${number}`,
    preheader: `${heading} for ${number}: ${plural(files.length, 'file')}.`,
    rows: [
      letterhead(MFG_PHONE),
      titleRow({ title: heading, sub: `For ${label} ${number}`, ref: number, date: issuedText(date ?? new Date()) }),
      box(`Attached files (${files.length})`, list),
      respond(esc(note)),
      signature({ po: false, sender }),
    ],
  })
  const text = [...letterheadText(MFG_PHONE), `${heading.toUpperCase()} · ${number}`, '', note, '', 'Attached files', ...files.map((name) => `- ${name}`), '', ...signatureText({ po: false, sender }), '', ...footerText].join('\n')
  return { html, text }
}

