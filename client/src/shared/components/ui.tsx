import { tw } from '../styles/classes'
import { cloneElement, isValidElement, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileText, LoaderCircle, Paperclip, Search, X, Zap, type LucideIcon } from 'lucide-react'
import { attachmentPreviewUrl, attachmentUrl } from '../../lib/storage'
import type { Attachment, Change, Part, Priority, Vendor } from '../../domain/types'
import type { VendorCategory } from '../../domain/vendor-fields'
import { useAuth } from '../../state/auth'
import { PdfViewer } from './PdfViewer'

export function money(value: string | number | undefined) {
  if (value === undefined || value === '') return '—'
  const amount = Number(value)
  // Paise always show two digits (₹1,250.50, not ₹1,250.5); whole rupees show none.
  return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}` : '—'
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

/** A part ordered from one vendor without quotations: the lightning mark the Purchase orders page uses. */
export function DirectOrderBadge({ label = 'Direct order' }: { label?: string }) {
  return <span className={`${tw('status-pill status-purple')} gap-1`}><Zap size={11} aria-hidden="true" />{label}</span>
}

const VENDOR_TYPE_TONES: Record<VendorCategory, 'blue' | 'purple' | 'neutral' | 'green'> = { 'Job work': 'blue', 'Other job work': 'purple', 'Raw material': 'neutral', Hardware: 'green' }
/** A vendor's register types as badges; a dash for vendors saved before types existed. */
export function VendorTypes({ vendor }: { vendor: Pick<Vendor, 'categories'> }) {
  if (!vendor.categories?.length) return <span className={tw('muted-cell')}>—</span>
  return <span className="inline-flex gap-1">{vendor.categories.map((category) => <StatusBadge key={category} tone={VENDOR_TYPE_TONES[category]}>{category}</StatusBadge>)}</span>
}

export interface RecordEvent { id: string; actor: string; role?: string; at: string; reason: string; changes: { field: string; before: unknown; after: unknown }[] }

/** Indeterminate progress: the length of the work is unknown, so the bar sweeps instead of filling. */
export function ProgressRail({ label }: { label: string }) {
  return <span role="progressbar" aria-busy="true" aria-label={label} className={tw('progress-rail')}><span className={tw('progress-rail-bar')} /></span>
}

/** A button icon that turns into a spinner while its action runs. */
export function BusyIcon({ busy, icon: Icon, size = 16 }: { busy: boolean; icon: LucideIcon; size?: number }) {
  return busy ? <LoaderCircle size={size} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" /> : <Icon size={size} aria-hidden="true" className="shrink-0" />
}

export function PageHeading({ eyebrow, title, description, aside }: { eyebrow: string; title: string; description?: string; aside?: React.ReactNode }) {
  const contextLabels: Record<string, string> = {
    DIRECTOR: 'Director',
    VENDORS: 'Vendors',
    PROJECTS: 'Projects',
    WORKSPACE: 'Workspace',
    BATCHES: 'Batches',
    ASSEMBLY: 'Assembly',
    'BUILD BOARD': 'Build board',
    ENGINEERING: 'Engineering',
    QUALITY: 'Quality',
    INSPECTION: 'Inspection',
    DIRECTORY: 'Directory',
    RECEIVE: 'Receive',
    SOURCE: 'Source',
    PLAN: 'Plan',
    REVISIONS: 'Revisions',
    'ALL ACTIVE ORDERS': 'All active orders',
  }
  const context = eyebrow.split('/').map((segment) => {
    const label = segment.trim()
    return contextLabels[label] ?? label.replace(/^MODEL\s+/, 'Model ')
  }).join(' / ')

  return <div className="mb-4 flex items-start justify-between gap-x-6 gap-y-3 px-5 max-[760px]:flex-col max-[640px]:px-3">
    <div className="min-w-0 flex-1">
      <h1 className="m-0 text-title leading-tight font-semibold text-ink [overflow-wrap:anywhere]">{title}</h1>
      <div className="sr-only">{context}</div>
      {description && <p className="mt-1 mb-0 text-body text-muted [overflow-wrap:anywhere]">{description}</p>}
    </div>
    {aside && <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 max-[760px]:justify-start">{aside}</div>}
  </div>
}

/** One number of the page with its name and a short explanation. `animatedPending` marks work that is waiting. */
export function StatCard({ label, value, detail, animatedPending = false }: { icon?: React.ReactNode; label: string; value: string | number; detail: string; tone?: 'blue' | 'amber' | 'green' | 'purple' | 'red'; animatedPending?: boolean }) {
  const pending = animatedPending && Number(value) > 0
  return <div className="min-w-0" data-attention={animatedPending ? (pending ? 'pending' : 'cleared') : undefined}>
    <div className="text-body text-soft"><span>{label}</span></div>
    <div className="flex items-baseline gap-2 text-figure leading-tight font-semibold tabular-nums text-ink">{value}{pending && <i aria-hidden="true" className="size-2 self-center rounded-full bg-todo-solid" />}</div>
    <div className="text-small text-muted">{detail}</div>
  </div>
}

/** `slash`: the / key goes to this search from anywhere on the page, except while typing. */
export function SearchBox({ value, onChange, placeholder = 'Search part no., name or assembly', slash = false }: { value: string; onChange: (value: string) => void; placeholder?: string; slash?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!slash) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || target.closest?.('input, textarea, select, [contenteditable], dialog, [aria-modal="true"], [data-cell]')) return
      event.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [slash])
  return <label className={tw("search-box")}><Search size={16} aria-hidden="true" /><input ref={input} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>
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
  DXF: { kicker: 'DXF file', label: 'DXF' },
  IMAGE: { kicker: 'PART PREVIEW', label: 'Part' },
} as const

/**
 * Full-size view of a drawing, STEP source or picture (a part preview, an inspection photo). Mouse events stop
 * here so they never reach the sheet cell behind. `downloadable={false}` leaves out the Download link.
 */
export function FilePreviewDialog({ attachment, url, stepText = '', binary = false, onClose, downloadable = true, kind: label }: { attachment: Pick<Attachment, 'name' | 'type'>; url: string; stepText?: string; binary?: boolean; onClose: () => void; downloadable?: boolean; kind?: { kicker: string; label: string } }) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    close.current?.focus()
    return () => opener?.focus()
  }, [])
  const kind = label ?? previewKinds[attachment.type]
  return createPortal(<div className={tw("preview-backdrop")} role="presentation" onClick={onClose} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    <div className={tw("preview-dialog")} role="dialog" aria-modal="true" aria-label={`${kind.label} preview: ${attachment.name}`} onClick={(event) => event.stopPropagation()}>
      <div className={tw("preview-header")}><div><span className={tw("section-kicker")}>{kind.kicker}</span><strong title={attachment.name}>{attachment.name}</strong></div><div>{downloadable && <a className={tw("button button-secondary")} href={url} download={attachment.name}><Download size={15} /> Download</a>}<button ref={close} className={tw("icon-button")} type="button" aria-label="Close file preview" onClick={onClose}><X size={18} /></button></div></div>
      {attachment.type === 'PDF' ? <iframe src={url} title={attachment.name} />
        : attachment.type === 'IMAGE' ? <img src={url} alt={`${kind.label} preview: ${attachment.name}`} />
        : <div className={tw("step-preview")}><p>{binary ? 'Binary DXF file. Download and open it in CAD software to inspect the drawing.' : `${attachment.type} source preview · first 64 KB. Download the file to inspect ${attachment.type === 'STEP' ? 'its 3D geometry' : 'the drawing'} in CAD software.`}</p>{!binary && <pre>{stepText}</pre>}</div>}
    </div>
  </div>, document.body)
}

export function AttachmentButton({ attachment, label, onViewed, attention }: { attachment?: Attachment; label?: string; onViewed?: () => void; attention?: boolean }) {
  const { has } = useAuth()
  const [viewOnlyOpen, setViewOnlyOpen] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [stepText, setStepText] = useState('')
  const [binary, setBinary] = useState(false)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!previewUrl?.startsWith('blob:')) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])
  if (!attachment) return <span className={tw("muted-cell")}>Not attached</span>
  return <><button className={`${tw("attachment-link")} ${attention ? 'font-bold' : ''}`} type="button" disabled={loading} onClick={async () => {
    if (attachment.type === 'PDF' && !has('drawings:download')) { setViewOnlyOpen(true); return }
    try {
      setLoading(true)
      const url = await attachmentPreviewUrl(attachment)
      if (attachment.type === 'STEP' || attachment.type === 'DXF') {
        const response = await fetch(url)
        if (!response.ok) throw new Error('This CAD file could not be loaded.')
        const blob = await response.blob()
        const text = await blob.slice(0, 64 * 1024).text()
        const isBinary = attachment.type === 'DXF' && (text.startsWith('AutoCAD Binary DXF') || text.includes('\u0000'))
        setBinary(isBinary)
        setStepText(isBinary ? '' : text)
      }
      setPreviewUrl(url)
    } catch (error) { window.alert(error instanceof Error ? error.message : 'Unable to open this file.') }
    finally { setLoading(false) }
  }} title={attachment.name} data-export-value={attachment.name}>
    {attachment.type === 'PDF' ? <FileText size={15} /> : <Paperclip size={15} />}
    <span>{label ?? (attachment.type === 'PDF' ? 'View PDF' : `${attachment.type} file`)}</span>
  </button>{viewOnlyOpen && <PdfViewer attachment={attachment} onClose={() => setViewOnlyOpen(false)} onViewed={onViewed} />}{previewUrl && <FilePreviewDialog attachment={attachment} url={previewUrl} stepText={stepText} binary={binary} onClose={() => setPreviewUrl(null)} />}</>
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

/**
 * Part picture in a sheet row. A picked file shows before Save all; a click opens the picture full size.
 * `downloadable={false}` leaves the Download link out of the full-size view (roles that only view files).
 */
export function PartPreview({ part, pending, downloadable = true, empty = '—' }: { part: Pick<Part, 'partNo' | 'preview'>; pending?: File; downloadable?: boolean; empty?: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const pendingUrl = useObjectUrl(pending)
  const attachment: Attachment | undefined = pending ? { id: 'pending', name: pending.name, type: 'IMAGE', attachedAt: '' } : part.preview
  const src = pending ? pendingUrl : part.preview ? attachmentUrl(part.preview) : null
  if (!attachment || !src || failed === src) return <span className={tw("muted-cell")} title={failed === src ? 'Preview could not be loaded' : 'No picture'}>{empty}</span>
  return <>
    <button className={tw("part-preview")} type="button" title={`${attachment.name} · click to enlarge`} aria-label={`Enlarge preview of ${part.partNo}`} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={() => setOpen(true)}>
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} data-export-picture={pending ? undefined : attachment.id} />
    </button>
    {open && <FilePreviewDialog attachment={attachment} url={src} downloadable={downloadable} onClose={() => setOpen(false)} />}
  </>
}

