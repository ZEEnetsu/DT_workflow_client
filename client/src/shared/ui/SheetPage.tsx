import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { ActionMenu, type ActionItem } from '../components/ActionMenu'
import { DownloadSheetButton, type SheetDownload } from '../components/DownloadSheet'
import { FilterChips, FiltersButton, type ListFilters } from '../components/Filters'
import { SearchBox } from '../components/ui'

/**
 * A page that is one sheet: title and actions, tabs with search and filters, then the sheet. The sheet fills the
 * window and scrolls on its own, so titles, tabs and the status line stay in view. Low windows scroll as a whole.
 */
export function SheetPage<T>({ title, line, actions, more, notices, tabs, search, filters, download, children }: {
  title: string
  /** One quiet line under the title, for a fact that filters nothing. */
  line?: ReactNode
  /** The one main button, and at most one more. */
  actions?: ReactNode
  /** Everything that is not a daily action. */
  more?: ActionItem[]
  notices?: ReactNode
  tabs?: ReactNode
  search?: { value: string; onChange: (value: string) => void; placeholder?: string }
  filters?: ListFilters<T>
  download?: SheetDownload
  children: ReactNode
}) {
  return <section className="sp" data-sheet-scope>
    <header className="sp-head">
      <div className="min-w-0"><h1>{title}</h1>{line && <p>{line}</p>}</div>
      <div className="sp-actions" data-main={actions ? '' : undefined}>
        {actions}
        {download && <span className="sp-icon"><DownloadSheetButton {...download} /></span>}
        {!!more?.length && <ActionMenu label={`More for ${title}`} items={more} icon={MoreHorizontal} look="page-menu" />}
      </div>
    </header>
    {notices && <div className="sp-notices">{notices}</div>}
    {(tabs || search || filters) && <div className="sp-bar">
      {tabs}
      <div className="sp-find">
        {search && <SearchBox slash {...search} />}
        {filters && <span className="sp-icon"><FiltersButton filters={filters} /></span>}
      </div>
    </div>}
    {filters && <FilterChips filters={filters} />}
    <div className="sp-sheet">{children}</div>
  </section>
}
