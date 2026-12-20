import { useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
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
    /** The Excel file is being read from the table: every row has to be in it. */
    exporting,
    prepareDownload: () => flushSync(() => setExporting(true)),
    finishDownload: () => flushSync(() => setExporting(false)),
  }
}

/** The page numbers to show: all of them, or the first, the last and those around the current one. */
export function pageNumbers(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1)
  const near = new Set([1, pages, page - 1, page, page + 1, ...(page <= 3 ? [2, 3, 4] : []), ...(page >= pages - 2 ? [pages - 1, pages - 2, pages - 3] : [])])
  const shown = [...near].filter((item) => item >= 1 && item <= pages).sort((a, b) => a - b)
  return shown.flatMap((item, index) => index && item - shown[index - 1] > 1 ? ['gap' as const, item] : [item])
}

/** Several chosen cells take the place of the row count, with one choice for all of them. */
export interface CellSelection { count: number; choose?: { label: string; onSelect: () => void }; onClear: () => void }

/** The line below a sheet: which rows are shown, how many on a page, and the pages. */
export function Pagination({ page, pages, size, total, setPage, setSize, noun = 'rows', selection }: Omit<ReturnType<typeof usePagination<unknown>>, 'exporting'> & { noun?: string; selection?: CellSelection }) {
  const first = total ? (page - 1) * size + 1 : 0
  const last = Math.min(total, page * size)
  const several = selection && selection.count > 1
  return <StatusLine><nav className="ui-foot" aria-label="Sheet pages">
    {several ? <div className="ui-foot-pick"><span aria-live="polite"><b>{selection.count}</b> cells selected</span>
      {selection.choose && <button type="button" onClick={selection.choose.onSelect}>{selection.choose.label}</button>}
      <button type="button" onClick={selection.onClear}>Clear</button>
    </div> : <span aria-live="polite">{total > 0 && `${first} to ${last} of `}{total} {total === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun}</span>}
    <label className="ui-foot-size">Rows
      <Select aria-label="Rows per page" value={size} onChange={(event) => setSize(Number(event.target.value))}>
        {SIZES.map((count) => <option key={count} value={count}>{count}</option>)}
      </Select>
    </label>
    {pages > 1 && <div className="ui-foot-pages">
      <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={15} aria-hidden="true" /></button>
      {pageNumbers(page, pages).map((item, index) => item === 'gap' ? <i key={`gap-${index}`} aria-hidden="true">…</i>
        : <button key={item} type="button" aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined} onClick={() => setPage(item)}>{item}</button>)}
      <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={15} aria-hidden="true" /></button>
    </div>}
  </nav></StatusLine>
}
