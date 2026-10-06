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

const BRAND = '#0a21c0'
const INK = '#171a22'
const MUTED = '#586173'
const LINE = '#edf0f3'

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

const shown = (value?: string) => value && value.trim() && value.trim() !== '—' ? value.trim() : '—'
const rupees = (value: string) => {
  const amount = Number(value)
  return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN')}` : value
}
const longDate = (value: string) => {
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }).format(date)
}

function detailRows(part: PartDetails, extra: [string, string][] = []): [string, string][] {
  return [
    ['Part number', part.partNo],
    ['Part name', part.partName],
    ['Assembly', part.assemblyName],
    ['Machine', part.machineCode],
    ['Quantity', String(part.quantity)],
    ['Material', part.material],
    ['Hardening', shown(part.hardening)],
    ['Surface treatment', shown(part.surfaceTreatment)],
    ...extra,
  ]
}

/** Shared layout: header bar, greeting, paragraphs, detail table, file links, sign-off. */
function layout({ title, vendorName, intro, rows, links, closing, sender }: {
  title: string
  vendorName: string
  intro: string[]
  rows: [string, string][]
  links: FileLink[]
  closing: string[]
  sender: Sender
}): { html: string; text: string } {
  const paragraph = (text: string) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${INK};">${escapeHtml(text)}</p>`
  const table = rows.map(([label, value]) => `<tr><td style="padding:9px 12px;border-bottom:1px solid ${LINE};font-size:13px;color:${MUTED};width:38%;">${escapeHtml(label)}</td><td style="padding:9px 12px;border-bottom:1px solid ${LINE};font-size:13px;color:${INK};font-weight:600;">${escapeHtml(value)}</td></tr>`).join('')
  const files = links.map((link) => `<tr><td style="padding:6px 0;font-size:13px;color:${MUTED};width:38%;">${escapeHtml(link.label)}</td><td style="padding:6px 0;font-size:13px;"><a href="${escapeHtml(link.url)}" style="color:${BRAND};font-weight:700;text-decoration:none;">${escapeHtml(link.name)}</a></td></tr>`).join('')
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f6;font-family:Manrope,Segoe UI,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;">
<tr><td style="background:#141619;padding:18px 24px;"><span style="font-size:16px;font-weight:800;letter-spacing:.06em;color:#ffffff;">DENSO<span style="color:#bcc8ff;">TECH</span></span><span style="float:right;font-size:11px;font-weight:700;letter-spacing:.14em;color:#9da1ad;padding-top:4px;">PRODUCTION PLANNING</span></td></tr>
<tr><td style="padding:26px 24px 8px;">
<p style="margin:0 0 6px;font-size:11px;font-weight:800;letter-spacing:.14em;color:${BRAND};">${escapeHtml(title.toUpperCase())}</p>
${paragraph(`Dear ${vendorName},`)}
${intro.map(paragraph).join('')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;border:1px solid ${LINE};border-radius:10px;border-collapse:separate;overflow:hidden;">${table}</table>
<p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:.1em;color:${MUTED};">DRAWINGS</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">${files}</table>
${closing.map(paragraph).join('')}
<p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:${INK};">Regards,<br><strong>${escapeHtml(sender.name)}</strong><br><span style="color:${MUTED};">${escapeHtml(sender.role)} · Denso Tech</span></p>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${LINE};font-size:11px;color:${MUTED};">The drawing links are shared with this email address only. Please do not forward them.</td></tr>
</table></body></html>`
  const text = [
    title.toUpperCase(),
    '',
    `Dear ${vendorName},`,
    '',
    ...intro.flatMap((line) => [line, '']),
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Drawings:',
    ...links.map((link) => `- ${link.label}: ${link.url}`),
    '',
    ...closing.flatMap((line) => [line, '']),
    'Regards,',
    sender.name,
    `${sender.role} · Denso Tech`,
  ].join('\n')
  return { html, text }
}

export function rfqEmail({ part, vendorName, links, sender }: { part: PartDetails; vendorName: string; links: FileLink[]; sender: Sender }): EmailContent {
  const body = layout({
    title: 'Request for quotation',
    vendorName,
    intro: [`Please send us your quotation for ${part.quantity} × ${part.partName} (${part.partNo}). The part details are below and the drawings are linked for your review.`],
    rows: detailRows(part),
    links,
    closing: ['In your reply, please include the unit price, the total price, your earliest delivery date, and how long the quotation is valid.'],
    sender,
  })
  return { subject: `Request for quotation · ${part.partNo} · ${part.partName}`, ...body }
}

export function customRfqEmail({ part, vendorName, links, subject, body }: { part: PartDetails; vendorName: string; links: FileLink[]; sender: Sender; subject: string; body: string }): EmailContent {
  const fields: Record<string, string> = { vendorName, partNo: part.partNo, partName: part.partName, quantity: String(part.quantity) }
  const fill = (value: string) => value.replace(/\{(vendorName|partNo|partName|quantity)\}/g, (_, key: string) => fields[key] ?? '')
  const rendered = fill(body)
  const fileLines = links.map((link) => `${link.label}: ${link.url}`)
  return {
    subject: fill(subject),
    text: `${rendered}\n\n${fileLines.join('\n')}`,
    html: `<div style="font-family:Manrope,Segoe UI,Arial,sans-serif;white-space:pre-wrap">${escapeHtml(rendered)}</div><p>${links.map((link) => `<a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a>`).join('<br>')}</p>`,
  }
}

export function orderEmail({ part, vendorName, links, sender, order }: { part: PartDetails; vendorName: string; links: FileLink[]; sender: Sender; order: OrderTerms }): EmailContent {
  const body = layout({
    title: `Purchase order ${order.poNumber}`,
    vendorName,
    intro: [`Thank you for your quotation. We are pleased to place purchase order ${order.poNumber} for ${order.quantity} × ${part.partName} (${part.partNo}) on the terms below.`],
    rows: detailRows({ ...part, quantity: order.quantity }, [
      ['Purchase order', order.poNumber],
      ['Agreed price', rupees(order.price)],
      ['Required delivery', longDate(order.expectedDate)],
    ]),
    links,
    closing: ['Please manufacture to the linked drawings and confirm this order and the delivery date by reply.'],
    sender,
  })
  return { subject: `Purchase order ${order.poNumber} · ${part.partNo} · ${part.partName}`, ...body }
}

export interface CombinedLine {
  part: PartDetails
  links: FileLink[]
  price?: string
  expectedDate?: string
}

/** One vendor's complete parts list, with an accessible HTML table and a plain-text alternative. */
export function combinedEmail(kind: 'RFQ' | 'ORDER', machineCode: string, vendorName: string, lines: CombinedLine[], sender: Sender, poNumber?: string): EmailContent {
  const title = kind === 'RFQ' ? `Request for quotation · Machine ${machineCode}` : `Purchase order ${poNumber} · Machine ${machineCode}`
  const intro = kind === 'RFQ' ? 'Please provide your quotation for the following parts, using the linked drawings.' : 'Please manufacture the following parts to the linked drawings and confirm the agreed prices and delivery dates by reply.'
  const sorted = [...lines].sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
  const headers = ['Part no.', 'Part name', 'Quantity', 'Material', 'Hardening', 'Surface treatment', ...(kind === 'ORDER' ? ['Agreed price', 'Required delivery'] : []), 'Drawings']
  const td = (value: string) => `<td style="padding:10px;border-bottom:1px solid ${LINE};vertical-align:top;font-size:13px">${value}</td>`
  let assembly = ''
  const rows = sorted.map((line) => {
    const key = `${line.part.partNo.split('-')[1]} · ${line.part.assemblyName}`
    const heading = key === assembly ? '' : `<tr><th colspan="${headers.length}" style="padding:12px 10px;text-align:left;background:#f0f2fc;color:${BRAND}">Assembly ${escapeHtml(key)}</th></tr>`
    assembly = key
    const values = [line.part.partNo, line.part.partName, String(line.part.quantity), line.part.material, shown(line.part.hardening), shown(line.part.surfaceTreatment), ...(kind === 'ORDER' ? [rupees(line.price!), longDate(line.expectedDate!)] : [])]
    return `${heading}<tr>${values.map((value) => td(escapeHtml(value))).join('')}${td(line.links.map((link) => `<a href="${escapeHtml(link.url)}" style="color:${BRAND}">${escapeHtml(link.label)} · ${escapeHtml(link.name)}</a>`).join('<br>'))}</tr>`
  }).join('')
  const text = [title, '', `Dear ${vendorName},`, '', intro, '', ...sorted.flatMap((line) => [
    `Assembly: ${line.part.assemblyName}`, ...detailRows(line.part).map(([label, value]) => `${label}: ${value}`),
    ...(kind === 'ORDER' ? [`Agreed price: ${rupees(line.price!)}`, `Required delivery: ${longDate(line.expectedDate!)}`] : []),
    ...line.links.map((link) => `${line.part.partNo} · ${link.label} (${link.name}): ${link.url}`), '',
  ]), 'Regards,', sender.name, `${sender.role} · Denso Tech`].join('\n')
  const html = `<!doctype html><html><body style="background:#f4f4f6;padding:24px;font-family:Manrope,Segoe UI,Arial,sans-serif;color:${INK}"><div style="max-width:1100px;margin:auto;background:white;border-radius:14px;overflow:hidden"><div style="padding:20px;background:#141619;color:white;font-weight:800">DENSO TECH · PRODUCTION PLANNING</div><div style="padding:24px"><h2 style="color:${BRAND}">${escapeHtml(title)}</h2><p>Dear ${escapeHtml(vendorName)},</p><p>${escapeHtml(intro)}</p><table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><thead><tr>${headers.map((header) => `<th scope="col" style="text-align:left;padding:10px;border-bottom:2px solid ${LINE}">${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table><p>Regards,<br><strong>${escapeHtml(sender.name)}</strong><br>PPC · Denso Tech</p><p style="font-size:12px;color:${MUTED}">Drawing links are shared only with this email address.</p></div></div></body></html>`
  return { subject: `${title} · ${lines.length} ${lines.length === 1 ? 'part' : 'parts'}`, html, text }
}
