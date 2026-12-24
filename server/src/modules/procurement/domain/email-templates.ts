import { vendorOrderLabel } from '../../../shared/domain/orders.js'
import { COMPANY } from './company.js'
import { LOGO_CID } from './vendor-mail/frame.js'
import { stdIdentity } from './vendor-mail/std.js'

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

export type { PoTextTerms, RfqTextTerms } from './vendor-mail/std.js'

export interface EmailContent {
  subject: string
  html: string
  text: string
}

/** Content-ID of the logo; the sender attaches the picture under this ID. */
export { LOGO_CID }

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

const dateFormat = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const modelOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** STD parts in Model No. order, parts without one last, then by part number: the order of Purchase's sheets. */
const byModelNo = <T>(rows: readonly T[], partOf: (row: T) => { partNo: string; modelNo?: string }) => [...rows].sort((a, b) => {
  const [first, second] = [partOf(a), partOf(b)]
  const [x, y] = [first.modelNo?.trim() ?? '', second.modelNo?.trim() ?? '']
  return Number(!x) - Number(!y) || modelOrder.compare(x, y) || first.partNo.localeCompare(second.partNo)
})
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
  const phoneLinks = (std ? [COMPANY.stdPhone] : COMPANY.mfgPhones).map((phone) => `<a href="tel:${phone.replace(/[^\d+]/g, '')}" style="color:${MUTED};text-decoration:none;">${esc(phone)}</a>`).join(' &nbsp;&middot;&nbsp; ')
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
    `Phone: ${(std ? [COMPANY.stdPhone] : COMPANY.mfgPhones).join(' · ')}`,
    `Email: ${COMPANY.email}`,
    `Web: ${COMPANY.website}`,
    `This notice is intended for ${vendorName} only.`,
  ].join('\n')
  return { subject, html, text }
}
