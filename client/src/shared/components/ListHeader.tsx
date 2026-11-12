import type { ReactNode } from 'react'
import { tw } from '../styles/classes'
import { DownloadSheetButton, type SheetDownload } from './DownloadSheet'
import { FilterChips, FiltersButton, type ListFilters } from './Filters'

/**
 * The one header every sheet and list uses: title with count and actions, then tabs, search and
 * Filters, then the active filter chips, then the row-count line. `download` adds the Download button that
 * saves the table below as Excel, as shown.
 */
export function ListHeader<T>({ title, count, actions, tabs, search, filters, meta, download }: {
  title: ReactNode; count?: number; actions?: ReactNode; tabs?: ReactNode; search?: ReactNode; filters?: ListFilters<T>; meta?: ReactNode; download?: SheetDownload
}) {
  return <>
    <div className={tw('list-head')}>
      <h2>{title}{count !== undefined && <span className={tw('count-chip')}>{count}</span>}</h2>
      {(actions || download) && <div className={tw('list-head-actions')}>{actions}{download && <DownloadSheetButton {...download} />}</div>}
    </div>
    {(tabs || search || filters) && <div className={tw('list-toolbar')}>
      <div className={tw('toolbar-left')}>{tabs}{search}</div>
      {filters && <FiltersButton filters={filters} />}
    </div>}
    {filters && <FilterChips filters={filters} />}
    {meta && <div className={tw('list-meta')}>{meta}</div>}
  </>
}
