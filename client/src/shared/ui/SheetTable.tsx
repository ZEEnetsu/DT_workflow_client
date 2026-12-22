import { useLayoutEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { I } from './icons'
import { ScrollableTable } from '../components/ScrollableTable'
import { tw } from '../styles/classes'
import { Button } from './Button'
import { Empty, Loading } from './Message'

/**
 * How wide a column is, by what it holds (`data-w` on its heading; the widths are in ui.css). Every column of a sheet
 * has one, and exactly one is `fill`: it takes the room that is left.
 */
export type ColumnWidth =
  | 'tick' | 'part' | 'name' | 'code' | 'num' | 'money' | 'date' | 'date-edit' | 'status' | 'tag' | 'text' | 'file' | 'files' | 'act' | 'fill'
  // Design control's pinned Part no. (with its details button), Preview and Part name.
  | 'code-open' | 'photo' | 'name-pin'
/** Numbers and money stand on the right, their headings too. */
export const alignsRight = (width?: ColumnWidth) => width === 'num' || width === 'money'
/** Vite's development server and the tests; never the built app. */
const developing = !!(import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV
/** The fill column never gets narrower than this; below it the sheet scrolls sideways. */
export const FILL_MIN = 200

/**
 * The one table of every page. `list` is for pages that only show things: taller rows, nothing to type into. What
 * stands there instead of rows (`state`) keeps the headings, so the page never jumps.
 *
 * Every column has a width by kind (`data-w`), so the table needs no width of its own: it is as wide as its columns
 * and the fill column's minimum. A fixed `width` is only for a sheet laid out by its own columns (the route sheet).
 */
export function SheetTable({ list = false, width, state, className = '', children, ref, onMouseOver, ...table }: ComponentProps<'table'> & {
  list?: boolean
  /** Below this the table scrolls sideways in itself. Leave it out: the columns decide. */
  width?: number
  state?: ReactNode
}) {
  const own = useRef<HTMLTableElement | null>(null)
  const join = (element: HTMLTableElement | null) => {
    own.current = element
    if (typeof ref === 'function') ref(element)
    else if (ref) (ref as { current: HTMLTableElement | null }).current = element
  }
  // The columns' widths come from CSS, and change with the screen (pinned columns are narrower on a phone).
  useLayoutEffect(() => {
    const element = own.current
    if (!element || width) return
    if (developing) warnUnsized(element)
    const fit = () => { element.style.minWidth = `${sheetMinWidth(element)}px` }
    fit()
    const phone = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 640px)') : null
    phone?.addEventListener('change', fit)
    return () => phone?.removeEventListener('change', fit)
  })
  return <ScrollableTable>
    <table {...table} ref={join} className={`${tw('data-table')} ui-sheet ${className}`} data-list={list || undefined} style={{ minWidth: width, ...table.style }}
      onMouseOver={(event) => { showClipped(event); onMouseOver?.(event) }}>{children}</table>
    {state}
  </ScrollableTable>
}

/** The sum of the headings' widths, the fill column at its minimum. */
export function sheetMinWidth(table: HTMLTableElement): number {
  const heads = Array.from(table.tHead?.rows[0]?.cells ?? [])
  return heads.reduce((sum, head) => sum + (head.dataset.w === 'fill' ? FILL_MIN : head.offsetWidth), 0)
}

const warned = new WeakSet<HTMLTableElement>()
/** During development: a heading without a width kind, or a sheet without exactly one fill column. */
function warnUnsized(table: HTMLTableElement | null) {
  if (!table || warned.has(table)) return
  const heads = Array.from(table.tHead?.rows[0]?.cells ?? [])
  if (!heads.length) return
  const missing = heads.filter((head) => !head.dataset.w).map((head) => head.textContent?.trim() || '(no title)')
  const fills = heads.filter((head) => head.dataset.w === 'fill').length
  if (!missing.length && fills === 1) return
  warned.add(table)
  console.error(`Sheet ${table.getAttribute('aria-label') ?? ''}: ${missing.length ? `columns without a width kind: ${missing.join(', ')}. ` : ''}${fills === 1 ? '' : `${fills} fill columns, there must be one.`}`)
}

/** A cell whose text was cut off at its column's edge says all of it in a hint while the pointer is on it. */
function showClipped(event: MouseEvent<HTMLTableElement>) {
  const cell = (event.target as Element).closest?.('td')
  if (!cell || cell.title || cell.scrollWidth <= cell.clientWidth + 1) return
  cell.title = (cell.innerText || '').replace(/\s*\n\s*/g, ' · ').trim()
  cell.addEventListener('mouseleave', () => { cell.removeAttribute('title') }, { once: true })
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
    <button type="button" aria-expanded={open} onClick={onToggle}><I.down size={16} aria-hidden="true" /><strong>{name}</strong>{note && <span>{note}</span>}</button>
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
