import { useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { ScrollableTable } from '../components/ScrollableTable'
import { tw } from '../styles/classes'
import { Button } from './Button'
import { Empty, Loading } from './Message'

/**
 * The one table of every page. `list` is for pages that only show things: taller rows, nothing to type into. What
 * stands there instead of rows (`state`) keeps the headings, so the page never jumps.
 */
export function SheetTable({ list = false, width, state, className = '', children, ...table }: ComponentProps<'table'> & {
  list?: boolean
  /** Below this the table scrolls sideways in itself. */
  width?: number
  state?: ReactNode
}) {
  return <ScrollableTable>
    <table {...table} className={`${tw('data-table')} ui-sheet ${className}`} data-list={list || undefined} style={{ minWidth: width, ...table.style }}>{children}</table>
    {state}
  </ScrollableTable>
}

/** Why there are no rows: still loading, failed, nothing matches the search and filters, or nothing there yet. */
export function SheetState({ loading, error, onRetry, filtered, onShowAll, noun = 'rows', title, children }: {
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  /** The search, a tab or a filter hides what is there. */
  filtered?: boolean
  onShowAll?: () => void
  /** What the rows are, e.g. parts. */
  noun?: string
  /** Nothing there yet, in words. */
  title: ReactNode
  children?: ReactNode
}) {
  if (error) return <Empty title="Could not load this page" action={onRetry && <Button onClick={onRetry}>Try again</Button>}>{error}</Empty>
  if (loading) return <Loading label={`Loading ${noun}…`} rows={8} />
  if (filtered) return <Empty art="search" title={`No ${noun} match`} action={onShowAll && <Button onClick={onShowAll}>{`Show all ${noun}`}</Button>}>Change the search, the tab or the filters to see more.</Empty>
  return <Empty title={title}>{children}</Empty>
}

/** The heading of rows that belong together. A press folds them. */
export function GroupRow({ name, note, columns, open, onToggle, exportAs, children }: {
  name: ReactNode
  /** Quiet, beside the name: the number and how many rows. */
  note?: ReactNode
  columns: number
  open: boolean
  onToggle: () => void
  /** The row's text in the Excel file, when it must read as it did before. */
  exportAs?: string
  /** Beside the button, e.g. a status or an action. */
  children?: ReactNode
}) {
  return <tr className="ui-group-row"><td colSpan={columns} data-export-value={exportAs}><span>
    <button type="button" aria-expanded={open} onClick={onToggle}><ChevronDown size={16} aria-hidden="true" /><strong>{name}</strong>{note && <span>{note}</span>}</button>
    {children}
  </span></td></tr>
}

/** Which groups are folded. `all` shows every row for as long as it is true: the Excel file reads the table on screen. */
export function useFolds(all = false) {
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const change = (key: string, fold: boolean) => setShut((current) => {
    if (current.has(key) === fold) return current
    const next = new Set(current)
    if (fold) next.add(key); else next.delete(key)
    return next
  })
  return {
    isOpen: (key: string) => all || !shut.has(key),
    toggle: (key: string) => change(key, !shut.has(key)),
    open: (key: string) => change(key, false),
  }
}
