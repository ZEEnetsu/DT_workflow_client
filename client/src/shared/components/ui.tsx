import { tw } from '../styles/classes'
import { cloneElement, isValidElement, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock3, Download, FileText, History, Paperclip, Search, Sparkles, X } from 'lucide-react'
import { activityForPart } from '../../domain/model'
import { attachmentPreviewUrl } from '../../lib/storage'
import type { AppState, Attachment, Change, EmailLog, Part, Priority } from '../../domain/types'

export function money(value: string | number | undefined) {
  if (value === undefined || value === '') return '—'
  const amount = Number(value)
  return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN')}` : '—'
}

export function shortDate(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
}

export function shortDateTime(value: string) {
  return `${shortDate(value)} · ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))}`
}

/** History line for a save: its reason, per-cell notes, or a first-time entry. */
export function historyReason(reason: string, changes: Change[]) {
  if (reason) return reason
  return changes.some((change) => change.note) ? 'Reasons given per cell' : 'Initial entry — no reason needed'
}

export function initials(name: string) {
  return name.split(' ').slice(0, 2).map((word) => word[0]).join('').toUpperCase()
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return <span className={tw(`priority priority-${priority.toLowerCase()}`)}><span className={tw("priority-dot")} />{priority}</span>
}

export function StatusBadge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple' }) {
  return <span className={tw(`status-pill status-${tone}`)}>{children}</span>
}

export function PageHeading({ eyebrow, title, description, aside }: { eyebrow: string; title: string; description: string; aside?: React.ReactNode }) {
  return <div className={tw("page-heading")}>
    <div><div className={tw("eyebrow")}>{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>
    {aside && <div className={tw("page-heading-aside")}>{aside}</div>}
  </div>
}

const floatingDots = Array.from({ length: 18 }, (_, index) => {
  const seed = (index * 47 + 23) % 101
  const driftX = (seed % 23) - 11
  const driftY = -6 - seed % 13
  return {
    left: `${6 + (index * 37 + 11) % 88}%`,
    top: `${9 + (index * 59 + 7) % 80}%`,
    size: `${2 + seed % 4}px`,
    duration: `${7 + seed % 36 / 10}s`,
    delay: `-${(index * 19 % 75) / 10}s`,
    driftX: `${driftX}px`,
    driftY: `${driftY}px`,
    midX: `${driftX * .6}px`,
    midY: `${driftY * .55}px`,
  }
})

export function StatCard({ icon, label, value, detail, tone = 'blue', animatedPending = false }: { icon: React.ReactNode; label: string; value: string | number; detail: string; tone?: 'blue' | 'amber' | 'green' | 'purple'; animatedPending?: boolean }) {
  const isPending = animatedPending && Number(value) > 0
  return <div className={tw(`stat-card${animatedPending ? ` stat-card-attention ${isPending ? 'stat-card-pending' : 'stat-card-cleared'}` : ''}`)} data-attention={animatedPending ? (isPending ? 'pending' : 'cleared') : undefined}>
    {animatedPending && <span className={tw("stat-particles")} aria-hidden="true">{floatingDots.map((dot, index) => <i key={index} className={`${tw('stat-particle')} ${isPending ? 'left-[-8px] animate-particle-cross even:[animation-direction:reverse] motion-reduce:left-[var(--rest-left)]' : 'left-[var(--rest-left)] animate-particle-float'} ${index % 3 === 2 ? 'opacity-[.52]' : index % 4 === 3 ? 'opacity-75' : ''}`} style={{ top: dot.top, width: dot.size, height: dot.size, animationDuration: dot.duration, animationDelay: dot.delay, '--rest-left': dot.left, '--drift-x': dot.driftX, '--drift-y': dot.driftY, '--mid-x': dot.midX, '--mid-y': dot.midY } as React.CSSProperties} />)}</span>}
    <div className={tw("stat-card-content")}>
      <div className={tw("stat-card-header")}><span className={tw(`stat-label ${animatedPending ? isPending ? 'pending-label' : 'cleared-label' : ''}`)}>{label}</span><span className={tw(`stat-icon stat-${tone} ${animatedPending ? isPending ? 'pending-icon' : 'cleared-icon' : ''}`)}>{icon}</span></div>
      <div className={tw(`stat-value ${animatedPending ? isPending ? 'pending-label' : 'cleared-label' : ''}`)}>{value}</div>
      <div className={tw(`stat-detail ${animatedPending ? isPending ? 'pending-detail' : 'cleared-detail' : ''}`)}>{detail}</div>
    </div>
  </div>
}

export function SearchBox({ value, onChange, placeholder = 'Search part no., name or assembly' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <label className={tw("search-box")}><Search size={16} aria-hidden="true" /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  const control = isValidElement<{ className?: string }>(children)
    ? cloneElement(children, { className: `${tw(`field-control ${children.type === 'textarea' ? 'field-textarea' : ''}`)} ${children.props.className ?? ''}` })
    : children
  return <label className={tw("field")}><span className={tw("field-label")}>{label}</span>{control}{hint && <span className={tw("field-hint")}>{hint}</span>}</label>
}

export function AttachmentButton({ attachment, label }: { attachment?: Attachment; label?: string }) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [stepText, setStepText] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!previewUrl?.startsWith('blob:')) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])
  useEffect(() => {
    if (!previewUrl) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreviewUrl(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewUrl])
  if (!attachment) return <span className={tw("muted-cell")}>Not attached</span>
  return <><button className={tw("attachment-link")} type="button" disabled={loading} onClick={async () => {
    try {
      setLoading(true)
      const url = await attachmentPreviewUrl(attachment)
      if (attachment.type === 'STEP') {
        const response = await fetch(url)
        const blob = await response.blob()
        setStepText(await blob.slice(0, 64 * 1024).text())
      }
      setPreviewUrl(url)
    } catch (error) { window.alert(error instanceof Error ? error.message : 'Unable to open this file.') }
    finally { setLoading(false) }
  }} title={attachment.name}>
    {attachment.type === 'PDF' ? <FileText size={15} /> : <Paperclip size={15} />}
    {label ?? (attachment.type === 'PDF' ? 'View PDF' : 'STEP file')}
  </button>{previewUrl && createPortal(<div className={tw("preview-backdrop")} role="presentation" onClick={() => setPreviewUrl(null)}><div className={tw("preview-dialog")} role="dialog" aria-modal="true" aria-label={`${attachment.type === 'PDF' ? 'Drawing' : 'STEP'} preview: ${attachment.name}`} onClick={(event) => event.stopPropagation()}><div className={tw("preview-header")}><div><span className={tw("section-kicker")}>{attachment.type === 'PDF' ? 'DRAWING PREVIEW' : 'STEP FILE'}</span><strong>{attachment.name}</strong></div><div><a className={tw("button button-secondary")} href={previewUrl} download={attachment.name}><Download size={15} /> Download</a><button className={tw("icon-button")} type="button" aria-label="Close file preview" onClick={() => setPreviewUrl(null)}><X size={18} /></button></div></div>{attachment.type === 'PDF' ? <iframe src={previewUrl} title={attachment.name} /> : <div className={tw("step-preview")}><p>STEP source preview · first 64 KB. Download the file to inspect its 3D geometry in CAD software.</p><pre>{stepText}</pre></div>}</div></div>, document.body)}</>
}

export function PartHistory({ state, part }: { state: AppState; part: Part }) {
  const events = activityForPart(state, part.id)
  return <div className={tw("history-block")}>
    <div className={tw("section-label")}><History size={15} /> Change history <span className={tw("count-chip")}>{events.length}</span></div>
    {events.length ? <div className={tw("history-list")}>{events.map((event) => <div className={tw("history-item")} key={event.id}>
      <div className={tw("history-avatar")}>{initials(event.actor)}</div>
      <div className={tw("history-content")}>
        <div className={tw("history-top")}><strong>{event.actor}</strong><span>{event.role}</span><time>{shortDateTime(event.at)}</time></div>
        <p>{historyReason(event.reason, event.changes)}</p>
        <div className={tw("history-changes")}>{event.changes.map((change) => <div key={change.field}><b>{change.field}</b><span>{change.before}</span><span className={tw("history-arrow")}>→</span><strong>{change.after}</strong>{change.note && <span>· “{change.note}”</span>}</div>)}</div>
      </div>
    </div>)}</div> : <div className={tw("empty-history")}><Clock3 size={18} /> No changes recorded yet. The first saved edit will appear here.</div>}
  </div>
}

const deliveryNote = { google: 'Delivered through Gmail', preview: 'Preview only: saved in server/outbox, not delivered', sample: 'Sample record: no email was sent' }

/** Body of one email record: recipient, drawing links, and whether it was really delivered. */
export function EmailRecordDetail({ email }: { email: EmailLog }) {
  return <div className={tw("email-detail")}>
    <b>{email.subject}</b>
    <pre>{email.body}</pre>
    {email.to && <small>To: {email.to}{email.messageId ? ` · message ${email.messageId}` : ''}</small>}
    {!!email.links?.length && <small>Drawings: {email.links.map((link, index) => <span key={link.url}>{index ? ' · ' : ''}<a className={tw("attachment-link")} href={link.url} target="_blank" rel="noreferrer">{link.label}</a></span>)}</small>}
    {!email.links?.length && <small>Attachments: {email.attachmentNames.join(', ')}</small>}
    <small>{deliveryNote[email.mode ?? 'sample']}</small>
  </div>
}

export function DemoHint({ children }: { children: React.ReactNode }) {
  return <div className={tw("demo-hint")}><Sparkles size={15} /> <span>{children}</span></div>
}
