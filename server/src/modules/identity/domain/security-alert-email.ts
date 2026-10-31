import { COMPANY } from '../../procurement/domain/company.js'
import { escapeHtml as esc, LOGO_CID } from '../../procurement/domain/email-templates.js'

export const ALERT_TYPES = ['device_request', 'blocked_sign_in', 'account_locked', 'fingerprint_changed'] as const
export type AlertType = (typeof ALERT_TYPES)[number]

export interface SecurityAlert {
  type: AlertType
  at: Date
  /** One line, e.g. "New device request K7P-4QX". */
  title: string
  /** Facts shown under the title: who, which device, which IP. */
  details: string[]
  /** Developer panel page, e.g. /developer/devices. */
  link: string
}

const LABELS: Record<AlertType, [one: string, many: string]> = {
  device_request: ['New device request', 'new device requests'],
  blocked_sign_in: ['Blocked sign-in', 'blocked sign-ins'],
  account_locked: ['Account locked', 'accounts locked'],
  fingerprint_changed: ['Device changed', 'devices changed'],
}

const ACCENT = '#b42318'
const INK = '#111827'
const BODY = '#374151'
const MUTED = '#6b7280'
const LINE = '#e5e7eb'
const PAGE = '#f3f4f6'
const FONT = "'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif"
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** One email per alert type and window; several alerts of the same type arrive together with a count. */
export function securityAlertEmail(alerts: readonly SecurityAlert[], publicUrl: string) {
  const [one, many] = LABELS[alerts[0]!.type]
  const subject = alerts.length === 1 ? `Security alert · ${alerts[0]!.title}` : `Security alert · ${alerts.length} ${many}`
  const link = `${publicUrl}${alerts[0]!.link}`
  const when = (at: Date) => `${istTime.format(at)} IST`
  const item = (alert: SecurityAlert) => `<tr><td style="padding:0 0 14px;border-left:3px solid ${ACCENT};padding-left:14px;font-family:${FONT};font-size:13px;line-height:1.55;color:${BODY};">
<div style="font-size:14px;font-weight:600;color:${INK};">${esc(alert.title)}</div><div style="color:${MUTED};">${esc(when(alert.at))}</div>${alert.details.map((detail) => `<div>${esc(detail)}</div>`).join('')}</td></tr>`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${PAGE};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAGE}"><tr><td align="center" style="padding:32px 10px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:100%;max-width:640px;background:#ffffff;border:1px solid ${LINE};border-radius:4px;">
<tr><td height="6" bgcolor="${ACCENT}" style="height:6px;font-size:0;line-height:0;border-radius:4px 4px 0 0;">&nbsp;</td></tr>
<tr><td style="padding:28px 36px 20px;border-bottom:1px solid ${LINE};"><img src="cid:${LOGO_CID}" width="168" height="39" alt="${esc(COMPANY.name)}" style="display:block;width:168px;height:39px;border:0;"></td></tr>
<tr><td style="padding:24px 36px 8px;font-family:${FONT};"><div style="font-size:10px;font-weight:700;letter-spacing:.14em;color:${ACCENT};">SECURITY ALERT</div>
<div style="padding-top:6px;font-size:19px;font-weight:600;color:${INK};">${esc(alerts.length === 1 ? one : `${alerts.length} ${many}`)}</div></td></tr>
<tr><td style="padding:16px 36px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${alerts.map(item).join('')}</table></td></tr>
<tr><td style="padding:4px 36px 28px;font-family:${FONT};font-size:14px;"><a href="${esc(link)}" style="color:#0a21c0;font-weight:600;text-decoration:none;">Open the Developer panel &rarr;</a></td></tr>
<tr><td style="padding:18px 36px;background:#f9fafb;border-top:1px solid ${LINE};font-family:${FONT};font-size:12px;line-height:1.7;color:${MUTED};">You get this because your Developer account has an email set. If you didn't expect it, check the Security log.</td></tr>
</table></td></tr></table></body></html>`
  const text = [
    `SECURITY ALERT · ${alerts.length === 1 ? one : `${alerts.length} ${many}`}`, '',
    ...alerts.flatMap((alert) => [`- ${alert.title} (${when(alert.at)})`, ...alert.details.map((detail) => `  ${detail}`)]),
    '', `Open the Developer panel: ${link}`,
  ].join('\n')
  return { subject, html, text }
}
