import { vendorOrderLabel } from '../../../shared/domain/orders.js'
import { COMPANY } from './company.js'

export interface PartDetails {
  machineCode: string
  partNo: string
  partName: string
  assemblyName: string
  quantity: number
  material: string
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
  /** Agreed price per piece, as quoted by the vendor. */
  price: string
  expectedDate: string
  quantity: number
}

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
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const specsOf = (part: PartDetails) => [part.material, ...(filled(part.hardening) ? [shown(part.hardening)] : []), ...(filled(part.surfaceTreatment) ? [shown(part.surfaceTreatment)] : [])]

interface EmailInput {
  kind: Kind
  machineCode: string
  vendorName: string
  lines: CombinedLine[]
  sender: Sender
  poNumber?: string
  date?: Date
}

/** The vendor document: an RFQ or a purchase order, for one part or a whole parts list. */
function renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date = new Date() }: EmailInput): { html: string; text: string } {
  const order = kind === 'ORDER'
  const single = lines.length === 1
  const items = single ? 'item' : 'items'
  const { accent, label } = THEME[kind]
  const esc = escapeHtml
  const sorted = [...lines].sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
  const totalQuantity = sorted.reduce((sum, line) => sum + line.part.quantity, 0)
  const amounts = sorted.map(lineAmount)
  const orderTotal = amounts.every((amount) => amount !== undefined) ? amounts.reduce<number>((sum, amount) => sum + amount!, 0) : undefined
  const deliverBy = sorted.map((line) => line.expectedDate ?? '').filter(Boolean).sort().at(-1)
  const model = vendorOrderLabel(machineCode)
  const documentNo = order ? poNumber ?? '' : `Model ${model}`
  const issued = dateFormat.format(date)
  const details: [string, string][] = order
    ? [['PO date', issued], ['Model', model], ['Deliver by', deliverBy ? longDate(deliverBy) : '—'], ['Order total', orderTotal === undefined ? '—' : money(orderTotal)]]
    : [['Date', issued], ['Model', model], ['Items', String(sorted.length)], ['Total quantity', String(totalQuantity)]]
  const opening = order
    ? `Please supply the ${items} below in accordance with the linked drawings and the terms of this order.`
    : `We invite your quotation for the ${items} listed below.`
  const instructions = order
    ? [`Please acknowledge this order by reply, confirming the delivery date.`, `Quote ${poNumber} on your invoice and delivery challan. Unit prices are per piece, as agreed.`]
    : [`Please quote the unit price (per piece), delivery lead time and quote validity${single ? '' : ' for each item'}.`]
  const role = sender.role === 'PPC' ? 'Production Planning & Control' : sender.role
  const preheader = order ? `Purchase order ${poNumber} · ${plural(sorted.length, 'item')}${orderTotal === undefined ? '' : ` · ${money(orderTotal)}`}` : `Request for quotation · ${plural(sorted.length, 'item')} · Model ${model}`

  const caps = (text: string, color = MUTED) => `<span style="font-family:${FONT};font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${color};">${esc(text.toUpperCase())}</span>`
  const cell = 'font-family:' + FONT + ';font-size:13px;line-height:1.5;color:' + BODY + ';'
  const num = 'font-variant-numeric:tabular-nums;white-space:nowrap;'
  const link = (file: FileLink) => `<a href="${esc(file.url)}" style="color:${accent};font-weight:600;text-decoration:none;">${file.label.startsWith('3D') ? '3D model (STEP)' : 'Drawing (PDF)'}</a>`
  const thumbnail = (line: CombinedLine) => line.previewCid
    ? `<img src="cid:${esc(line.previewCid)}" width="56" height="42" alt="" style="display:block;width:56px;height:42px;object-fit:contain;border:1px solid ${LINE};border-radius:3px;background:#ffffff;">`
    : `<table role="presentation" cellpadding="0" cellspacing="0" width="56"><tr><td height="42" bgcolor="${PAGE}" style="height:42px;border-radius:3px;font-size:0;line-height:0;">&nbsp;</td></tr></table>`
  const columns = order ? 5 : 3
  const headCell = (text: string, align = 'left', extra = '') => `<th align="${align}" class="${extra}" style="padding:0 0 10px;border-bottom:1px solid ${INK};text-align:${align};font-weight:400;">${caps(text)}</th>`
  const itemRow = (line: CombinedLine, index: number) => {
    const amount = amounts[sorted.indexOf(line)]
    return `<tr>
<td class="dt-sm-hide" valign="top" style="${cell}${num}padding:14px 10px 14px 0;border-bottom:1px solid ${LINE};color:${MUTED};">${index + 1}</td>
<td valign="top" style="${cell}padding:14px 12px 14px 0;border-bottom:1px solid ${LINE};"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
<td class="dt-sm-hide" width="68" valign="top" style="padding-right:12px;">${thumbnail(line)}</td>
<td valign="top" style="${cell}"><div style="font-size:11px;letter-spacing:.03em;color:${MUTED};">${esc(line.part.partNo)}</div>
<div style="font-size:14px;font-weight:600;color:${INK};">${esc(line.part.partName)}</div>
<div style="color:${MUTED};">${specsOf(line.part).map(esc).join(' &middot; ')}</div>
${order && !single && line.expectedDate ? `<div style="color:${MUTED};">Delivery by ${esc(longDate(line.expectedDate))}</div>` : ''}
${order && line.price ? `<div class="dt-sm-show" style="display:none;color:${MUTED};${num}">${esc(rupees(line.price))} per piece</div>` : ''}
<div style="padding-top:4px;font-size:12px;">${line.links.map(link).join(`<span style="color:${LINE};"> &nbsp;|&nbsp; </span>`)}</div></td>
</tr></table></td>
<td valign="top" align="right" style="${cell}${num}padding:14px 0 14px 8px;border-bottom:1px solid ${LINE};color:${INK};font-weight:600;">${line.part.quantity}</td>
${order ? `<td class="dt-sm-hide" valign="top" align="right" style="${cell}${num}padding:14px 0 14px 12px;border-bottom:1px solid ${LINE};">${line.price ? esc(rupees(line.price)) : '—'}</td>
<td valign="top" align="right" style="${cell}${num}padding:14px 0 14px 12px;border-bottom:1px solid ${LINE};color:${INK};font-weight:600;">${amount === undefined ? '—' : money(amount)}</td>` : ''}
</tr>`
  }
  let assembly = ''
  const rows = sorted.map((line, index) => {
    const key = `${line.part.partNo.split('-')[1] ?? ''} · ${line.part.assemblyName}`
    const group = sorted.length > 1 && key !== assembly ? `<tr><td colspan="${columns}" style="padding:18px 0 0;">${caps(`Assembly ${key}`, accent)}</td></tr>` : ''
    assembly = key
    return group + itemRow(line, index)
  }).join('')
  const totals = order ? `<tr><td style="padding:18px 0 0;"><table role="presentation" cellpadding="0" cellspacing="0" align="right" style="min-width:250px;">
${single ? '' : `<tr><td style="${cell}padding:0 24px 6px 0;">Total quantity</td><td align="right" style="${cell}${num}padding:0 0 6px;color:${INK};">${totalQuantity}</td></tr>`}
<tr><td style="font-family:${FONT};padding:10px 24px 0 0;border-top:2px solid ${accent};font-size:14px;font-weight:700;color:${INK};">Order total</td><td align="right" style="font-family:${FONT};${num}padding:10px 0 0;border-top:2px solid ${accent};font-size:16px;font-weight:700;color:${INK};">${orderTotal === undefined ? '—' : money(orderTotal)}</td></tr>
</table></td></tr>` : ''
  const detailCells = details.map(([name, value], index) => `<td class="dt-stack" valign="top" width="25%" style="padding:14px ${index === details.length - 1 ? 0 : 12}px 14px ${index ? 14 : 0}px;${index ? `border-left:1px solid ${LINE};` : ''}">${caps(name)}<div style="font-family:${FONT};padding-top:4px;font-size:14px;font-weight:600;color:${INK};${num}">${esc(value)}</div></td>`).join('')
  const phoneLinks = COMPANY.phones.map((phone) => `<a href="tel:${phone.replace(/[^\d+]/g, '')}" style="color:${MUTED};text-decoration:none;">${esc(phone)}</a>`).join(' &nbsp;&middot;&nbsp; ')
  const website = COMPANY.website.replace(/^https?:\/\//, '')
  const pad = 'padding-left:36px;padding-right:36px;'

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
<tr>${headCell('#', 'left', 'dt-sm-hide')}${headCell('Item')}${headCell('Qty', 'right')}${order ? `${headCell('Unit price', 'right', 'dt-sm-hide')}${headCell('Amount', 'right')}` : ''}</tr>
${rows}
</table></td></tr>
${totals ? `<tr><td class="dt-pad" style="${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${totals}</table></td></tr>` : ''}
<tr><td class="dt-pad" style="${pad}padding-top:28px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-left:2px solid ${accent};padding:2px 0 2px 14px;font-family:${FONT};font-size:13px;line-height:1.6;color:${BODY};">${instructions.map(esc).join('<br>')}</td></tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:26px;padding-bottom:32px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};">Regards,<br><span style="font-weight:600;color:${INK};">${esc(sender.name)}</span><br><span style="color:${MUTED};">${esc(role)} &middot; ${esc(COMPANY.name)}</span></td></tr>
<tr><td class="dt-pad" bgcolor="${FOOT}" style="${pad}padding-top:22px;padding-bottom:22px;background:${FOOT};border-top:1px solid ${LINE};border-radius:0 0 4px 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">
<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:${INK};">${esc(COMPANY.name.toUpperCase())}</div>
<div>${esc(COMPANY.address)}</div>
<div>${phoneLinks} &nbsp;&middot;&nbsp; <a href="mailto:${COMPANY.email}" style="color:${MUTED};text-decoration:none;">${COMPANY.email}</a> &nbsp;&middot;&nbsp; <a href="${COMPANY.website}" style="color:${accent};text-decoration:none;font-weight:600;">${website}</a></div>
<div style="margin-top:10px;font-size:11px;color:#9ca3af;">This ${order ? 'purchase order' : 'request'} and its drawing links are intended for ${esc(vendorName)} only. Please do not forward them.</div>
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
      return [
        `${index + 1}. ${line.part.partNo} · ${line.part.partName}`,
        `   Assembly: ${line.part.assemblyName} · Model: ${vendorOrderLabel(line.part.machineCode)}`,
        `   Material: ${line.part.material} · Hardening: ${shown(line.part.hardening)} · Surface treatment: ${shown(line.part.surfaceTreatment)}`,
        `   Quantity: ${line.part.quantity}`,
        ...(order ? [`   Unit price: ${line.price ? rupees(line.price) : '—'} · Amount: ${amount === undefined ? '—' : money(amount)}`, ...(line.expectedDate ? [`   Required delivery: ${longDate(line.expectedDate)}`] : [])] : []),
        ...line.links.map((file) => `   - ${file.label}: ${file.url}`),
        '',
      ]
    }),
    ...(order ? [`Total quantity: ${totalQuantity}`, `Order total: ${orderTotal === undefined ? '—' : money(orderTotal)}`, ''] : []),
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
    `This ${order ? 'purchase order' : 'request'} and its drawing links are intended for ${vendorName} only. Please do not forward them.`,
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

/** One vendor's complete parts list, grouped by assembly. */
export function combinedEmail(kind: Kind, machineCode: string, vendorName: string, lines: CombinedLine[], sender: Sender, poNumber?: string, date?: Date): EmailContent {
  const title = kind === 'RFQ' ? `Request for quotation · Model ${vendorOrderLabel(machineCode)}` : `Purchase order ${poNumber} · Model ${vendorOrderLabel(machineCode)}`
  const body = renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date })
  return { subject: `${title} · ${plural(lines.length, 'part')}`, ...body }
}
