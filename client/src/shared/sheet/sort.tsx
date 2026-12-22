import { useState, type ReactNode } from 'react'
import { I } from '../ui/icons'
import { ActionMenu, type ActionItem } from '../components/ActionMenu'
import { alignsRight, type ColumnWidth } from '../ui/SheetTable'

type SortValue = string | number | null | undefined
/** How one column sorts: by its value, or by the place of the value in a fixed order. */
export interface SortColumn<T> { value: (row: T) => SortValue; order?: readonly string[] }
export interface HeadSort {
  by: { key: string; down: boolean } | null
  /** Up, then down, then back to the normal order. */
  cycle: (key: string) => void
  set: (key: string, down: boolean | null) => void
}
export interface SheetSort<T> extends HeadSort { apply: (rows: readonly T[]) => T[] }

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const empty = (value: SortValue) => value === null || value === undefined || value === '' || value === '—'

/** Rows in the order of one column. Equal rows keep their place, and rows without a value come last both ways. */
export function sortRows<T>(rows: readonly T[], column: SortColumn<T>, down: boolean): T[] {
  const rank = (value: SortValue): SortValue => {
    if (!column.order || empty(value)) return value
    const at = column.order.indexOf(String(value))
    return at < 0 ? column.order.length : at
  }
  return rows.map((row) => ({ row, value: rank(column.value(row)) })).sort((a, b) => {
    if (empty(a.value) || empty(b.value)) return Number(empty(a.value)) - Number(empty(b.value))
    const difference = typeof a.value === 'number' && typeof b.value === 'number' ? a.value - b.value : collator.compare(String(a.value), String(b.value))
    return down ? -difference : difference
  }).map(({ row }) => row)
}

export function useSheetSort<T>(columns: Record<string, SortColumn<T>>): SheetSort<T> {
  const [by, setBy] = useState<HeadSort['by']>(null)
  const column = by ? columns[by.key] : undefined
  return {
    by,
    cycle: (key) => setBy((current) => current?.key !== key ? { key, down: false } : current.down ? null : { key, down: true }),
    set: (key, down) => setBy(down === null ? null : { key, down }),
    apply: (rows) => by && column ? sortRows(rows, column, by.down) : [...rows],
  }
}

/**
 * A column heading: a press sorts. `onSelectColumn` adds the small menu of a column that can be edited. On a column of
 * numbers the label stands on the right, where the numbers end: the arrow and the menu go before it.
 */
export function SortHead({ sort, name, label, className = '', w, onSelectColumn, columns, rowSpan, colSpan }: {
  sort: HeadSort
  name: string
  label: ReactNode
  className?: string
  /** How wide the column is, by what it holds. */
  w?: ColumnWidth
  onSelectColumn?: () => void
  /** Excel columns of a merged cell, see sheet-export. */
  columns?: readonly string[]
  rowSpan?: number
  colSpan?: number
}) {
  const on = sort.by?.key === name ? sort.by : null
  const Arrow = on?.down ? I.sortDown : I.sort
  const text = typeof label === 'string' ? label : name
  const items: ActionItem[] = [
    { label: 'Sort up', icon: I.sort, onSelect: () => sort.set(name, false) },
    { label: 'Sort down', icon: I.sortDown, onSelect: () => sort.set(name, true) },
    ...(on ? [{ label: 'Back to the normal order', icon: I.back, onSelect: () => sort.set(name, null) }] : []),
    ...(onSelectColumn ? [{ label: 'Select the whole column', icon: I.columns, onSelect: onSelectColumn }] : []),
  ]
  return <th rowSpan={rowSpan} colSpan={colSpan} className={`${className}${alignsRight(w) ? ' ui-num' : ''}`.trim() || undefined} data-w={w} aria-sort={on ? on.down ? 'descending' : 'ascending' : undefined} data-export-columns={columns?.join('|')}>
    <span className="ui-head">
      <button type="button" className="ui-sort" data-on={on ? '' : undefined} onClick={() => sort.cycle(name)}>{label}{on && <Arrow size={14} aria-hidden="true" />}</button>
      {onSelectColumn && <ActionMenu label={`${text}: sort or select the column`} items={items} icon={I.down} look="head-menu" />}
    </span>
  </th>
}
