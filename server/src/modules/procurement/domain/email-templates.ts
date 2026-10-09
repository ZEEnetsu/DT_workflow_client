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
  price?: string
  expectedDate?: string
  /** Content-ID of the part's preview picture; without it the row shows a neutral tile. */
  previewCid?: string
}

/** Content-ID of the logo; the sender attaches the picture under this ID. */
export const LOGO_CID = 'logo@densotech'

const BRAND = '#0a21c0'
const INK = '#171a22'
const MUTED = '#586173'
const LINE = '#e6e9f0'
const SOFT = '#f6f7fb'
const TINT = '#f2f4fe'
const FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

const shown = (value?: string) => value && value.trim() && value.trim() !== '—' ? value.trim() : '—'
const filled = (value?: string) => shown(value) !== '—'
const rupees = (value: string) => {
  const amount = Number(value)
  return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN')}` : value
}
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
const longDate = (value: string) => {
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date)
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function detailRows(part: PartDetails): [string, string][] {
  return [
    ['Part number', part.partNo],
    ['Part name', part.partName],
    ['Assembly', part.assemblyName],
    ['Machine', part.machineCode],
    ['Quantity', String(part.quantity)],
    ['Material', part.material],
    ['Hardening', shown(part.hardening)],
    ['Surface treatment', shown(part.surfaceTreatment)],
  ]
}

interface EmailInput {
  kind: 'RFQ' | 'ORDER'
  machineCode: string
  vendorName: string
  lines: CombinedLine[]
  sender: Sender
  poNumber?: string
  date?: Date
}

/** The one vendor email layout: RFQs and purchase orders, for one part or a whole parts list. */
function renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date = new Date() }: EmailInput): { html: string; text: string } {
  const single = lines.length === 1
  const rfq = kind === 'RFQ'
  const label = rfq ? 'Request for quotation' : 'Purchase order'
  const reference = `${rfq ? `RFQ · Machine ${machineCode}` : poNumber ?? ''} · ${dateFormat.format(date)}`
  const sorted = [...lines].sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
  const totalQuantity = sorted.reduce((sum, line) => sum + line.part.quantity, 0)
  const opening = rfq
    ? `Please quote for the ${single ? 'part' : plural(sorted.length, 'part')} below.`
    : `Please supply the ${single ? 'part' : plural(sorted.length, 'part')} below on the agreed terms.`
  const request = rfq
    ? 'In your reply, please include the unit price, total price, earliest delivery date and quote validity.'
    : 'Please confirm this order and the delivery date by reply.'
  // Each fact appears once: a single-part order shows its terms here instead of in the part row.
  const summary: [string, string][] = !single
    ? [['Machine', machineCode], ['Parts', String(sorted.length)], ['Total quantity', String(totalQuantity)]]
    : rfq ? [['Machine', machineCode], ['Assembly', sorted[0].part.assemblyName]]
      : [['Machine', machineCode], ['Agreed price', rupees(sorted[0].price!)], ['Delivery by', longDate(sorted[0].expectedDate!)]]

  const esc = escapeHtml
  const thumbSize = single ? { width: 120, height: 90 } : { width: 72, height: 54 }
  const thumbnail = (line: CombinedLine) => line.previewCid
    ? `<img src="cid:${esc(line.previewCid)}" width="${thumbSize.width}" height="${thumbSize.height}" alt="${esc(line.part.partNo)} preview" style="display:block;width:${thumbSize.width}px;height:${thumbSize.height}px;object-fit:contain;border:0;border-radius:8px;background:#ffffff;">`
    : `<table role="presentation" cellpadding="0" cellspacing="0" width="${thumbSize.width}"><tr><td height="${thumbSize.height}" align="center" bgcolor="${SOFT}" style="height:${thumbSize.height}px;border-radius:8px;font-family:${FONT};font-size:10px;color:${MUTED};">No preview</td></tr></table>`
  const specs = (part: PartDetails) => [part.material, ...(filled(part.hardening) ? [shown(part.hardening)] : []), ...(filled(part.surfaceTreatment) ? [shown(part.surfaceTreatment)] : [])].map(esc).join(' &nbsp;·&nbsp; ')
  const fileButton = (link: FileLink) => `<a href="${esc(link.url)}" style="display:inline-block;margin:8px 6px 0 0;padding:6px 12px;border:1px solid #d5dbf6;border-radius:999px;background:${TINT};font-family:${FONT};font-size:12px;font-weight:700;color:${BRAND};text-decoration:none;">${link.label.startsWith('3D') ? '3D STEP model' : 'Drawing PDF'}</a>`
  const partRow = (line: CombinedLine) => `<tr><td style="padding:14px 0;border-bottom:1px solid ${LINE};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="${thumbSize.width + 14}" valign="top" style="padding-right:14px;">${thumbnail(line)}</td>
<td valign="top" style="font-family:${FONT};">
<div style="font-size:11px;font-weight:700;letter-spacing:.04em;color:${MUTED};">${esc(line.part.partNo)}</div>
<div style="padding-top:2px;font-size:15px;font-weight:700;line-height:1.35;color:${INK};">${esc(line.part.partName)}</div>
<div style="padding-top:4px;font-size:12.5px;line-height:1.5;color:${MUTED};">${specs(line.part)}</div>
${rfq || single ? '' : `<div style="padding-top:4px;font-size:12.5px;font-weight:700;color:${INK};">${esc(rupees(line.price!))} &nbsp;·&nbsp; Delivery ${esc(longDate(line.expectedDate!))}</div>`}
<div>${line.links.map(fileButton).join('')}</div>
</td>
<td width="56" valign="top" align="right" style="font-family:${FONT};"><div style="font-size:10px;font-weight:700;letter-spacing:.12em;color:${MUTED};">QTY</div><div style="font-size:20px;font-weight:800;line-height:1.2;color:${INK};">${line.part.quantity}</div></td>
</tr></table></td></tr>`
  let assembly = ''
  const partRows = sorted.map((line) => {
    const key = `${line.part.partNo.split('-')[1] ?? ''} · ${line.part.assemblyName}`
    const heading = single || key === assembly ? '' : `<tr><td style="padding:22px 0 4px;font-family:${FONT};font-size:10.5px;font-weight:800;letter-spacing:.14em;color:${BRAND};border-bottom:1px solid ${LINE};">ASSEMBLY ${esc(key.toUpperCase())}</td></tr>`
    assembly = key
    return heading + partRow(line)
  }).join('')
  const summaryCells = summary.map(([name, value]) => `<td valign="top" style="padding:12px 16px;font-family:${FONT};"><div style="font-size:10px;font-weight:700;letter-spacing:.12em;color:${MUTED};">${esc(name.toUpperCase())}</div><div style="padding-top:3px;font-size:14px;font-weight:800;color:${INK};">${esc(value)}</div></td>`).join('')
  const phoneLinks = COMPANY.phones.map((phone) => `<a href="tel:${phone.replace(/[^\d+]/g, '')}" style="color:${MUTED};text-decoration:none;">${esc(phone)}</a>`).join(' &nbsp;·&nbsp; ')
  const website = COMPANY.website.replace(/^https?:\/\//, '')
  const preheader = rfq ? `Quotation request · ${plural(sorted.length, 'part')} · Machine ${machineCode}` : `Purchase order ${poNumber} · ${plural(sorted.length, 'part')}`

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(label)}</title>
<style>@media only screen and (max-width:520px){.dt-pad{padding-left:20px!important;padding-right:20px!important}.dt-stack{display:block!important;width:100%!important;text-align:left!important;padding-top:10px!important}}</style></head>
<body style="margin:0;padding:0;background:#eef0f4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef0f4"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${LINE};border-radius:16px;overflow:hidden;">
<tr><td height="4" bgcolor="${BRAND}" style="height:4px;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td class="dt-pad" style="padding:24px 32px 20px;border-bottom:1px solid ${LINE};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td valign="middle"><img src="cid:${LOGO_CID}" width="180" height="42" alt="${esc(COMPANY.name)}" style="display:block;width:180px;height:42px;border:0;"></td>
<td class="dt-stack" valign="middle" align="right" style="font-family:${FONT};"><div style="font-size:11px;font-weight:800;letter-spacing:.16em;color:${BRAND};">${esc(label.toUpperCase())}</div><div style="padding-top:4px;font-size:12px;color:${MUTED};">${esc(reference)}</div></td>
</tr></table></td></tr>
<tr><td class="dt-pad" style="padding:26px 32px 4px;font-family:${FONT};">
<p style="margin:0;font-size:15px;line-height:1.6;color:${INK};">Dear ${esc(vendorName)},</p>
<p style="margin:6px 0 0;font-size:14px;line-height:1.6;color:${MUTED};">${esc(opening)}</p>
</td></tr>
<tr><td class="dt-pad" style="padding:18px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${SOFT}" style="background:${SOFT};border-radius:12px;"><tr>${summaryCells}</tr></table></td></tr>
<tr><td class="dt-pad" style="padding:${single ? 10 : 2}px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${partRows}</table></td></tr>
<tr><td class="dt-pad" style="padding:22px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${TINT}" style="padding:14px 16px;background:${TINT};border-left:3px solid ${BRAND};border-radius:10px;font-family:${FONT};font-size:13px;line-height:1.55;color:${INK};">${esc(request)}</td></tr></table></td></tr>
<tr><td class="dt-pad" style="padding:24px 32px 28px;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">Regards,<br><strong>${esc(sender.name)}</strong><br><span style="color:${MUTED};">${esc(sender.role)} · ${esc(COMPANY.name)}</span></td></tr>
<tr><td class="dt-pad" bgcolor="${SOFT}" style="padding:22px 32px;background:${SOFT};border-top:1px solid ${LINE};font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">
<div style="font-size:13px;font-weight:800;letter-spacing:.04em;color:${INK};">${esc(COMPANY.name.toUpperCase())}</div>
<div>${esc(COMPANY.address)}</div>
<div>${phoneLinks}</div>
<div><a href="mailto:${COMPANY.email}" style="color:${BRAND};text-decoration:none;font-weight:700;">${COMPANY.email}</a> &nbsp;·&nbsp; <a href="${COMPANY.website}" style="color:${BRAND};text-decoration:none;font-weight:700;">${website}</a></div>
<div style="margin-top:12px;padding-top:12px;border-top:1px solid ${LINE};font-size:11px;">Drawing links are shared only with this email address. Please do not forward them.</div>
</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `${label.toUpperCase()} · ${reference}`,
    '',
    `Dear ${vendorName},`,
    '',
    opening,
    '',
    ...sorted.flatMap((line) => [
      ...detailRows(line.part).map(([name, value]) => `${name}: ${value}`),
      ...(rfq ? [] : [`Agreed price: ${rupees(line.price!)}`, `Required delivery: ${longDate(line.expectedDate!)}`]),
      ...line.links.map((link) => `- ${link.label}: ${link.url}`),
      '',
    ]),
    request,
    '',
    'Regards,',
    sender.name,
    `${sender.role} · ${COMPANY.name}`,
    '',
    '--',
    COMPANY.name,
    COMPANY.address,
    `Phone: ${COMPANY.phones.join(' · ')}`,
    `Email: ${COMPANY.email}`,
    `Web: ${COMPANY.website}`,
    'Drawing links are shared only with this email address. Please do not forward them.',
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
export function combinedEmail(kind: 'RFQ' | 'ORDER', machineCode: string, vendorName: string, lines: CombinedLine[], sender: Sender, poNumber?: string, date?: Date): EmailContent {
  const title = kind === 'RFQ' ? `Request for quotation · Machine ${machineCode}` : `Purchase order ${poNumber} · Machine ${machineCode}`
  const body = renderEmail({ kind, machineCode, vendorName, lines, sender, poNumber, date })
  return { subject: `${title} · ${plural(lines.length, 'part')}`, ...body }
}
