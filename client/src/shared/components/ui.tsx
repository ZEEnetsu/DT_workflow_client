import { tw } from '../styles/classes'
import { cloneElement, isValidElement, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock3, Download, FileText, History, LoaderCircle, Paperclip, Search, Sparkles, X, type LucideIcon } from 'lucide-react'
import { activityForPart } from '../../domain/model'
import { attachmentPreviewUrl, attachmentUrl } from '../../lib/storage'
import type { AppState, Attachment, Change, EmailLog, Part, Priority, Vendor } from '../../domain/types'
import type { VendorCategory } from '../../domain/vendor-fields'
import { useAuth } from '../../state/auth'
import { PdfViewer } from './PdfViewer'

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
  return changes.some((change) => change.note) ? 'Reasons given per cell' : 'Initial entry or workflow progress · no reason required'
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

const VENDOR_TYPE_TONES: Record<VendorCategory, 'blue' | 'purple' | 'neutral' | 'green'> = { 'Job work': 'blue', 'Other job work': 'purple', 'Raw material': 'neutral', Hardware: 'green' }
/** A vendor's register types as badges; a dash for vendors saved before types existed. */
export function VendorTypes({ vendor }: { vendor: Pick<Vendor, 'categories'> }) {
  if (!vendor.categories?.length) return <span className={tw('muted-cell')}>—</span>
  return <span className="inline-flex gap-1">{vendor.categories.map((category) => <StatusBadge key={category} tone={VENDOR_TYPE_TONES[category]}>{category}</StatusBadge>)}</span>
}

export interface RecordEvent { id: string; actor: string; role?: string; at: string; reason: string; changes: { field: string; before: unknown; after: unknown }[] }

/** Change log for a directory record (vendor, machinist): what changed, who changed it, in which role, and when. */
export function RecordHistory({ events, labels, empty }: { events: RecordEvent[]; labels: Record<string, string>; empty: string }) {
  const shown = (value: unknown) => value === null || value === undefined || value === '' ? '—' : String(value)
  if (!events.length) return <p className="text-sm text-muted">{empty}</p>
  return <ol className="space-y-4">{events.map((event) => <li className="border-b border-line-soft pb-4 last:border-0 last:pb-0" key={event.id}>
    <p className="text-sm font-semibold text-ink">{event.reason}</p>
    <p className="mt-1 text-xs text-muted">{event.actor}{event.role ? ` · ${event.role}` : ''} · {shortDateTime(event.at)}</p>
    <dl className="mt-3 space-y-1.5 text-sm">{event.changes.map((change) => <div key={change.field} className="flex flex-wrap gap-x-2"><dt className="font-semibold text-ink-soft">{labels[change.field] ?? change.field}</dt><dd className="wrap-break-word text-muted">{change.before === null || change.before === undefined ? shown(change.after) : `${shown(change.before)} → ${shown(change.after)}`}</dd></div>)}</dl>
  </li>)}</ol>
}

/** Indeterminate progress: the length of the work is unknown, so the bar sweeps instead of filling. */
export function ProgressRail({ label }: { label: string }) {
  return <span role="progressbar" aria-busy="true" aria-label={label} className={tw('progress-rail')}><span className={tw('progress-rail-bar')} /></span>
}

/** A button icon that turns into a spinner while its action runs. */
export function BusyIcon({ busy, icon: Icon, size = 16 }: { busy: boolean; icon: LucideIcon; size?: number }) {
  return busy ? <LoaderCircle size={size} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" /> : <Icon size={size} aria-hidden="true" className="shrink-0" />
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
    {animatedPending && <span className={tw("stat-liquid")} aria-hidden="true"><span className={tw("liquid-blob-a")} /><span className={tw("liquid-blob-b")} /><span className={tw("liquid-blob-c")} /></span>}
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

const previewKinds = {
  PDF: { kicker: 'DRAWING PREVIEW', label: 'Drawing' },
  STEP: { kicker: 'STEP FILE', label: 'STEP' },
  IMAGE: { kicker: 'PART PREVIEW', label: 'Part' },
} as const

/** Full-size view of a drawing, STEP source or part picture. Mouse events stop here so they never reach the sheet cell behind. */
function FilePreviewDialog({ attachment, url, stepText = '', onClose }: { attachment: Attachment; url: string; stepText?: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const kind = previewKinds[attachment.type]
  return createPortal(<div className={tw("preview-backdrop")} role="presentation" onClick={onClose} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    <div className={tw("preview-dialog")} role="dialog" aria-modal="true" aria-label={`${kind.label} preview: ${attachment.name}`} onClick={(event) => event.stopPropagation()}>
      <div className={tw("preview-header")}><div><span className={tw("section-kicker")}>{kind.kicker}</span><strong>{attachment.name}</strong></div><div><a className={tw("button button-secondary")} href={url} download={attachment.name}><Download size={15} /> Download</a><button className={tw("icon-button")} type="button" aria-label="Close file preview" onClick={onClose}><X size={18} /></button></div></div>
      {attachment.type === 'PDF' ? <iframe src={url} title={attachment.name} />
        : attachment.type === 'IMAGE' ? <img src={url} alt={`${attachment.name} part preview`} />
        : <div className={tw("step-preview")}><p>STEP source preview · first 64 KB. Download the file to inspect its 3D geometry in CAD software.</p><pre>{stepText}</pre></div>}
    </div>
  </div>, document.body)
}

export function AttachmentButton({ attachment, label }: { attachment?: Attachment; label?: string }) {
  const { has } = useAuth()
  const [viewOnlyOpen, setViewOnlyOpen] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [stepText, setStepText] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!previewUrl?.startsWith('blob:')) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])
  if (!attachment) return <span className={tw("muted-cell")}>Not attached</span>
  return <><button className={tw("attachment-link")} type="button" disabled={loading} onClick={async () => {
    if (attachment.type === 'PDF' && !has('drawings:download')) { setViewOnlyOpen(true); return }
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
  </button>{viewOnlyOpen && <PdfViewer attachment={attachment} onClose={() => setViewOnlyOpen(false)} />}{previewUrl && <FilePreviewDialog attachment={attachment} url={previewUrl} stepText={stepText} onClose={() => setPreviewUrl(null)} />}</>
}

/** Object URL for a picked file, revoked when the file changes or the component unmounts. */
function useObjectUrl(file?: File) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) { setUrl(null); return }
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return url
}

/** Part picture in a sheet row. A picked file shows before Save all; a click opens the picture full size. */
export function PartPreview({ part, pending }: { part: Part; pending?: File }) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const pendingUrl = useObjectUrl(pending)
  const attachment: Attachment | undefined = pending ? { id: 'pending', name: pending.name, type: 'IMAGE', attachedAt: '' } : part.preview
  const src = pending ? pendingUrl : part.preview ? attachmentUrl(part.preview) : null
  if (!attachment || !src || failed === src) return <span className={tw("muted-cell")} title={failed === src ? 'Preview could not be loaded' : undefined}>—</span>
  return <>
    <button className={tw("part-preview")} type="button" title={`${attachment.name} · click to enlarge`} aria-label={`Enlarge preview of ${part.partNo}`} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={() => setOpen(true)}>
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} />
    </button>
    {open && <FilePreviewDialog attachment={attachment} url={src} onClose={() => setOpen(false)} />}
  </>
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

const deliveryNote = {
  simulated: 'Simulated sent · no external delivery.', google: 'Delivered through Gmail', preview: 'Preview only: saved in server/outbox, not delivered', sample: 'Sample record: no email was sent' }

/** Body of one email record: recipient, drawing links, and whether it was really delivered. */
export function EmailRecordDetail({ email }: { email: EmailLog }) {
  return <div className={tw("email-detail")}>
    <b>{email.subject}</b>
    {email.poNumber && <small>Purchase order: {email.poNumber}</small>}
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
