import type { ReactNode } from 'react'
import { DownloadSheetButton, type SheetDownload } from './DownloadSheet'
import { FilterChips, FiltersButton, type ListFilters } from './Filters'

/**
 * The line above a list that shares its page with other things: its tabs, or its name, on the left; search, filter,
 * download and actions on the right. A page that is one sheet uses `SheetPage`, which looks the same.
 */
export function ListHeader<T>({ title, count, actions, tabs, search, filters, meta, download }: {
  title: ReactNode; count?: number; actions?: ReactNode; tabs?: ReactNode; search?: ReactNode; filters?: ListFilters<T>; meta?: ReactNode; download?: SheetDownload
}) {
  return <div className="sp-list">
    <div className="sp-top">
      <h2 className={tabs ? 'sr-only' : 'sp-title'}>{title}{count !== undefined && <span>{count}</span>}</h2>
      {tabs}
      <div className="sp-tools">
        {search}
        {filters && <FiltersButton filters={filters} />}
        {download && <span className="sp-icon"><DownloadSheetButton {...download} /></span>}
        {actions && <span className="sp-main">{actions}</span>}
      </div>
    </div>
    {filters && <FilterChips filters={filters} />}
    {meta && <div className="sp-meta">{meta}</div>}
  </div>
}
