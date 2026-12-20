import type { ReactNode } from 'react'
import { MoreHorizontal, RotateCw } from 'lucide-react'
import { ActionMenu, type ActionItem } from '../components/ActionMenu'
import { DownloadSheetButton, type SheetDownload } from '../components/DownloadSheet'
import { FilterChips, FiltersButton, type ListFilters } from '../components/Filters'
import { SearchBox } from '../components/ui'
import { StatusLine } from '../frame/page-frame'
import { useLoadedAt, type LoadedAt } from '../hooks/loaded-at'
import { Button } from './Button'

const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

/** When the page last asked the server, at the end of the status line. */
export function Updated({ at }: { at?: LoadedAt }) {
  const loaded = useLoadedAt(at)
  if (!loaded) return null
  return <StatusLine side="end"><span className="fr-up"><RotateCw size={13} aria-hidden="true" />Updated {time.format(loaded)}</span></StatusLine>
}

/**
 * A page that is one sheet: one line with the tabs on the left and search, filter, download and the rest on the right,
 * then the sheet. The open tab in the header names the page, so the title is only for screen readers. The sheet fills
 * the window and scrolls on its own; low windows scroll as a whole.
 */
export function SheetPage<T>({ title, line, actions, more, notices, tabs, search, filters, download, picked, loadedAt, children }: {
  title: string
  /** One quiet fact about the page. It stands in the status line, or in the place of the tabs when there are none. */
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
  /** Ticked rows: what can be done with all of them takes the place of the tabs, so the sheet does not move. */
  picked?: { count: number; actions: ReactNode; onClear: () => void }
  loadedAt?: LoadedAt
  children: ReactNode
}) {
  const ticked = !!picked?.count
  return <section className="sp" data-sheet-scope data-plain={tabs ? undefined : ''}>
    <h1 className="sr-only">{title}</h1>
    {notices && <div className="sp-notices">{notices}</div>}
    <div className="sp-top">
      {ticked ? <div className="sp-picked" role="group" aria-label="Chosen rows"><b aria-live="polite">{picked.count} selected</b>{picked.actions}<Button kind="quiet" onClick={picked.onClear}>Clear selection</Button></div>
        : tabs ?? <p className="sp-line">{line}</p>}
      <div className="sp-tools">
        {search && <SearchBox slash {...search} />}
        {filters && <FiltersButton filters={filters} />}
        {download && <span className="sp-icon"><DownloadSheetButton {...download} /></span>}
        {!!more?.length && <ActionMenu label={`More for ${title}`} items={more} icon={MoreHorizontal} look="page-menu" />}
        {actions && <span className="sp-main">{actions}</span>}
      </div>
    </div>
    {filters && <FilterChips filters={filters} />}
    <div className="sp-sheet">{children}</div>
    {tabs && line && <StatusLine side="note"><span>{line}</span></StatusLine>}
    <Updated at={loadedAt} />
  </section>
}
