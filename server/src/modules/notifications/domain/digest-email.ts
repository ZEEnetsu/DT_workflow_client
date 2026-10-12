import { COMPANY } from '../../procurement/domain/company.js'
import { escapeHtml as esc, LOGO_CID } from '../../procurement/domain/email-templates.js'
import { plural, type Severity } from './notice.js'
import { dayLabel } from './time.js'

export interface DigestItem { kind: 'update' | 'reminder'; severity: Severity; title: string; body: string; link: string }

// Same palette and frame as the vendor emails, with the RFQ accent.
const ACCENT = '#0a21c0'
const INK = '#111827'
const BODY = '#374151'
const MUTED = '#6b7280'
const LINE = '#e5e7eb'
const PAGE = '#f3f4f6'
const FOOT = '#f9fafb'
const FONT = "'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif"
const TONE: Record<Severity, string> = { danger: '#b42318', warning: '#b54708', info: ACCENT }

/** The once-a-day summary: open reminders first, then hand-offs not yet read in the app. */
export function digestEmail({ name, day, items, publicUrl }: { name: string; day: string; items: readonly DigestItem[]; publicUrl: string }) {
  const attention = items.filter((item) => item.kind === 'reminder')
  const updates = items.filter((item) => item.kind === 'update')
  const date = dayLabel(day)
  const counts = [attention.length && `${attention.length} need${attention.length === 1 ? 's' : ''} attention`, updates.length && plural(updates.length, 'update')].filter(Boolean).join(', ')
  const subject = `Workflow summary · ${date}: ${counts}`
  const url = (link: string) => `${publicUrl}${link}`
  const pad = 'padding-left:36px;padding-right:36px;'
  const caps = (text: string, color = MUTED) => `<span style="font-family:${FONT};font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${color};">${esc(text.toUpperCase())}</span>`
  const row = (item: DigestItem) => `<tr><td style="padding:0 0 14px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="border-left:3px solid ${TONE[item.severity]};padding:2px 0 2px 14px;font-family:${FONT};font-size:13px;line-height:1.55;color:${BODY};">
<div style="font-size:14px;font-weight:600;color:${INK};">${esc(item.title)}</div><div>${esc(item.body)}</div>
<a href="${esc(url(item.link))}" style="color:${ACCENT};font-weight:600;text-decoration:none;">Open in workflow &rarr;</a></td></tr></table></td></tr>`
  const section = (title: string, list: readonly DigestItem[]) => list.length ? `<tr><td class="dt-pad" style="${pad}padding-top:24px;">${caps(title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;">${list.map(row).join('')}</table></td></tr>` : ''

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title>
<style>@media only screen and (max-width:560px){.dt-pad{padding-left:18px!important;padding-right:18px!important}.dt-stack{display:block!important;width:100%!important;text-align:left!important}}</style></head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(counts)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAGE}"><tr><td align="center" style="padding:32px 10px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${LINE};border-radius:4px;">
<tr><td height="6" bgcolor="${ACCENT}" style="height:6px;font-size:0;line-height:0;border-radius:4px 4px 0 0;">&nbsp;</td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:30px;padding-bottom:22px;border-bottom:1px solid ${LINE};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td class="dt-stack" valign="middle"><img src="cid:${LOGO_CID}" width="168" height="39" alt="${esc(COMPANY.name)}" style="display:block;width:168px;height:39px;border:0;"></td>
<td class="dt-stack" valign="middle" align="right" style="text-align:right;">${caps('Daily summary', ACCENT)}<div style="font-family:${FONT};padding-top:6px;font-size:19px;font-weight:600;color:${INK};">${esc(date)}</div></td>
</tr></table></td></tr>
<tr><td class="dt-pad" style="${pad}padding-top:24px;font-family:${FONT};font-size:14px;line-height:1.6;color:${BODY};"><p style="margin:0;color:${INK};">Hello, ${esc(name)}.</p><p style="margin:6px 0 0;">Here is what is waiting for you in the workflow today.</p></td></tr>
${section('Needs attention', attention)}
${section('Updates since your last summary', updates)}
<tr><td style="padding-top:12px;">&nbsp;</td></tr>
<tr><td class="dt-pad" bgcolor="${FOOT}" style="${pad}padding-top:20px;padding-bottom:20px;background:${FOOT};border-top:1px solid ${LINE};border-radius:0 0 4px 4px;font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">
<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:${INK};">${esc(COMPANY.name.toUpperCase())}</div>
<div>You get this summary because a reminder email is set on your account. Change or remove it from the account menu in the workflow.</div>
</td></tr>
</table></td></tr></table></body></html>`

  const lines = (list: readonly DigestItem[]) => list.map((item) => `- ${item.title}\n  ${item.body}\n  ${url(item.link)}`)
  const text = [
    `DAILY SUMMARY · ${date}`, '', `Hello, ${name}.`, 'Here is what is waiting for you in the workflow today.',
    ...(attention.length ? ['', 'NEEDS ATTENTION', ...lines(attention)] : []),
    ...(updates.length ? ['', 'UPDATES SINCE YOUR LAST SUMMARY', ...lines(updates)] : []),
    '', '--', COMPANY.name, 'Change or remove your reminder email from the account menu in the workflow.',
  ].join('\n')
  return { subject, html, text }
}
