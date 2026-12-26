import { COMPANY } from '../company.js'
import {
  amountCell, box, C, dash, dayText, esc, footerText, infoGrid, issuedText, itemsTable, letterhead, letterheadText, money, NUM, opening, page,
  para, phoneOnly, priceCell, qty, respond, serial, signature, signatureText, strong, td, terms, th, titleRow, toPaise, totalRow, wordsRow,
  type DocSender, type DocVendor,
} from './frame.js'
import { PO_ACKNOWLEDGEMENT, vendorText, type EmailContent } from './mfg.js'
import { inWords } from './words.js'

/** One standard (bought-out) item: named by its Model No., never by part number, assembly or machine model. */
export interface StdLine {
  partNo: string
  partName: string
  modelNo?: string
  description?: string
  make?: string
  quantity: number
  /** Unit price in rupees (purchase orders). */
  price?: string
  /** YYYY-MM-DD (purchase orders): the day the vendor dispatches, from its quoted days after our PO. */
  dispatchDate?: string
  /** YYYY-MM-DD (purchase orders quoted before dispatch days): the delivery day. */
  expectedDate?: string
}
/** What a PO asks of the vendor for one item: dispatch by a day, or (older quotes) deliver by one. */
const dueOf = (line: StdLine) => line.dispatchDate ? { day: line.dispatchDate, word: 'Dispatch' } : line.expectedDate ? { day: line.expectedDate, word: 'Deliver' } : undefined

/** Optional written terms Purchase enters for a purchase order. */
export interface PoTextTerms { paymentTerms?: string; freight?: string; delivery?: string; warranty?: string; packingAndForwarding?: string }
/** Purchase's one free remark for a quotation request. The other keys are kept only for older records. */
export interface RfqTextTerms { remarks?: string; price?: string; freight?: string; packingAndForwarding?: string; delivery?: string; payment?: string; validity?: string; insurance?: string }

export interface StdDoc { number: string; date?: Date; vendor: DocVendor; sender: DocSender; lines: StdLine[] }

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const contactOf = (sender: DocSender) => `${sender.name}, ${sender.role}`
const sum = <T>(list: T[], pick: (item: T) => number) => list.reduce((total, item) => total + pick(item), 0)
const filled = (value?: string) => !!value?.trim() && value.trim() !== '—'
const modelOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** Items in Model No. order, items without one last, then by part number: the order of Purchase's sheets. */
const byModelNo = (lines: StdLine[]) => [...lines].sort((a, b) => {
  const [x, y] = [a.modelNo?.trim() ?? '', b.modelNo?.trim() ?? '']
  return Number(!x) - Number(!y) || modelOrder.compare(x, y) || a.partNo.localeCompare(b.partNo)
})
/** How a vendor knows the item: its Model No. (its description when it has none) and the description under it. */
export function stdIdentity(line: Pick<StdLine, 'partNo' | 'partName' | 'modelNo' | 'description'>) {
  const description = line.description?.trim() || (line.partName !== line.modelNo && line.partName !== line.partNo ? line.partName : '')
  const main = line.modelNo?.trim() || description || line.partNo
  return { main, description: description && description !== main ? description : '' }
}
const makeOf = (line: StdLine) => filled(line.make) ? line.make!.trim() : ''

export function stdRfqEmail(doc: StdDoc & { terms?: RfqTextTerms }): EmailContent {
  const lines = byModelNo(doc.lines)
  const date = issuedText(doc.date ?? new Date())
  const total = sum(lines, (line) => line.quantity)
  const remarks = doc.terms?.remarks?.trim()
  // Written terms of older records, shown as they were entered.
  const older = ([['Price', doc.terms?.price], ['Freight', doc.terms?.freight], ['Packing and forwarding', doc.terms?.packingAndForwarding], ['Delivery', doc.terms?.delivery], ['Payment', doc.terms?.payment], ['Validity', doc.terms?.validity], ['Insurance', doc.terms?.insurance]] as const)
    .filter(([, value]) => filled(value)).map(([name, value]) => [name, value!.trim()] as [string, string])
  const include: [string, string][] = [
    ['Price', 'Unit price per item, with the GST rate shown separately.'],
    ['Make', 'The make listed against each item. If you offer another make, name it against the item.'],
    ['Delivery', 'Lead time from the date of our purchase order, and the stock you hold now.'],
    ['Freight and packing', 'Included, or the amount charged.'],
    ['Validity', 'At least 30 days.'],
  ]
  const subject = `${doc.number} · Request for quotation · ${plural(lines.length, 'item')}`
  const ask = `Please send your quotation for the ${plural(lines.length, 'item')} below.`
  const reply = `Please send your quotation as a reply to this email, with ${doc.number} as the reference.`
  const html = page({
    title: `Request for Quotation ${doc.number}`,
    preheader: `${doc.number}: ${plural(lines.length, 'item')}.`,
    rows: [
      letterhead(COMPANY.stdPhone),
      titleRow({ title: 'Request for Quotation', sub: 'Standard and bought-out items', ref: doc.number, date }),
      infoGrid(doc.vendor, 'RFQ details', [['Items', esc(`${plural(lines.length, 'item')}, total qty ${total}`)], ['Deliver to', esc(COMPANY.deliverToShort)], ['Contact', esc(contactOf(doc.sender))]]),
      opening(ask),
      itemsTable([th('S.No', { hide: true }), th('Model No.'), th('Description', { width: '100%' }), th('Make', { hide: true }), th('Qty', { align: 'right' })],
        lines.map((line, index) => {
          const description = line.modelNo?.trim() ? stdIdentity(line).description : stdIdentity(line).main
          return `<tr>${serial(index + 1)}${td(line.modelNo?.trim() ? esc(line.modelNo.trim()) : dash, { cls: 't-ink', style: `font-size:13px;font-weight:600;color:${C.ink};white-space:nowrap;` })}${td(`<div class="t-soft" style="font-size:13px;color:${C.soft};">${description ? esc(description) : dash}</div>${makeOf(line) ? phoneOnly(`Make: ${esc(makeOf(line))}`) : ''}`)}${td(makeOf(line) ? esc(makeOf(line)) : dash, { hide: true, cls: 't-ink', style: `font-size:13px;color:${C.ink};white-space:nowrap;` })}${qty(line.quantity)}</tr>`
        })),
      remarks ? box('Remarks', para(remarks)) : '',
      older.length ? box('RFQ terms', terms(older)) : '',
      box('Please include in your quotation', terms(include)),
      respond(`Please send your quotation as a reply to this email, with ${strong(esc(doc.number))} as the reference.`),
      signature({ po: false, sender: doc.sender }),
    ],
  })
  const text = [
    ...letterheadText(COMPANY.stdPhone),
    `REQUEST FOR QUOTATION ${doc.number}`,
    `Standard and bought-out items · ${date}`,
    '',
    ...vendorText(doc.vendor),
    '',
    'RFQ details',
    `Items: ${plural(lines.length, 'item')}, total qty ${total}`,
    `Deliver to: ${COMPANY.deliverToShort}`,
    `Contact: ${contactOf(doc.sender)}`,
    '',
    'Dear Sir or Madam,',
    ask,
    '',
    ...lines.flatMap((line, index) => {
      const { main, description } = stdIdentity(line)
      return [`${index + 1}. ${[main, description].filter(Boolean).join(' · ')}`, `   ${[makeOf(line) ? `Make: ${makeOf(line)}` : '', `Qty: ${line.quantity}`].filter(Boolean).join(' · ')}`]
    }),
    ...(remarks ? ['', 'Remarks', remarks] : []),
    ...(older.length ? ['', 'RFQ terms', ...older.map(([name, value]) => `${name}: ${value}`)] : []),
    '',
    'Please include in your quotation',
    ...include.map(([name, value]) => `${name}: ${value}`),
    '',
    reply,
    '',
    ...signatureText({ po: false, sender: doc.sender }),
    '',
    ...footerText,
  ].join('\n')
  return { subject, html, text }
}

/** The GST rate on STD purchase orders. */
const GST_PERCENT = 18

export function stdPoEmail(doc: StdDoc & { terms?: PoTextTerms; quotationRefs?: string[] }): EmailContent {
  const lines = byModelNo(doc.lines)
  const date = issuedText(doc.date ?? new Date())
  const amounts = lines.map((line) => { const unit = toPaise(line.price); return unit === undefined ? undefined : unit * line.quantity })
  const priced = amounts.every((amount) => amount !== undefined)
  const subtotal = priced ? sum(amounts, (amount) => amount!) : undefined
  const gst = subtotal === undefined ? undefined : Math.round(subtotal * GST_PERCENT / 100)
  const grand = subtotal === undefined ? undefined : subtotal + gst!
  const dues = lines.map(dueOf)
  const days = [...new Set(dues.map((due) => due?.day ?? '').filter(Boolean))].sort()
  const words = [...new Set(dues.flatMap((due) => due ? [due.word] : []))]
  const perLine = days.length > 1 || words.length > 1
  const dueLabel = words.length === 1 ? `${words[0]} on or before` : 'Dispatch or delivery'
  const refs = [...new Set((doc.quotationRefs ?? []).map((ref) => ref.trim()).filter(Boolean))]
  const details: [string, string][] = [
    ...(refs.length ? [['Your quotation', refs.join(', ')] as [string, string]] : []),
    [dueLabel, perLine ? 'See each item' : days[0] ? dayText(days[0]) : '—'],
    ['Deliver to', COMPANY.deliverTo],
    ['Our GSTIN', COMPANY.gstin],
    ['Contact', contactOf(doc.sender)],
  ]
  const written = doc.terms ?? {}
  const poTerms: [string, string][] = [
    ...([['Payment', written.paymentTerms], ['Freight', written.freight], ['Delivery', written.delivery], ['Warranty', written.warranty], ['Packing and forwarding', written.packingAndForwarding]] as const)
      .filter(([, value]) => filled(value)).map(([name, value]) => [name, value!.trim()] as [string, string]),
    ['Make', 'Supply only the make listed. Any change needs our written approval.'],
    ['Invoicing', `Quote ${doc.number} on your invoice and delivery challan.`],
  ]
  const subject = `Purchase order ${doc.number} · ${plural(lines.length, 'item')}`
  const ask = `Please supply the ${plural(lines.length, 'item')} below at the prices and terms in this order.`
  const itemCell = (line: StdLine) => {
    const { main, description } = stdIdentity(line)
    const unit = toPaise(line.price)
    return td(`<div class="t-ink" style="font-size:13px;font-weight:600;color:${C.ink};">${esc(main)}</div>${description ? `
<div class="t-soft" style="color:${C.soft};">${esc(description)}</div>` : ''}${perLine && dueOf(line) ? `
<div class="t-muted" style="color:${C.muted};${NUM}">${dueOf(line)!.word} on or before ${esc(dayText(dueOf(line)!.day, true))}</div>` : ''}
${makeOf(line) ? phoneOnly(`Make: ${esc(makeOf(line))}`) : ''}${unit !== undefined ? phoneOnly(`${line.quantity} × ${money(unit)}`, true) : ''}`)
  }
  const html = page({
    title: `Purchase Order ${doc.number}`,
    preheader: `${doc.number}: ${plural(lines.length, 'item')}${grand === undefined ? '' : `, ${money(grand)} including GST`}.`,
    rows: [
      letterhead(COMPANY.stdPhone),
      titleRow({ title: 'Purchase Order', sub: 'Standard and bought-out items', ref: doc.number, date }),
      infoGrid(doc.vendor, 'Order details', details.map(([name, value]) => [name, esc(value)])),
      opening(ask),
      itemsTable([th('S.No', { hide: true }), th('Model No. and description', { width: '100%', wrap: true }), th('Make', { hide: true, width: 110 }), th('Qty', { align: 'right' }), th('Unit price', { align: 'right', hide: true }), th('Amount', { align: 'right' })],
        lines.map((line, index) => `<tr>${serial(index + 1)}${itemCell(line)}${td(makeOf(line) ? esc(makeOf(line)) : dash, { hide: true, cls: 't-ink', style: `font-size:13px;color:${C.ink};` })}${qty(line.quantity)}${priceCell(toPaise(line.price))}${amountCell(amounts[index])}</tr>`),
        subtotal === undefined ? [] : [totalRow('Subtotal', money(subtotal), [6, 3]), totalRow(`GST ${GST_PERCENT}%`, money(gst!), [6, 3]), totalRow('Grand total', money(grand!), [6, 3], { bold: true }), wordsRow(inWords(grand!), [6, 3])]),
      box('Terms and conditions', terms(poTerms)),
      respond(esc(PO_ACKNOWLEDGEMENT)),
      signature({ po: true, sender: doc.sender }),
    ],
  })
  const text = [
    ...letterheadText(COMPANY.stdPhone),
    `PURCHASE ORDER ${doc.number}`,
    `Standard and bought-out items · ${date}`,
    '',
    ...vendorText(doc.vendor),
    '',
    'Order details',
    ...details.map(([name, value]) => `${name}: ${value}`),
    '',
    'Dear Sir or Madam,',
    ask,
    '',
    ...lines.flatMap((line, index) => {
      const { main, description } = stdIdentity(line)
      const unit = toPaise(line.price)
      return [
        `${index + 1}. ${[main, description].filter(Boolean).join(' · ')}`,
        `   ${[makeOf(line) ? `Make: ${makeOf(line)}` : '', `Qty: ${line.quantity}`, `Unit price: ${unit === undefined ? '—' : money(unit)}`, `Amount: ${amounts[index] === undefined ? '—' : money(amounts[index]!)}`].filter(Boolean).join(' · ')}`,
        ...(perLine && dueOf(line) ? [`   ${dueOf(line)!.word} on or before: ${dayText(dueOf(line)!.day)}`] : []),
      ]
    }),
    ...(subtotal === undefined ? [] : ['', `Subtotal: ${money(subtotal)}`, `GST ${GST_PERCENT}%: ${money(gst!)}`, `Grand total: ${money(grand!)}`, `Amount in words: ${inWords(grand!)}`]),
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
