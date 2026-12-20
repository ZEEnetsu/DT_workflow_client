import { useEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Attachment } from '../../domain/types'
import { Message } from '../ui/Message'
import { Viewer } from '../ui/Viewer'

async function checked(response: Response) {
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'Drawing preview is unavailable. Please try again.')
  }
  return response
}

/** This viewer requests PNG pages only. It never fetches, embeds or downloads the source PDF. */
export function PdfViewer({ attachment, onClose, onViewed }: { attachment: Attachment; onClose: () => void; onViewed?: () => void }) {
  const [pageCount, setPageCount] = useState(0)
  const [page, setPage] = useState(1)
  const [image, setImage] = useState<{ page: number; url: string } | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const viewed = useRef(false)
  const base = `/api/attachments/${encodeURIComponent(attachment.id)}/pages`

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
  return <Viewer name={attachment.name} line={`${attachment.rev ? `Rev ${attachment.rev} · ` : ''}View only`} closeLabel="Close drawing preview" busy={loading} onClose={onClose}
    pages={error && !pageCount ? undefined : { now: page, count: pageCount, go: setPage }}
    picture={!error && !loading && image ? { src: image.url, alt: `${attachment.name}, page ${page}`, onLoad: () => { if (!viewed.current) { viewed.current = true; onViewed?.() } }, onError: () => setError('The drawing page could not be displayed. Please try again.') } : undefined}>
    {error ? <div className="max-w-md p-4"><Message action={{ label: 'Try again', onSelect: () => setRetry((value) => value + 1) }}>{error}</Message></div>
      : <p role="status" className="flex items-center gap-2 text-muted"><LoaderCircle size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Preparing drawing…</p>}
  </Viewer>
}
