import { useState } from 'react'
import { orderLabel } from '../../domain/orders'
import { I, type IconType } from '../ui/icons'
import { emailFacts, pricedOrder } from '../../domain/mail'
import type { EmailLog } from '../../domain/types'
import { tw } from '../styles/classes'
import { money, shortDate } from './ui'

const DELIVERY: Record<NonNullable<EmailLog['mode']>, { label: string; detail: string; tone: string; icon: IconType }> = {
  google: { label: 'Delivered', detail: 'Sent through Gmail', tone: 'mail-delivery-ok', icon: I.mail },
  preview: { label: 'Preview only', detail: 'Saved on the server, not delivered', tone: 'mail-delivery-warn', icon: I.mail },
  simulated: { label: 'Simulated', detail: 'No external delivery', tone: 'mail-delivery-warn', icon: I.mail },
  sample: { label: 'Sample', detail: 'Demo record, no email was sent', tone: 'mail-delivery-muted', icon: I.mail },
}
/** The Director's cancellation notices name parts and quantities only: no prices, dates or files. */
const isNotice = (email: Pick<EmailLog, 'kind'>) => email.kind === 'CANCEL' || email.kind === 'WITHDRAW'
const KIND_LOOK: Record<EmailLog['kind'], { icon: IconType; tone: string }> = {
  RFQ: { icon: I.send, tone: 'mail-icon-rfq' },
  ORDER: { icon: I.cart, tone: 'mail-icon-order' },
  CANCEL: { icon: I.ban, tone: 'mail-icon-cancel' },
  WITHDRAW: { icon: I.mail, tone: 'mail-icon-withdraw' },
  REVISION: { icon: I.turn, tone: 'mail-icon-rfq' },
}
const dateTime = (iso: string) => `${shortDate(iso)} · ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))}`
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return <button type="button" className={tw('mail-copy')} aria-label={`Copy ${label}`} title={`Copy ${label}`}
    onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1400) }) }}>
    {done ? <I.check size={12} /> : <I.copy size={12} />}
  </button>
}

/** One RFQ, purchase order or cancellation notice, laid out like a document: who it went to, the parts, prices and files. */
export function EmailRecordCard({ email, vendor }: { email: EmailLog; vendor?: string }) {
  const [showText, setShowText] = useState(false)
  const facts = emailFacts(email)
  const order = email.kind === 'ORDER'
  // An order with an unpriced line went out as quantities only: no price columns here either.
  const priced = order && pricedOrder(facts)
  const total = priced ? facts.orderTotal !== undefined ? money(facts.orderTotal) : '—' : facts.lines.length ? 'Quantities only' : '—'
  const delivery = DELIVERY[email.mode ?? 'sample']
  const totalQty = facts.lines.reduce((sum, line) => sum + (line.quantity || 0), 0)
  const withheld = !email.links?.length && /\[File link withheld\]/.test(email.body)
  const DeliveryIcon = delivery.icon
  return <div className={tw('mail-body')}>
    <div className={tw('mail-facts')}>
      <div><span>Sent</span><strong>{dateTime(email.at)}</strong><small>by {email.actor}</small></div>
      <div><span>To</span><strong className="flex min-w-0 items-center gap-1"><span className="truncate">{vendor ?? facts.vendorName ?? email.vendorCode}</span></strong><small className="flex min-w-0 items-center gap-1"><span className="truncate">{email.to ?? 'Address not recorded'}</span>{email.to && <CopyButton value={email.to} label="recipient address" />}</small></div>
      <div><span>{order ? 'Order total' : 'Parts'}</span><strong className="tabular-nums">{order ? total : plural(facts.lines.length || (email.partIds?.length ?? 1), 'part')}</strong><small>{plural(totalQty || 0, 'piece')}{facts.machineCode ? ` · ${orderLabel(facts.machineCode)}` : ''}</small></div>
      <div><span>Delivery</span><strong className={`${tw(delivery.tone)} !flex items-center gap-1.5`}><DeliveryIcon size={14} />{delivery.label}</strong><small>{delivery.detail}</small></div>
    </div>
    {email.redirectedTo && <p className={tw('mail-banner')}><I.warn size={14} /> Test switch was on: this went to {email.redirectedTo}, not to the vendor.</p>}
    {facts.lines.length > 0 && <div className="overflow-x-auto">
      <table className={tw('mail-table')}>
        <thead><tr><th>#</th><th>Part</th><th>Assembly</th><th className="text-right">Qty</th>{priced && <><th className="text-right">Unit price</th><th className="text-right">Amount</th></>}{order && <th>Delivery</th>}</tr></thead>
        <tbody>{facts.lines.map((line, index) => <tr key={`${line.partNo}-${index}`}>
          <td className="text-muted">{index + 1}</td>
          <td><strong className="block text-accent-ink">{line.partNo}</strong><span className="text-ink-soft">{line.partName}</span></td>
          <td>{line.assemblyName ?? '—'}</td>
          <td className="text-right tabular-nums">{line.quantity}</td>
          {priced && <><td className="text-right tabular-nums">{line.price ? money(line.price) : '—'}</td><td className="text-right font-bold tabular-nums">{line.price ? money(Number(line.price) * line.quantity) : '—'}</td></>}
          {order && <td>{line.expectedDate ? shortDate(line.expectedDate) : facts.deliverBy ? shortDate(facts.deliverBy) : '—'}</td>}
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={3}>Total</td><td className="text-right tabular-nums">{totalQty}</td>{priced && <><td /><td className="text-right tabular-nums">{facts.orderTotal !== undefined ? money(facts.orderTotal) : '—'}</td></>}{order && <td />}</tr></tfoot>
      </table>
    </div>}
    {!isNotice(email) && <div className="flex flex-wrap items-center gap-2">
      <span className={tw('mail-label')}><I.clip size={13} /> Files</span>
      {email.links?.length
        ? email.links.map((link) => <a key={link.url} className={tw('mail-chip')} href={link.url} target="_blank" rel="noreferrer"><I.file size={13} />{link.label}</a>)
        : withheld ? <span className={tw('mail-chip')}><I.lock size={13} /> Drawing links withheld · download rights needed</span>
          : email.attachmentNames.map((name) => <span key={name} className={tw('mail-chip')}><I.file size={13} />{name}</span>)}
      {(email.attachmentEmails ?? 1) > 1 && <span className="text-small text-muted">Sent in {email.attachmentEmails} emails in one thread</span>}
    </div>}
    <div className={tw('mail-foot')}>
      <span className="min-w-0 truncate" title={email.subject}>{email.subject}</span>
      {email.messageId && <span className="flex items-center gap-1 text-muted">ID {email.messageId.slice(0, 12)}{email.messageId.length > 12 ? '…' : ''}<CopyButton value={email.messageId} label="message ID" /></span>}
      <button type="button" className={tw('text-link')} aria-expanded={showText || !facts.lines.length} onClick={() => setShowText((value) => !value)}>{showText || !facts.lines.length ? 'Hide sent message' : 'View sent message'}</button>
    </div>
    {(showText || !facts.lines.length) && <pre className={tw('mail-message')}>{email.body}</pre>}
  </div>
}

/** Emails as a timeline of RFQs, purchase orders and cancellation notices; each one opens into its full record. */
export function EmailHistory({ emails, vendorName }: { emails: EmailLog[]; vendorName: (code: string) => string }) {
  const [open, setOpen] = useState<string | null>(null)
  return <ol className={tw('mail-list')}>{emails.map((email) => {
    const order = email.kind === 'ORDER'
    const facts = emailFacts(email)
    const expanded = open === email.id
    const { icon: Icon, tone } = KIND_LOOK[email.kind] ?? KIND_LOOK.RFQ
    const parts = facts.lines.length || (email.partIds?.length ?? 1)
    return <li key={email.id} className={tw('mail-item')} data-open={expanded}>
      <button type="button" className={tw('mail-summary')} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : email.id)}>
        <span className={`${tw('mail-icon')} ${tw(tone)}`}><Icon size={16} /></span>
        <span className="min-w-0 flex-1">
          <span className={tw('mail-title')}>{order ? <>Purchase order <b>{email.poNumber ?? ''}</b></> : email.kind === 'CANCEL' ? <>Order cancelled <b>{email.poNumber ?? ''}</b></> : email.kind === 'WITHDRAW' ? 'Quotation request withdrawn' : email.kind === 'REVISION' ? <>Revised drawing{email.rev ? ` Rev ${email.rev}` : ''} <b>{email.poNumber ?? ''}</b></> : <>Request for quotation{email.rfqNumber ? <> <b>{email.rfqNumber}</b></> : null}</>}</span>
          <span className={tw('mail-sub')}><span className="truncate">{vendorName(email.vendorCode)}</span><span><I.box size={12} />{plural(parts, 'part')}</span>{order && facts.orderTotal !== undefined && <span className="font-bold text-ink-soft">{money(facts.orderTotal)}</span>}</span>
        </span>
        <time className={tw('mail-when')} dateTime={email.at}>{shortDate(email.at)}<small>{new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(new Date(email.at))}</small></time>
        <I.down size={16} className={`shrink-0 text-muted transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`} />
      </button>
      <div className={tw('mail-reveal')}><div className="min-h-0">{expanded && <EmailRecordCard email={email} vendor={vendorName(email.vendorCode)} />}</div></div>
    </li>
  })}</ol>
}
