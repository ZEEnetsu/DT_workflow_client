import { useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { tw } from '../styles/classes'

const SIZES = [25, 50, 100] as const

/** Filter first, then page. A changed scope starts at page one without dropping sheet drafts. */
export function usePagination<T>(items: readonly T[], scope: string, defaultSize = 50) {
  const [selection, setSelection] = useState({ scope, page: 1, size: defaultSize })
  const [exporting, setExporting] = useState(false)
  const size = selection.size
  const pages = Math.max(1, Math.ceil(items.length / size))
  const page = selection.scope === scope ? Math.min(selection.page, pages) : 1
  const setPage = (next: number) => setSelection({ scope, page: Math.max(1, Math.min(next, pages)), size })
  const setSize = (next: number) => setSelection({ scope, page: 1, size: next })
  return {
    rows: exporting ? [...items] : items.slice((page - 1) * size, page * size),
    page, pages, size, total: items.length, setPage, setSize,
    prepareDownload: () => flushSync(() => setExporting(true)),
    finishDownload: () => flushSync(() => setExporting(false)),
  }
}

export function Pagination({ page, pages, size, total, setPage, setSize }: ReturnType<typeof usePagination<unknown>>) {
  const first = total ? (page - 1) * size + 1 : 0
  const last = Math.min(total, page * size)
  const button = 'grid size-8 place-items-center rounded-lg border border-line bg-surface text-ink-soft transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40'
  return <nav className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-small text-muted" aria-label="Sheet pages">
    <span aria-live="polite">{first}–{last} of {total}</span>
    <div className="flex items-center gap-1">
      <button type="button" className={button} aria-label="First page" disabled={page <= 1} onClick={() => setPage(1)}><ChevronsLeft size={15} /></button>
      <button type="button" className={button} aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
      <span className="min-w-16 px-1 text-center tabular-nums">Page {page} of {pages}</span>
      <button type="button" className={button} aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
      <button type="button" className={button} aria-label="Last page" disabled={page >= pages} onClick={() => setPage(pages)}><ChevronsRight size={15} /></button>
    </div>
    <label className="flex items-center gap-2">Rows per page
      <select className={`${tw('button button-secondary')} !min-h-8 !px-2 !py-1 text-small`} aria-label="Rows per page" value={size} onChange={(event) => setSize(Number(event.target.value))}>
        {SIZES.map((count) => <option key={count} value={count}>{count}</option>)}
      </select>
    </label>
  </nav>
}
