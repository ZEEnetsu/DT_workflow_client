import { vendorOrderLabel } from '../../../shared/domain/orders.js'
import { COMPANY } from './company.js'
import type { MaterialTerms } from '../../../shared/domain/vendor-terms.js'

export interface PartDetails {
  machineCode: string
  partNo: string
  partName: string
  assemblyName: string
  quantity: number
  material: string
  modelNo?: string
  make?: string
  /** STD parts: the catalogue description, shown under the Model No. */
  description?: string
  hardening?: string
  surfaceTreatment?: string
}

export interface FileLink {
  label: string
  name: string
  url: string
}

export interface Sender {
  name: string
  role: string
}

export interface OrderTerms {
  poNumber: string
  /** Agreed price per piece, as quoted by the vendor; a direct order may have none (quantities only). */
  price?: string
  expectedDate: string
  quantity: number
}

/** Optional written terms used by STD Purchase orders. */
export interface PoTextTerms { paymentTerms?: string; freight?: string; delivery?: string; warranty?: string; packingAndForwarding?: string }
/** Optional wording for STD quotation requests: one free remark. The other keys are kept only for older records. */
export interface RfqTextTerms { remarks?: string; price?: string; freight?: string; packingAndForwarding?: string; delivery?: string; payment?: string; validity?: string; insurance?: string }

export interface EmailContent {
  subject: string
  html: string
  text: string
}

export interface CombinedLine {
  part: PartDetails
  links: FileLink[]
  /** Unit price per piece (purchase orders only). */
  price?: string
  expectedDate?: string
  /** Content-ID of the part's preview picture; without it the row shows an empty tile. */
  previewCid?: string
  materialTerms?: MaterialTerms
}

/** Content-ID of the logo; the sender attaches the picture under this ID. */
export const LOGO_CID = 'logo@densotech'

type Kind = 'RFQ' | 'ORDER'
// Each document type has its own colour so a vendor can tell an RFQ from an order at a glance.
const THEME: Record<Kind, { accent: string; label: string }> = {
  RFQ: { accent: '#0a21c0', label: 'Request for quotation' },
  ORDER: { accent: '#0f6b4f', label: 'Purchase order' },
}
const INK = '#111827'
const BODY = '#374151'
const MUTED = '#6b7280'
const LINE = '#e5e7eb'
const PAGE = '#f3f4f6'
const FOOT = '#f9fafb'
const FONT = "'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif"

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

const shown = (value?: string) => value && value.trim() && value.trim() !== '—' ? value.trim() : '—'
const filled = (value?: string) => shown(value) !== '—'
// Whole rupees print without decimals; anything with paise always shows two places (₹1,840.50).
const money = (amount: number) => `₹${amount.toLocaleString('en-IN', Number.isInteger(amount) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const rupees = (value: string) => Number.isFinite(Number(value)) && value.trim() !== '' ? money(Number(value)) : value
/** Unit price × quantity, rounded to the paisa; undefined when the price is not a number. */
const lineAmount = (line: CombinedLine) => {
  const unit = Number(line.price)
  return line.price?.trim() && Number.isFinite(unit) ? Math.round(unit * line.part.quantity * 100) / 100 : undefined
}
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
const longDate = (value: string) => {
  if (value.includes('T')) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(date)
  }
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const modelOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** STD parts in Model No. order, parts without one last, then by part number: the order of Purchase's sheets. */
const byModelNo = <T>(rows: readonly T[], partOf: (row: T) => { partNo: string; modelNo?: string }) => [...rows].sort((a, b) => {
  const [first, second] = [partOf(a), partOf(b)]
  const [x, y] = [first.modelNo?.trim() ?? '', second.modelNo?.trim() ?? '']
  return Number(!x) - Number(!y) || modelOrder.compare(x, y) || first.partNo.localeCompare(second.partNo)
})
/** How a vendor knows an STD part: its Model No. in bold (its description, then part number, when it has none) and the description under it. */
const stdIdentity = (part: { partNo: string; partName: string; modelNo?: string; description?: string }) => {
  const description = part.description?.trim() || (part.partName !== part.modelNo && part.partName !== part.partNo ? part.partName : '')
  const main = part.modelNo?.trim() || description || part.partNo
  return { main, description: description && description !== main ? description : '' }
}
const specsOf = (part: PartDetails) => part.modelNo || part.make ? [`Model No. ${shown(part.modelNo)}`, `Make ${shown(part.make)}`] : [part.material, ...(filled(part.hardening) ? [shown(part.hardening)] : []), ...(filled(part.surfaceTreatment) ? [shown(part.surfaceTreatment)] : [])]

interface EmailInput {
  kind: Kind
  machineCode: string
  vendorName: string
  lines: CombinedLine[]
  sender: Sender
  poNumber?: string
  date?: Date
  instruction?: string
  /** Present for STD POs, including when no optional written term was entered. */
  stdPoTerms?: PoTextTerms
  /** Present for STD RFQs, including when no optional written term was entered. */
  stdRfqTerms?: RfqTextTerms
  /** STD parts: no assembly and no machine model; each part is named by its Model No. */
  std?: boolean
}

/** The vendor document: an RFQ or a purchase order, for one part or a whole parts list. */
function renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date = new Date(), instruction, stdPoTerms, stdRfqTerms, std = false }: EmailInput): { html: string; text: string } {
  const order = kind === 'ORDER'
  const stdPo = order && stdPoTerms !== undefined
  const single = lines.length === 1
  const items = single ? 'item' : 'items'
  const { accent, label } = THEME[kind]
  const esc = escapeHtml
  // One unpriced line makes the whole purchase order quantities only: no price, amount or total anywhere.
  const priced = order && lines.every((line) => !!line.price?.trim())
  const unsorted = lines.map((line) => priced ? line : { ...line, price: undefined })
  const sorted = std ? byModelNo(unsorted, (line) => line.part) : unsorted.sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
  const hasDrawingLinks = sorted.some((line) => line.links.length > 0)
  const forwardingNotice = `Prepared for ${vendorName}. You may forward this ${order ? 'purchase order' : 'quotation request'}${hasDrawingLinks ? ' and its drawing links' : ''} to colleagues working on it.`
  const totalQuantity = sorted.reduce((sum, line) => sum + line.part.quantity, 0)
  const amounts = sorted.map(lineAmount)
  const orderTotal = amounts.every((amount) => amount !== undefined) ? amounts.reduce<number>((sum, amount) => sum + amount!, 0) : undefined
  const subtotalPaise = priced && stdPo ? amounts.reduce<number>((sum, amount) => sum + Math.round(amount! * 100), 0) : undefined
  const gstPaise = subtotalPaise === undefined ? undefined : Math.round(subtotalPaise * 18 / 100)
  const grandTotal = gstPaise === undefined ? undefined : (subtotalPaise! + gstPaise) / 100
  // An RFQ's remarks are quoted as written, below any terms.
  const remarks = !order ? stdRfqTerms?.remarks?.trim() : undefined
  const termEntries = stdPoTerms ? ([['Payment terms', stdPoTerms.paymentTerms], ['Freight', stdPoTerms.freight], ['Delivery', stdPoTerms.delivery], ['Warranty', stdPoTerms.warranty], ['Packing and forwarding', stdPoTerms.packingAndForwarding]] as const).filter(([, value]) => !!value?.trim()) : stdRfqTerms ? ([['Price', stdRfqTerms.price], ['Freight', stdRfqTerms.freight], ['Packing and Forwarding', stdRfqTerms.packingAndForwarding], ['Delivery', stdRfqTerms.delivery], ['Payment', stdRfqTerms.payment], ['Validity', stdRfqTerms.validity], ['Insurance', stdRfqTerms.insurance]] as const).filter(([, value]) => !!value?.trim()) : []
  // One delivery day for the whole order heads it; lines due on different days each carry their own.
  const days = [...new Set(sorted.map((line) => line.expectedDate ?? '').filter(Boolean))].sort()
  const perLine = days.length > 1
  const deliverBy = days.length === 1 ? longDate(days[0]) : perLine ? 'See each line' : '—'
  const model = vendorOrderLabel(machineCode)
  const issued = dateFormat.format(date)
  // STD documents never name the machine model: an RFQ is headed by its date instead.
  const documentNo = order ? poNumber ?? '' : std ? issued : `Model ${model}`
  const modelDetail: [string, string][] = std ? [] : [['Model', model]]
  const details: [string, string][] = order
    ? [['PO date', issued], ...modelDetail, ['Deliver by', deliverBy], priced && !stdPo ? ['Order total', money(orderTotal!)] : ['Total quantity', String(totalQuantity)]]
    : [...(std ? [] : [['Date', issued] as [string, string]]), ...modelDetail, ['Items', String(sorted.length)], ['Total quantity', String(totalQuantity)]]
  const opening = order
    ? `Please supply the ${items} below in accordance with ${hasDrawingLinks ? 'the linked drawings and ' : ''}the terms of this order.`
    : `We invite your quotation for the ${items} listed below.`
  const instructions = order
    ? [`Please acknowledge this order by reply, confirming the delivery date.`, `Quote ${poNumber} on your invoice and delivery challan.${priced ? ' Unit prices are per piece, as agreed.' : ''}`]
    : [`Please quote the unit price (per piece), delivery lead time and quote validity${single ? '' : ' for each item'}.`]
  const role = sender.role === 'PPC' ? 'Production Planning & Control' : sender.role
  const preheader = order ? `Purchase order ${poNumber} · ${plural(sorted.length, 'item')}${orderTotal === undefined || stdPo ? '' : ` · ${money(orderTotal)}`}` : `Request for quotation · ${plural(sorted.length, 'item')}${std ? '' : ` · Model ${model}`}`

  const caps = (text: string, color = MUTED) => `<span style="font-family:${FONT};font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${color};">${esc(text.toUpperCase())}</span>`
  const cell = 'font-family:' + FONT + ';font-size:13px;line-height:1.5;color:' + BODY + ';'
  const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;'
  const link = (file: FileLink) => `<a href="${esc(file.url)}" style="color:${accent};font-weight:600;text-decoration:none;">${esc(file.label)}</a>`
  const materialText = (material: MaterialTerms) => material.source === 'vendor'
    ? 'Vendor supplies raw material'
    : `Denso Tech supplies ${material.quantity} ${material.unit} of ${material.specification}${material.sizeNote ? ` · Size: ${material.sizeNote}` : ''} · Leftover to return: ${material.expectedReturn} ${material.unit}`
  const thumbnail = (line: CombinedLine) => line.previewCid
    ? `<img src="cid:${esc(line.previewCid)}" width="56" height="42" alt="" style="display:block;width:56px;height:42px;object-fit:contain;border:1px solid ${LINE};border-radius:3px;background:#ffffff;">`
    : `<table role="presentation" cellpadding="0" cellspacing="0" width="56"><tr><td height="42" bgcolor="${PAGE}" style="height:42px;border-radius:3px;font-size:0;line-height:0;">&nbsp;</td></tr></table>`
  const columns = priced ? 5 : 3
  const headCell = (text: string, align = 'left', extra = '') => `<th align="${align}" class="${extra}" style="padding:0 0 10px;border-bottom:1px solid ${INK};text-align:${align};font-weight:400;">${caps(text)}</th>`
  const stdItem = (part: PartDetails) => {
    const { main, description } = stdIdentity(part)
    const under = [description, filled(part.make) ? `Make ${shown(part.make)}` : ''].filter(Boolean)
    return `<div style="font-size:14px;font-weight:600;color:${INK};">${esc(main)}</div>${under.length ? `
<div style="color:${MUTED};">${under.map(esc).join(' &middot; ')}</div>` : ''}`
  }
  const itemRow = (line: CombinedLine, index: number) => {
    const amount = amounts[sorted.indexOf(line)]
    return `<tr>
<td class="dt-sm-hide" valign="top" style="${cell}${num}padding:14px 10px 14px 0;border-bottom:1px solid ${LINE};color:${MUTED};">${index + 1}</td>
<td valign="top" style="${cell}padding:14px 12px 14px 0;border-bottom:1px solid ${LINE};"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
<td class="dt-sm-hide" width="68" valign="top" style="padding-right:12px;">${thumbnail(line)}</td>
<td valign="top" style="${cell}"><div style="font-size:11px;letter-spacing:.03em;color:${MUTED};">${esc(line.part.partNo)}</div>
${std ? stdItem(line.part) : `<div style="font-size:14px;font-weight:600;color:${INK};">${esc(line.part.partName)}</div>
<div style="color:${MUTED};">${specsOf(line.part).map(esc).join(' &middot; ')}</div>`}
${line.materialTerms ? `<div style="padding-top:4px;color:${INK};">Material: ${esc(materialText(line.materialTerms))}</div>` : ''}
${order && perLine && line.expectedDate ? `<div style="color:${MUTED};">Deliver by ${esc(longDate(line.expectedDate))}</div>` : ''}
${order && line.price ? `<div class="dt-sm-show" style="display:none;color:${MUTED};${num}">${esc(rupees(line.price))} per piece</div>` : ''}
<div style="padding-top:4px;font-size:12px;">${line.links.map(link).join(`<span style="color:${LINE};"> &nbsp;|&nbsp; </span>`)}</div></td>
</tr></table></td>
<td valign="top" align="right" style="${cell}${num}padding:14px 0 14px 8px;border-bottom:1px solid ${LINE};color:${INK};font-weight:600;">${line.part.quantity}</td>
${priced ? `<td class="dt-sm-hide" valign="top" align="right" style="${cell}${num}padding:14px 0 14px 12px;border-bottom:1px solid ${LINE};">${line.price ? esc(rupees(line.price)) : '—'}</td>
<td valign="top" align="right" style="${cell}${num}padding:14px 0 14px 12px;border-bottom:1px solid ${LINE};color:${INK};font-weight:600;">${amount === undefined ? '—' : money(amount)}</td>` : ''}
</tr>`
  }
  let assembly = ''
  const rows = sorted.map((line, index) => {
    const key = `${line.part.partNo.split('-')[1] ?? ''} · ${line.part.assemblyName}`
    const group = !std && sorted.length > 1 && key !== assembly ? `<tr><td colspan="${columns}" style="padding:18px 0 0;">${caps(`Assembly ${key}`, accent)}</td></tr>` : ''
    assembly = key
    return group + itemRow(line, index)
  }).join('')
  const totalRow = (name: string, value: string) => `<tr><td style="font-family:${FONT};padding:10px 24px 0 0;border-top:2px solid ${accent};font-size:14px;font-weight:700;color:${INK};">${name}</td><td align="right" style="font-family:${FONT};${num}padding:10px 0 0;border-top:2px solid ${accent};font-size:16px;font-weight:700;color:${INK};">${value}</td></tr>`
  const pad = 'padding-left:36px;padding-right:36px;'
  const totals = order ? `<tr><td style="padding:18px 0 0;"><table role="presentation" cellpadding="0" cellspacing="0" align="right" style="min-width:250px;">
${priced ? `${single ? '' : `<tr><td style="${cell}padding:0 24px 6px 0;">Total quantity</td><td align="right" style="${cell}${num}padding:0 0 6px;color:${INK};">${totalQuantity}</td></tr>`}
${stdPo ? `<tr><td style="${cell}padding:0 24px 6px 0;">Subtotal</td><td align="right" style="${cell}${num}padding:0 0 6px;color:${INK};">${money(subtotalPaise! / 100)}</td></tr><tr><td style="${cell}padding:0 24px 6px 0;">GST (18%)</td><td align="right" style="${cell}${num}padding:0 0 6px;color:${INK};">${money(gstPaise! / 100)}</td></tr>${totalRow('Grand total', money(grandTotal!))}` : totalRow('Order total', orderTotal === undefined ? '—' : money(orderTotal))}` : `${totalRow('Total quantity', String(totalQuantity))}${stdPo ? `<tr><td style="${cell}padding:8px 24px 0 0;">GST rate</td><td align="right" style="${cell}${num}padding:8px 0 0;color:${INK};">18%</td></tr>` : ''}`}
</table></td></tr>` : ''
  const termsLabel = order ? 'PO terms' : 'RFQ terms'
  const termsHtml = termEntries.length ? `<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:13px;line-height:1.6;color:${INK};"><strong>${termsLabel}</strong><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin-top:8px;">${termEntries.map(([label, value]) => `<tr><td valign="top" style="${cell}padding:5px 16px 5px 0;white-space:nowrap;color:${MUTED};">${esc(label)}</td><td style="${cell}padding:5px 0;white-space:pre-wrap;overflow-wrap:anywhere;">${esc(value!.trim())}</td></tr>`).join('')}</table></td></tr>` : ''
  const remarksHtml = remarks ? `<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:13px;line-height:1.6;color:${INK};"><strong>Remarks</strong><div style="${cell}padding-top:6px;white-space:pre-wrap;overflow-wrap:anywhere;">${esc(remarks)}</div></td></tr>` : ''
  const detailCells = details.map(([name, value], index) => `<td class="dt-stack" valign="top" width="25%" style="padding:14px ${index === details.length - 1 ? 0 : 12}px 14px ${index ? 14 : 0}px;${index ? `border-left:1px solid ${LINE};` : ''}">${caps(name)}<div style="font-family:${FONT};padding-top:4px;font-size:14px;font-weight:600;color:${INK};${num}">${esc(value)}</div></td>`).join('')
  const phoneLinks = COMPANY.phones.map((phone) => `<a href="tel:${phone.replace(/[^\d+]/g, '')}" style="color:${MUTED};text-decoration:none;">${esc(phone)}</a>`).join(' &nbsp;&middot;&nbsp; ')
  const website = COMPANY.website.replace(/^https?:\/\//, '')

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(label)} ${esc(documentNo)}</title>
<style>@media only screen and (max-width:560px){.dt-pad{padding-left:18px!important;padding-right:18px!important}.dt-stack{display:block!important;width:100%!important;border-left:0!important;padding-left:0!important;text-align:left!important}.dt-sm-hide{display:none!important}.dt-sm-show{display:block!important}}</style></head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAGE}"><tr><td align="center" style="padding:32px 10px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${LINE};border-radius:4px;">
<tr><td height="6" bgcolor="${accent}" style="height:6px;font-size:0;line-height:0;border-radius:4px 4px 0 0;">&nbsp;</td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:30px;padding-bottom:26px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="dt-stack" valign="middle"><img src="cid:${LOGO_CID}" width="168" height="39" alt="${esc(COMPANY.name)}" style="display:block;width:168px;height:39px;border:0;"></td>
<td class="dt-stack" valign="middle" align="right" style="text-align:right;">${caps(label, accent)}<div style="font-family:${FONT};padding-top:6px;font-size:19px;font-weight:600;letter-spacing:-.01em;color:${INK};">${esc(documentNo)}</div></td>
</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};border-bottom:1px solid ${LINE};"><tr>${detailCells}</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="dt-stack" valign="top" width="50%" style="padding-right:16px;">${caps('Vendor')}<div style="font-family:${FONT};padding-top:4px;font-size:14px;font-weight:600;color:${INK};">${esc(vendorName)}</div></td>
<td class="dt-stack" valign="top" width="50%" style="padding-left:16px;">${caps('Issued by')}<div style="font-family:${FONT};padding-top:4px;font-size:14px;font-weight:600;color:${INK};">${esc(COMPANY.name)}</div><div style="font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED};">${esc(sender.name)} &middot; ${esc(role)}</div></td>
</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};"><p style="margin:0;color:${INK};">Dear ${esc(vendorName)},</p><p style="margin:6px 0 0;">${esc(opening)}</p></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr>${headCell('#', 'left', 'dt-sm-hide')}${headCell('Item')}${headCell('Qty', 'right')}${priced ? `${headCell('Unit price', 'right', 'dt-sm-hide')}${headCell('Amount', 'right')}` : ''}</tr>
${rows}
</table></td></tr>
${totals ? `<tr><td class="dt-pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${totals}</table></td></tr>` : ''}
${termsHtml}
${remarksHtml}
${instruction ? `<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:13px;line-height:1.6;color:${INK};"><strong>Instruction from PPC</strong><div style="padding-top:5px;white-space:pre-wrap;">${esc(instruction)}</div></td></tr>` : ''}
<tr><td class="dt-pad" style="${pad}padding-top:28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-left:2px solid ${accent};padding:2px 0 2px 14px;font-family:${FONT};font-size:13px;line-height:1.6;color:${BODY};">${instructions.map(esc).join('<br>')}</td></tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:26px;padding-bottom:32px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};">Regards,<br><span style="font-weight:600;color:${INK};">${esc(sender.name)}</span><br><span style="color:${MUTED};">${esc(role)} &middot; ${esc(COMPANY.name)}</span></td></tr>
<tr><td class="dt-pad" bgcolor="${FOOT}" style="${pad}padding-top:22px;padding-bottom:22px;background:${FOOT};border-top:1px solid ${LINE};border-radius:0 0 4px 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">
<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:${INK};">${esc(COMPANY.name.toUpperCase())}</div>
<div>${esc(COMPANY.address)}</div>
<div>${phoneLinks} &nbsp;&middot;&nbsp; <a href="mailto:${COMPANY.email}" style="color:${MUTED};text-decoration:none;">${COMPANY.email}</a> &nbsp;&middot;&nbsp; <a href="${COMPANY.website}" style="color:${accent};text-decoration:none;font-weight:600;">${website}</a></div>
<div style="margin-top:10px;font-size:11px;color:#9ca3af;">${esc(forwardingNotice)}</div>
</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `${label.toUpperCase()} ${documentNo}`,
    details.map(([name, value]) => `${name}: ${value}`).join(' · '),
    '',
    `Vendor: ${vendorName}`,
    `Issued by: ${COMPANY.name} · ${sender.name}, ${role}`,
    '',
    `Dear ${vendorName},`,
    opening,
    '',
    ...sorted.flatMap((line, index) => {
      const amount = amounts[index]
      const named = std ? stdIdentity(line.part) : undefined
      return [
        ...(named
          ? [`${index + 1}. ${[named.main, named.description].filter(Boolean).join(' · ')}`, `   Part no.: ${line.part.partNo}${filled(line.part.make) ? ` · Make: ${shown(line.part.make)}` : ''}`]
          : [
            `${index + 1}. ${line.part.partNo} · ${line.part.partName}`,
            `   Assembly: ${line.part.assemblyName} · Model: ${vendorOrderLabel(line.part.machineCode)}`,
            line.part.modelNo || line.part.make ? `   Model No.: ${shown(line.part.modelNo)} · Make: ${shown(line.part.make)}` : `   Material: ${line.part.material} · Hardening: ${shown(line.part.hardening)} · Surface treatment: ${shown(line.part.surfaceTreatment)}`,
          ]),
        `   Quantity: ${line.part.quantity}`,
        ...(line.materialTerms ? [`   Material terms: ${materialText(line.materialTerms)}`] : []),
        ...(order ? [...(priced ? [`   Unit price: ${line.price ? rupees(line.price) : '—'} · Amount: ${amount === undefined ? '—' : money(amount)}`] : []), ...(line.expectedDate ? [`   Required delivery: ${longDate(line.expectedDate)}`] : [])] : []),
        ...line.links.map((file) => `   - ${file.label}: ${file.url}`),
        '',
      ]
    }),
    ...(order ? [`Total quantity: ${totalQuantity}`, ...(priced ? stdPo ? [`Subtotal: ${money(subtotalPaise! / 100)}`, `GST (18%): ${money(gstPaise! / 100)}`, `Grand total: ${money(grandTotal!)}`] : [`Order total: ${orderTotal === undefined ? '—' : money(orderTotal)}`] : stdPo ? ['GST rate: 18%'] : []), ''] : []),
    ...(termEntries.length ? [termsLabel, ...termEntries.map(([label, value]) => `${label}: ${value!.trim()}`), ''] : []),
    ...(remarks ? ['Remarks', remarks, ''] : []),
    ...(instruction ? [`Instruction from PPC: ${instruction}`, ''] : []),
    ...instructions,
    '',
    'Regards,',
    sender.name,
    `${role} · ${COMPANY.name}`,
    '',
    '--',
    COMPANY.name,
    COMPANY.address,
    `Phone: ${COMPANY.phones.join(' · ')}`,
    `Email: ${COMPANY.email}`,
    `Web: ${COMPANY.website}`,
    forwardingNotice,
  ].join('\n')
  return { html, text }
}

export function rfqEmail({ part, vendorName, links, sender, previewCid, date }: { part: PartDetails; vendorName: string; links: FileLink[]; sender: Sender; previewCid?: string; date?: Date }): EmailContent {
  const body = renderEmail({ kind: 'RFQ', machineCode: part.machineCode, vendorName, lines: [{ part, links, previewCid }], sender, date })
  return { subject: `Request for quotation · ${part.partNo} · ${part.partName}`, ...body }
}

export function orderEmail({ part, vendorName, links, sender, order, previewCid, date }: { part: PartDetails; vendorName: string; links: FileLink[]; sender: Sender; order: OrderTerms; previewCid?: string; date?: Date }): EmailContent {
  const line = { part: { ...part, quantity: order.quantity }, links, price: order.price, expectedDate: order.expectedDate, previewCid }
  const body = renderEmail({ kind: 'ORDER', machineCode: part.machineCode, vendorName, lines: [line], sender, poNumber: order.poNumber, date })
  return { subject: `Purchase order ${order.poNumber} · ${part.partNo} · ${part.partName}`, ...body }
}

/**
 * One vendor's complete parts list, grouped by assembly; a single part is named in the subject, as in a row's own send.
 * `std`: STD parts, listed by Model No. with no assembly and no machine model anywhere, subject included.
 */
export function combinedEmail(kind: Kind, machineCode: string, vendorName: string, lines: CombinedLine[], sender: Sender, poNumber?: string, date?: Date, instruction?: string, stdPoTerms?: PoTextTerms, stdRfqTerms?: RfqTextTerms, { std = false }: { std?: boolean } = {}): EmailContent {
  const title = kind === 'RFQ' ? 'Request for quotation' : `Purchase order ${poNumber}`
  const body = renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date, instruction, stdPoTerms, stdRfqTerms, std })
  const only = lines.length === 1 ? lines[0].part : undefined
  if (std) {
    if (!only) return { subject: `${title} · ${plural(lines.length, 'part')}`, ...body }
    // One part: its Model No. and description, or its part number and description when it has no Model No.
    const { main, description } = stdIdentity(only)
    const name = only.modelNo?.trim() ? [main, description] : [only.partNo, main === only.partNo ? '' : main]
    return { subject: [title, ...name.filter(Boolean)].join(' · '), ...body }
  }
  return { subject: only ? `${title} · ${only.partNo} · ${only.partName}` : `${title} · Model ${vendorOrderLabel(machineCode)} · ${plural(lines.length, 'part')}`, ...body }
}

/** One part named in a cancellation or withdrawal notice. */
export interface NoticeLine { partNo: string; partName: string; assemblyName?: string; quantity: number; links?: FileLink[]; /** STD parts: named by these instead. */ modelNo?: string; description?: string }
export type NoticeKind = 'CANCEL' | 'WITHDRAW' | 'REVISION'
const NOTICE_THEME: Record<NoticeKind, { accent: string; label: string }> = {
  CANCEL: { accent: '#b42318', label: 'Order cancellation' },
  WITHDRAW: { accent: '#b45309', label: 'Quotation request withdrawn' },
  REVISION: { accent: '#6d28d9', label: 'Revised drawing' },
}

/**
 * The Director's notice to a vendor: a purchase order cancelled ('CANCEL', stop all work), a quotation request
 * withdrawn ('WITHDRAW', do not quote) or a revised drawing ('REVISION') for an order or a quotation request that
 * stays open; only that one links files, and it says that it is not a new order. Notices never show prices or
 * the internal reason. The Director's optional note is quoted as written. `remaining` counts the purchase order's
 * items that stay on order after a partial cancellation.
 */
export function vendorNoticeEmail({ kind, machineCode, vendorName, lines, sender, poNumber = '', note, remaining = 0, date = new Date(), rev, cadWithdrawn = false, replyTo, std = false }: { kind: NoticeKind; machineCode: string; vendorName: string; lines: NoticeLine[]; sender: Sender; poNumber?: string; note?: string; remaining?: number; date?: Date; rev?: number; /** STEP or DXF files sent earlier have no revised version. */ cadWithdrawn?: boolean; /** Subject of the email this one answers. */ replyTo?: string; /** STD parts: no assembly and no machine model; each part is named by its Model No. */ std?: boolean }): EmailContent {
  const esc = escapeHtml
  const cancel = kind === 'CANCEL'
  const revision = kind === 'REVISION'
  const purchase = cancel || (revision && !!poNumber)
  const { accent, label } = NOTICE_THEME[kind]
  const sorted = std ? byModelNo(lines, (line) => line) : [...lines].sort((a, b) => a.partNo.localeCompare(b.partNo))
  const single = sorted.length === 1
  const items = single ? 'item' : 'items'
  const totalQuantity = sorted.reduce((sum, line) => sum + line.quantity, 0)
  const model = vendorOrderLabel(machineCode)
  const issued = dateFormat.format(date)
  const documentNo = purchase ? poNumber : std ? issued : `Model ${model}`
  const modelDetail: [string, string][] = std ? [] : [['Model', model]]
  const details: [string, string][] = revision
    ? [['Date', issued], ...(purchase ? [['Purchase order', poNumber] as [string, string]] : []), ...modelDetail, ['Drawing', `Rev ${rev}`]]
    : cancel
    ? [['Date', issued], ['Purchase order', poNumber], ...modelDetail, ['Cancelled', plural(sorted.length, 'item')]]
    : [['Date', issued], ...modelDetail, ['Items', String(sorted.length)], ['Total quantity', String(totalQuantity)]]
  const opening = revision
    ? purchase
      ? `The drawing of the ${items} below on purchase order ${poNumber} has been revised. Please work to Rev ${rev} from now on and discard the earlier drawing.`
      : `The drawing of the ${items} below in our request for quotation has been revised. Please quote to Rev ${rev} and discard the earlier drawing.`
    : cancel
    ? `We are cancelling the ${items} below from purchase order ${poNumber}. Please stop all work on these items immediately.${remaining > 0 ? ` The remaining ${plural(remaining, 'item')} on ${poNumber} stay on order.` : ''}`
    : `We are withdrawing our request for quotation for the ${items} below. Please do not quote for ${single ? 'it' : 'them'}.`
  const instructions = revision
    ? [
        ...(purchase ? [`This is not a new order. Purchase order ${poNumber} stays as it is: same quantity, price and delivery date.`] : []),
        ...(cadWithdrawn ? ['The STEP and DXF files we sent earlier belong to the old drawing. Please do not use them.'] : []),
        purchase ? 'Reply to confirm the new drawing and tell us about any work already done to the old one.' : 'If you have already quoted, reply to confirm or update your quotation.',
      ]
    : cancel
    ? ['Please stop all work on these items immediately and do not dispatch them.', `Reply to confirm the cancellation on ${poNumber} and tell us about any work already done.`]
    : ['Please do not quote for these items. Any drawings we shared for them are withdrawn as well.']
  const role = sender.role === 'PPC' ? 'Production Planning & Control' : sender.role
  const subject = revision ? replyTo ? `Re: ${replyTo}` : `Revised drawing · ${documentNo}${single ? ` · ${sorted[0].partNo}` : ''}` : cancel ? `Order cancelled · ${poNumber} · stop all work` : `Quotation request withdrawn${std ? '' : ` · Model ${model}`}`
  const quoted = note?.trim()

  const caps = (text: string, color = MUTED) => `<span style="font-family:${FONT};font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${color};">${esc(text.toUpperCase())}</span>`
  const cell = `font-family:${FONT};font-size:13px;line-height:1.5;color:${BODY};`
  const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;'
  const pad = 'padding-left:36px;padding-right:36px;'
  const headCell = (text: string, align = 'left') => `<th align="${align}" style="padding:0 0 10px;border-bottom:1px solid ${INK};text-align:${align};font-weight:400;">${caps(text)}</th>`
  const noticeName = (line: NoticeLine) => {
    const { main, description } = stdIdentity(line)
    return `<div style="font-size:14px;font-weight:600;color:${INK};">${esc(main)}</div>${description ? `<div style="color:${MUTED};">${esc(description)}</div>` : ''}`
  }
  const rows = sorted.map((line, index) => `<tr>
<td valign="top" style="${cell}${num}padding:12px 10px 12px 0;border-bottom:1px solid ${LINE};color:${MUTED};">${index + 1}</td>
<td valign="top" style="${cell}padding:12px 12px 12px 0;border-bottom:1px solid ${LINE};"><div style="font-size:11px;letter-spacing:.03em;color:${MUTED};">${esc(line.partNo)}</div>${std ? noticeName(line) : `<div style="font-size:14px;font-weight:600;color:${INK};">${esc(line.partName)}</div>${line.assemblyName ? `<div style="color:${MUTED};">${esc(line.assemblyName)}</div>` : ''}`}${line.links?.length ? `<div style="padding-top:4px;font-size:12px;">${line.links.map((file) => `<a href="${esc(file.url)}" style="color:${accent};font-weight:600;text-decoration:none;">${esc(file.label)}</a>`).join(`<span style="color:${LINE};"> &nbsp;|&nbsp; </span>`)}</div>` : ''}</td>
<td valign="top" align="right" style="${cell}${num}padding:12px 0 12px 8px;border-bottom:1px solid ${LINE};color:${INK};font-weight:600;">${line.quantity}</td>
</tr>`).join('')
  const detailCells = details.map(([name, value], index) => `<td class="dt-stack" valign="top" width="25%" style="padding:14px ${index === details.length - 1 ? 0 : 12}px 14px ${index ? 14 : 0}px;${index ? `border-left:1px solid ${LINE};` : ''}">${caps(name)}<div style="font-family:${FONT};padding-top:4px;font-size:14px;font-weight:600;color:${INK};${num}">${esc(value)}</div></td>`).join('')
  const phoneLinks = COMPANY.phones.map((phone) => `<a href="tel:${phone.replace(/[^\d+]/g, '')}" style="color:${MUTED};text-decoration:none;">${esc(phone)}</a>`).join(' &nbsp;&middot;&nbsp; ')
  const website = COMPANY.website.replace(/^https?:\/\//, '')

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(label)} ${esc(documentNo)}</title>
<style>@media only screen and (max-width:560px){.dt-pad{padding-left:18px!important;padding-right:18px!important}.dt-stack{display:block!important;width:100%!important;border-left:0!important;padding-left:0!important;text-align:left!important}}</style></head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAGE}"><tr><td align="center" style="padding:32px 10px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${LINE};border-radius:4px;">
<tr><td height="6" bgcolor="${accent}" style="height:6px;font-size:0;line-height:0;border-radius:4px 4px 0 0;">&nbsp;</td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:30px;padding-bottom:26px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="dt-stack" valign="middle"><img src="cid:${LOGO_CID}" width="168" height="39" alt="${esc(COMPANY.name)}" style="display:block;width:168px;height:39px;border:0;"></td>
<td class="dt-stack" valign="middle" align="right" style="text-align:right;">${caps(label, accent)}<div style="font-family:${FONT};padding-top:6px;font-size:19px;font-weight:600;letter-spacing:-.01em;color:${INK};">${esc(documentNo)}</div></td>
</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${LINE};border-bottom:1px solid ${LINE};"><tr>${detailCells}</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};"><p style="margin:0;color:${INK};">Dear ${esc(vendorName)},</p><p style="margin:6px 0 0;">${esc(opening)}</p></td></tr>
${quoted ? `<tr><td class="dt-pad" style="${pad}padding-top:18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${FOOT}" style="background:${FOOT};border-left:3px solid ${accent};padding:12px 16px;font-family:${FONT};">${caps(`Note from ${sender.name}`)}<div style="padding-top:6px;font-size:14px;line-height:1.6;font-style:italic;color:${INK};white-space:pre-line;">&ldquo;${esc(quoted)}&rdquo;</div></td></tr></table></td></tr>` : ''}
<tr><td class="dt-pad" style="${pad}padding-top:22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr>${headCell('#')}${headCell('Item')}${headCell('Qty', 'right')}</tr>
${rows}
</table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-left:2px solid ${accent};padding:2px 0 2px 14px;font-family:${FONT};font-size:13px;line-height:1.6;color:${BODY};">${instructions.map(esc).join('<br>')}</td></tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:26px;padding-bottom:32px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};">Regards,<br><span style="font-weight:600;color:${INK};">${esc(sender.name)}</span><br><span style="color:${MUTED};">${esc(role)} &middot; ${esc(COMPANY.name)}</span></td></tr>
<tr><td class="dt-pad" bgcolor="${FOOT}" style="${pad}padding-top:22px;padding-bottom:22px;background:${FOOT};border-top:1px solid ${LINE};border-radius:0 0 4px 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">
<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:${INK};">${esc(COMPANY.name.toUpperCase())}</div>
<div>${esc(COMPANY.address)}</div>
<div>${phoneLinks} &nbsp;&middot;&nbsp; <a href="mailto:${COMPANY.email}" style="color:${MUTED};text-decoration:none;">${COMPANY.email}</a> &nbsp;&middot;&nbsp; <a href="${COMPANY.website}" style="color:${accent};text-decoration:none;font-weight:600;">${website}</a></div>
<div style="margin-top:10px;font-size:11px;color:#9ca3af;">This notice is intended for ${esc(vendorName)} only.</div>
</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `${label.toUpperCase()} ${documentNo}`,
    details.map(([name, value]) => `${name}: ${value}`).join(' · '),
    '',
    `Vendor: ${vendorName}`,
    `Issued by: ${COMPANY.name} · ${sender.name}, ${role}`,
    '',
    `Dear ${vendorName},`,
    opening,
    '',
    ...(quoted ? [`Note from ${sender.name}: "${quoted}"`, ''] : []),
    ...sorted.flatMap((line, index) => [
      ...(std
        ? [`${index + 1}. ${[stdIdentity(line).main, stdIdentity(line).description].filter(Boolean).join(' · ')}`, `   Part no.: ${line.partNo}`]
        : [`${index + 1}. ${line.partNo} · ${line.partName}`, ...(line.assemblyName ? [`   Assembly: ${line.assemblyName} · Model: ${model}`] : [])]),
      `   Quantity: ${line.quantity}`,
      ...(line.links ?? []).map((file) => `   - ${file.label}: ${file.url}`),
      '',
    ]),
    ...instructions,
    '',
    'Regards,',
    sender.name,
    `${role} · ${COMPANY.name}`,
    '',
    '--',
    COMPANY.name,
    COMPANY.address,
    `Phone: ${COMPANY.phones.join(' · ')}`,
    `Email: ${COMPANY.email}`,
    `Web: ${COMPANY.website}`,
    `This notice is intended for ${vendorName} only.`,
  ].join('\n')
  return { subject, html, text }
}
