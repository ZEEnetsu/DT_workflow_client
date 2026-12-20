import { useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronsLeft, ChevronsRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { StatusLine } from '../frame/page-frame'
import { Select } from '../ui/Select'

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

/** `selected` cells, when there are several, take the place of the row count. */
export function Pagination({ page, pages, size, total, setPage, setSize, noun = '', selected = 0 }: ReturnType<typeof usePagination<unknown>> & { noun?: string; selected?: number }) {
  const first = total ? (page - 1) * size + 1 : 0
  const last = Math.min(total, page * size)
  const button = 'grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-soft transition-colors hover:enabled:bg-fill hover:enabled:text-ink disabled:cursor-default disabled:opacity-35 max-[640px]:size-10'
  return <StatusLine><nav className="flex min-h-9 flex-wrap items-center gap-x-5 gap-y-1 text-small text-muted" aria-label="Sheet pages">
    <span aria-live="polite">{selected > 1 ? <><b className="font-semibold text-ink">{selected}</b> cells selected</> : <>{first}–{last} of {total}{noun && ` ${noun}`}</>}</span>
    {pages > 1 && <div className="flex items-center gap-0.5">
      <button type="button" className={button} aria-label="First page" disabled={page <= 1} onClick={() => setPage(1)}><ChevronsLeft size={15} /></button>
      <button type="button" className={button} aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
      <span className="min-w-16 px-1 text-center tabular-nums">Page {page} of {pages}</span>
      <button type="button" className={button} aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
      <button type="button" className={button} aria-label="Last page" disabled={page >= pages} onClick={() => setPage(pages)}><ChevronsRight size={15} /></button>
    </div>}
    <label className="flex items-center gap-1.5 max-[640px]:hidden">Rows
      <Select className="min-h-7 cursor-pointer rounded-md border-0 bg-transparent px-1 text-small text-ink hover:bg-fill" aria-label="Rows per page" value={size} onChange={(event) => setSize(Number(event.target.value))}>
        {SIZES.map((count) => <option key={count} value={count}>{count}</option>)}
      </Select>
    </label>
  </nav></StatusLine>
}
