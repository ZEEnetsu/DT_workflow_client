import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, FileText, LoaderCircle, Maximize, RotateCw, ShieldCheck, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { Attachment } from '../../domain/types'

const control = 'inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-surface-soft text-ink transition-colors hover:bg-accent-soft hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:cursor-default disabled:opacity-35'
const zoomClasses = ['h-full w-full object-contain', 'w-[125%] max-w-none', 'w-[150%] max-w-none', 'w-[175%] max-w-none', 'w-[200%] max-w-none']

async function checked(response: Response) {
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'Drawing preview is unavailable. Please try again.')
  }
  return response
}

/** This viewer requests PNG pages only. It never fetches, embeds or downloads the source PDF. */
export function PdfViewer({ attachment, onClose, onViewed }: { attachment: Attachment; onClose: () => void; onViewed?: () => void }) {
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const [pageCount, setPageCount] = useState(0)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(0)
  const [image, setImage] = useState<{ page: number; url: string } | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const viewed = useRef(false)
  const base = `/api/attachments/${encodeURIComponent(attachment.id)}/pages`

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    close.current?.focus()
    return () => { document.body.style.overflow = overflow; opener?.focus() }
  }, [])

  useEffect(() => {
    const abort = new AbortController()
    setPageCount(0); setPage(1); setImage(null); setError('')
    fetch(base, { credentials: 'same-origin', cache: 'no-store', signal: abort.signal }).then(checked).then((response) => response.json()).then((info: { pageCount: number }) => {
      if (!Number.isInteger(info.pageCount) || info.pageCount < 1 || info.pageCount > 40) throw new Error('Invalid drawing preview.')
      if (!abort.signal.aborted) setPageCount(info.pageCount)
    }).catch((reason: unknown) => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : 'Drawing preview is unavailable.') })
    return () => abort.abort()
  }, [base, retry])

  useEffect(() => {
    if (!pageCount) return
    const abort = new AbortController()
    let url: string | undefined
    setImage(null); setError('')
    fetch(`${base}/${page}`, { credentials: 'same-origin', cache: 'no-store', signal: abort.signal }).then(checked).then(async (response) => {
      if (!response.headers.get('content-type')?.startsWith('image/png')) throw new Error('Invalid drawing preview.')
      const blob = await response.blob()
      if (abort.signal.aborted) return
      url = URL.createObjectURL(blob)
      setImage({ page, url })
    }).catch((reason: unknown) => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : 'Drawing preview is unavailable.') })
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url) }
  }, [base, page, pageCount])

  const loading = !error && (!pageCount || image?.page !== page)
  return createPortal(<div className="fixed inset-0 z-[100] grid place-items-center bg-[#0c1019bd] p-3 sm:p-6" onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={onClose}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="pdf-viewer-title" className="flex h-[90dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-surface text-ink shadow-[var(--float)]" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      event.stopPropagation()
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      if (event.key === 'Tab') {
        const controls = [...dialog.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const first = controls[0], last = controls.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }}>
      <header className="flex items-center gap-3 border-b border-line p-4 sm:px-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink"><FileText size={19} /></span>
        <div className="min-w-0 flex-1"><p className="text-small font-extrabold text-muted">DRAWING PREVIEW</p><h2 id="pdf-viewer-title" className="truncate text-body font-bold" title={attachment.name}>{attachment.name}</h2></div>
        <span className="hidden items-center gap-1.5 rounded-full bg-positive-soft px-3 py-1.5 text-small font-semibold text-positive-ink sm:inline-flex"><ShieldCheck size={14} /> View only</span>
        <button ref={close} type="button" className={control} aria-label="Close drawing preview" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2.5 sm:px-5">
        <div className="flex items-center gap-2"><button className={control} type="button" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => { setZoom(0); setPage((value) => value - 1) }}><ChevronLeft size={17} /></button><span className="min-w-[85px] text-center text-small font-semibold" aria-live="polite">{pageCount ? `Page ${page} of ${pageCount}` : 'Loading…'}</span><button className={control} type="button" aria-label="Next page" disabled={!pageCount || page >= pageCount || loading} onClick={() => { setZoom(0); setPage((value) => value + 1) }}><ChevronRight size={17} /></button></div>
        <div className="flex items-center gap-1"><button className={control} type="button" aria-label="Zoom out" disabled={zoom === 0 || !image} onClick={() => setZoom((value) => value - 1)}><ZoomOut size={16} /></button><span className="w-11 text-center text-small text-muted">{zoom === 0 ? 'Fit' : `${100 + zoom * 25}%`}</span><button className={control} type="button" aria-label="Zoom in" disabled={zoom === 4 || !image} onClick={() => setZoom((value) => value + 1)}><ZoomIn size={16} /></button><button className={control} type="button" aria-label="Fit drawing" disabled={!image || zoom === 0} onClick={() => setZoom(0)}><Maximize size={15} /></button></div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-surface-soft p-3 sm:p-5" aria-busy={loading}>
        {error ? <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 text-center"><FileText size={30} className="text-muted" /><p className="max-w-sm text-body text-ink-soft">{error}</p><button type="button" className="inline-flex items-center gap-2 rounded-lg bg-accent-soft px-4 py-2 text-small font-bold text-accent-ink" onClick={() => setRetry((value) => value + 1)}><RotateCw size={14} /> Try again</button></div>
          : loading ? <div role="status" className="flex h-full items-center justify-center gap-2 text-body text-muted"><LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" /> Preparing drawing…</div>
          : image && <img className={zoomClasses[zoom]} src={image.url} alt={`${attachment.name}, page ${page}`} draggable={false} onLoad={() => { if (!viewed.current) { viewed.current = true; onViewed?.() } }} onError={() => setError('The drawing page could not be displayed. Please try again.')} />}
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-small text-muted sm:px-5"><ShieldCheck size={13} className="shrink-0 text-positive-ink" /><span>View only · Original PDF access is restricted.</span></footer>
    </div>
  </div>, document.body)
}
