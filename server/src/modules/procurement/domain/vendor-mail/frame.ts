import { COMPANY } from '../company.js'

/**
 * The shared frame of the vendor RFQ and purchase-order emails: letterhead, ruled boxes, item-table cells, terms,
 * signature and footer. Ported from the approved mockups (artifacts/mail_templates/source/build.mjs); colours are the
 * design-system tokens, light with a dark-mode override for mail apps that support it.
 */

/** Content-ID of the logo; the sender attaches the picture under this ID. */
export const LOGO_CID = 'logo@densotech'

export const C = { page: '#f3f5f8', card: '#ffffff', head: '#eceff3', line: '#dee1e5', ink: '#161a1f', soft: '#434850', muted: '#5d626a', link: '#1059ac' }
const D = { page: '#101317', card: '#1a1e22', head: '#313539', line: '#30343a', ink: '#edeef1', soft: '#c1c4c9', muted: '#a1a5ab', link: '#97c9fd' }
const FONT = "'IBM Plex Sans','Segoe UI',Helvetica,Arial,sans-serif"
export const F = `font-family:${FONT};`
export const NUM = 'font-variant-numeric:tabular-nums;white-space:nowrap;'
const WIDTH = 760
const PX = 32

export const esc = (value: string | number) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
/** Money always shows paise: ₹4,850.00. */
export const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** A unit price typed in rupees ("1840.5") in paise, or undefined when it is not a number. */
export const toPaise = (price?: string) => {
  const value = Number(price)
  return price?.trim() && Number.isFinite(value) ? Math.round(value * 100) : undefined
}
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
const shortDayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** A YYYY-MM-DD day as "12 January 2027" (or "12 Jan 2027" when short); other text is shown as given. */
export const dayText = (value: string, short = false) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : undefined
  return date && !Number.isNaN(date.getTime()) ? (short ? shortDayFormat : dayFormat).format(date) : value
}
/** The India day of an instant, as "24 December 2026". */
export const issuedText = (date: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }).format(date)

const STYLE = `body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0;}
img{border:0;outline:none;-ms-interpolation-mode:bicubic;}
a{text-decoration:none;}
a:hover{text-decoration:underline;}
@media only screen and (max-width:760px){
.outer{padding:12px 6px!important}
.pad{padding-left:16px!important;padding-right:16px!important}
.stack{display:block!important;width:100%!important;text-align:left!important;padding-left:0!important;padding-right:0!important}
.stack-b{display:block!important;width:100%!important;border-left:0!important;border-top:1px solid ${C.line}!important}
.gap-sm{padding-top:6px!important}
.sm-hide{display:none!important}
.sm-show{display:block!important;max-height:none!important;overflow:visible!important}
.sm-cell{display:table-cell!important}
.wa{width:auto!important}
.c{padding-left:6px!important;padding-right:6px!important}
.tl{width:104px!important}
}
@media (prefers-color-scheme:dark){
.bg-page{background:${D.page}!important}
.bg-card{background:${D.card}!important;border-color:${D.line}!important}
.bg-head{background:${D.head}!important}
.b-line{border-color:${D.line}!important}
.b-ink{border-color:${D.ink}!important}
.t-ink{color:${D.ink}!important}
.t-soft{color:${D.soft}!important}
.t-muted{color:${D.muted}!important}
.t-link{color:${D.link}!important}
}`

export const strong = (html: string) => `<span class="t-ink" style="font-weight:600;color:${C.ink};">${html}</span>`
export const muted = (html: string) => `<span class="t-muted" style="color:${C.muted};">${html}</span>`
export const block = (inner: string, top = 14) => `<tr><td class="pad" style="padding:${top}px ${PX}px 0;">${inner}</td></tr>`
/** A ruled box: thin line all round, soft corners. */
export const boxTable = (inner: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="b-line" style="border:1px solid ${C.line};border-collapse:separate;border-radius:6px;overflow:hidden;">${inner}</table>`
const boxHead = (text: string) => `<div class="bg-head t-soft" style="background:${C.head};padding:6px 12px;${F}font-size:12px;line-height:1.5;font-weight:600;color:${C.soft};">${esc(text)}</div>`

/** The letterhead, with the phone of its kind of email: COMPANY.mfgPhones for MFG, COMPANY.stdPhone for STD. */
export const letterhead = (phone: string) => `<tr><td class="pad" style="padding:24px ${PX}px 14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="stack" valign="middle"><img src="cid:${LOGO_CID}" width="140" height="32" alt="${esc(COMPANY.name)}" style="display:block;width:140px;height:32px;"></td>
<td class="stack gap-sm t-muted" valign="middle" align="right" style="${F}font-size:12px;line-height:1.55;color:${C.muted};text-align:right;">${strong(esc(COMPANY.name))}<br>${esc(COMPANY.letterheadAddress)}<br>${esc(phone)} &nbsp;&middot;&nbsp; ${esc(COMPANY.email)} &nbsp;&middot;&nbsp; GSTIN ${esc(COMPANY.gstin)}</td>
</tr></table></td></tr>
<tr><td class="pad" style="padding:0 ${PX}px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="b-ink" height="1" style="height:1px;border-top:1px solid ${C.ink};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`

export const titleRow = ({ title, sub, ref, date }: { title: string; sub: string; ref: string; date: string }) => block(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="stack" valign="bottom" style="${F}"><div class="t-ink" style="font-size:20px;line-height:1.3;font-weight:600;color:${C.ink};">${esc(title)}</div><div class="t-muted" style="font-size:12px;line-height:1.5;color:${C.muted};">${esc(sub)}</div></td>
<td class="stack gap-sm" valign="bottom" align="right" style="${F}text-align:right;"><div class="t-ink" style="font-size:16px;line-height:1.3;font-weight:600;color:${C.ink};${NUM}">${esc(ref)}</div><div class="t-muted" style="font-size:12px;line-height:1.5;color:${C.muted};">${esc(date)}</div></td>
</tr></table>`)

export interface DocVendor { name: string; addressLines: string[]; gstin?: string; phone?: string }
export interface DocSender { name: string; role: string; email?: string; phone?: string }

/** Vendor on the left, the document's details on the right (values are HTML); one ruled box, stacked on phones. */
export const infoGrid = (vendor: DocVendor, title: string, details: [string, string][]) => {
  const lines = [...vendor.addressLines, ...(vendor.gstin ? [`GSTIN ${vendor.gstin}`] : []), ...(vendor.phone ? [vendor.phone] : [])].filter((line) => line.trim())
  return block(boxTable(`<tr>
<td class="stack" valign="top" width="44%" style="padding:0;">${boxHead('Vendor')}<div style="padding:8px 12px 10px;${F}font-size:13px;line-height:1.5;">
<div class="t-ink" style="font-weight:600;color:${C.ink};">${esc(vendor.name)}</div>${lines.length ? `
<div class="t-soft" style="color:${C.soft};">${lines.map(esc).join('<br>')}</div>` : ''}</div></td>
<td class="stack-b b-line" valign="top" width="56%" style="padding:0;border-left:1px solid ${C.line};">${boxHead(title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 8px;">
${details.map(([name, value]) => `<tr><td class="t-muted" valign="top" width="128" style="${F}padding:2px 8px 2px 12px;font-size:12px;line-height:19px;color:${C.muted};white-space:nowrap;">${esc(name)}</td><td class="t-ink" valign="top" style="${F}padding:2px 12px 2px 0;font-size:13px;line-height:19px;color:${C.ink};">${value}</td></tr>`).join('\n')}
</table></td>
</tr>`), 16)
}

export const opening = (text: string) => `<tr><td class="pad t-soft" style="padding:16px ${PX}px 0;${F}font-size:13px;line-height:1.55;color:${C.soft};"><span class="t-ink" style="color:${C.ink};">Dear Sir or Madam,</span><br>${esc(text)}</td></tr>`

// Item tables
export const th = (text: string, { align = 'left', width, hide = false, wrap = false }: { align?: string; width?: string | number; hide?: boolean; wrap?: boolean } = {}) => `<th class="c bg-head t-soft${hide ? ' sm-hide' : ''}${width && String(width).endsWith('%') && width !== '100%' ? ' wa' : ''}" align="${align}"${width ? ` width="${width}"` : ''} bgcolor="${C.head}" style="background:${C.head};padding:7px 8px;${F}font-size:12px;line-height:1.4;font-weight:600;color:${C.soft};text-align:${align};vertical-align:bottom;${wrap ? '' : 'white-space:nowrap;'}">${text}</th>`
export const td = (content: string, { align = 'left', valign = 'top', hide = false, cls = 't-soft', style = '', line = true }: { align?: string; valign?: string; hide?: boolean; cls?: string; style?: string; line?: boolean } = {}) => `<td class="c b-line ${cls}${hide ? ' sm-hide' : ''}" valign="${valign}" align="${align}" style="padding:9px 8px;${line ? `border-top:1px solid ${C.line};` : ''}${F}font-size:12px;line-height:1.5;color:${C.soft};text-align:${align};vertical-align:${valign};${style}">${content}</td>`
export const serial = (n: number, line = true, valign = 'top') => td(n ? String(n) : '', { hide: true, valign, cls: 't-muted', style: `color:${C.muted};${NUM}`, line })
export const qty = (n: number, valign = 'top') => td(strong(String(n)), { align: 'right', valign, style: `font-size:13px;${NUM}` })
export const priceCell = (paise?: number) => td(paise === undefined ? muted('—') : money(paise), { align: 'right', hide: true, cls: 't-ink', style: `font-size:13px;color:${C.ink};${NUM}` })
export const amountCell = (paise?: number) => td(paise === undefined ? muted('—') : money(paise), { align: 'right', cls: 't-ink', style: `font-size:13px;color:${C.ink};font-weight:600;${NUM}` })
export const dash = muted('—')
export const itemsTable = (head: string[], rows: string[], foot: string[] = []) => block(boxTable(`<tr>${head.join('')}</tr>
${[...rows, ...foot].join('\n')}`))
/** Shown only on phones, where the columns it repeats are hidden. */
export const phoneOnly = (html: string, nowrap = false) => `<div class="sm-show t-muted" style="display:none;max-height:0;overflow:hidden;mso-hide:all;color:${C.muted};${nowrap ? NUM : ''}">${html}</div>`
// A cell with display:none leaves the table grid, so phones show fewer columns. A row that spans columns
// therefore has a desktop cell and a phone cell, each spanning the columns visible there.
const PHONE_CELL = 'display:none;mso-hide:all;'
export const spanCells = (cols: number, phoneCols: number, cell: (span: number, cls: string, hidden: string) => string) => `${cell(cols, 'sm-hide', '')}${cell(phoneCols, 'sm-cell', PHONE_CELL)}`
export const totalRow = (label: string, value: string, [cols, phoneCols]: [number, number], { bold = false } = {}) => `<tr>${spanCells(cols - 1, phoneCols - 1, (span, cls, hidden) => `<td colspan="${span}" align="right" class="c b-line ${bold ? 'bg-head t-ink' : 't-soft'} ${cls}" style="${hidden}padding:7px 8px;border-top:1px solid ${C.line};${bold ? `background:${C.head};` : ''}${F}font-size:${bold ? 13 : 12}px;line-height:1.5;font-weight:${bold ? 600 : 400};color:${bold ? C.ink : C.soft};text-align:right;">${esc(label)}</td>`)}<td align="right" class="c b-line t-ink${bold ? ' bg-head' : ''}" style="padding:7px 8px;border-top:1px solid ${C.line};${bold ? `background:${C.head};` : ''}${F}font-size:${bold ? 14 : 13}px;line-height:1.5;font-weight:${bold ? 600 : 400};color:${C.ink};${NUM}">${esc(value)}</td></tr>`
export const wordsRow = (text: string, [cols, phoneCols]: [number, number]) => `<tr>${spanCells(cols, phoneCols, (span, cls, hidden) => `<td colspan="${span}" class="c b-line t-soft ${cls}" style="${hidden}padding:7px 8px;border-top:1px solid ${C.line};${F}font-size:12px;line-height:1.5;color:${C.soft};">${muted('Amount in words:')} ${esc(text)}</td>`)}</tr>`

// Text boxes
export const box = (title: string, inner: string) => block(boxTable(`<tr><td style="padding:0;">${boxHead(title)}</td></tr><tr><td style="padding:0;">${inner}</td></tr>`))
export const para = (text: string) => `<div class="t-soft" style="padding:8px 12px 10px;${F}font-size:13px;line-height:1.55;color:${C.soft};white-space:pre-line;overflow-wrap:anywhere;">${esc(text)}</div>`
export const terms = (list: [string, string][]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${list.map(([name, text], index) => `<tr><td class="tl b-line t-ink" valign="top" width="150" style="padding:6px 8px 6px 12px;${index ? `border-top:1px solid ${C.line};` : ''}${F}font-size:12px;line-height:19px;font-weight:600;color:${C.ink};">${esc(name)}</td><td class="b-line t-soft" valign="top" style="padding:6px 12px 6px 0;${index ? `border-top:1px solid ${C.line};` : ''}${F}font-size:13px;line-height:19px;color:${C.soft};white-space:pre-line;overflow-wrap:anywhere;">${esc(text)}</td></tr>`).join('\n')}
</table>`
/** A line of text below the boxes; the HTML is the caller's, already escaped. */
export const respond = (html: string, top = 16) => `<tr><td class="pad t-soft" style="padding:${top}px ${PX}px 0;${F}font-size:13px;line-height:1.55;color:${C.soft};">${html}</td></tr>`

const roleName = (role: string) => role === 'PPC' ? 'Production Planning & Control' : role
export const signature = ({ po, sender }: { po: boolean; sender: DocSender }) => {
  const contact = [sender.email ? `<a class="t-link" href="mailto:${esc(sender.email)}" style="color:${C.link};">${esc(sender.email)}</a>` : '', sender.phone ? esc(sender.phone) : ''].filter(Boolean).join('&nbsp;&nbsp;')
  return `<tr><td class="pad t-soft" style="padding:14px ${PX}px 24px;${F}font-size:13px;line-height:1.55;color:${C.soft};">${po ? `For ${esc(COMPANY.name)}` : 'Regards,'}<br>
${strong(esc(sender.name))}<br>
${esc(roleName(sender.role))}, ${esc(COMPANY.name)}${contact ? `<br>
${contact}` : ''}${po ? `
<div class="t-muted" style="padding-top:10px;font-size:12px;line-height:1.5;color:${C.muted};">This purchase order is issued electronically and is valid without a signature.</div>` : ''}</td></tr>`
}
export const signatureText = ({ po, sender }: { po: boolean; sender: DocSender }) => [po ? `For ${COMPANY.name}` : 'Regards,', sender.name, `${roleName(sender.role)}, ${COMPANY.name}`, ...([sender.email, sender.phone].filter(Boolean).length ? [[sender.email, sender.phone].filter(Boolean).join('  ')] : []), ...(po ? ['', 'This purchase order is issued electronically and is valid without a signature.'] : [])]

const website = COMPANY.website.replace(/^https?:\/\//, '')
const footer = `<table role="presentation" width="${WIDTH}" cellpadding="0" cellspacing="0" style="width:100%;max-width:${WIDTH}px;"><tr><td class="t-muted" align="center" style="padding:12px 12px 0;${F}font-size:12px;line-height:1.6;color:${C.muted};text-align:center;">${esc(COMPANY.footerPlace)}&nbsp;&nbsp;<a class="t-link" href="${esc(COMPANY.website)}" style="color:${C.link};">${esc(website)}</a></td></tr></table>`
export const footerText = ['--', `${COMPANY.footerPlace}  ${website}`]
/** The plain-text letterhead, for mail apps that show text only. */
export const letterheadText = (phone: string) => [COMPANY.name, COMPANY.letterheadAddress, `${phone} · ${COMPANY.email} · GSTIN ${COMPANY.gstin}`, '']

export const page = ({ title, preheader, rows }: { title: string; preheader: string; rows: string[] }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&amp;display=swap" rel="stylesheet">
<style>
${STYLE}
</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-page" bgcolor="${C.page}" style="background:${C.page};">
<tr><td class="outer" align="center" style="padding:24px 12px;">
<table role="presentation" width="${WIDTH}" cellpadding="0" cellspacing="0" class="bg-card" bgcolor="${C.card}" style="width:100%;max-width:${WIDTH}px;background:${C.card};border:1px solid ${C.line};border-collapse:separate;border-radius:10px;">
${rows.join('\n')}
</table>
${footer}
</td></tr></table>
</body>
</html>
`
