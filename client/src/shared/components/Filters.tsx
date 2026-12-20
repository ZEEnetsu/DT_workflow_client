import { useEffect, useMemo, useRef, useState } from 'react'
import { ListFilter, Search, X } from 'lucide-react'
import { tw } from '../styles/classes'
import { Popup } from '../ui/Popup'

/** One filterable field. A row may carry several values (vendor slots, vendor types, machines). */
export interface FilterField<T> {
  key: string
  label: string
  values: (row: T) => string | readonly string[] | null | undefined
  /** Fixed option order; other values follow alphabetically. */
  order?: readonly string[]
  /** Display text for a stored value, e.g. a vendor name for its code. */
  format?: (value: string) => string
  /** Not offered and not applied, e.g. MFG-only fields on the STD list. */
  hidden?: boolean
}
export interface FilterOption { value: string; label: string; count: number }
export type FilterSelection = Record<string, string[]>

/** Blank and dash values are one "Not set" option. */
export const NOT_SET = ''
const clean = (value: unknown) => {
  const text = String(value ?? '').trim()
  return text === '—' || text === '-' ? NOT_SET : text
}
export function fieldValues<T>(field: FilterField<T>, row: T): string[] {
  const raw = field.values(row)
  const list = (Array.isArray(raw) ? raw : [raw]).map(clean)
  return list.length ? [...new Set(list)] : [NOT_SET]
}

/** A row passes when, for every field with picks, at least one of its values is picked (OR within, AND across). */
export function matchesFilters<T>(fields: readonly FilterField<T>[], selected: FilterSelection, row: T, except?: string) {
  return fields.every((field) => field.hidden || field.key === except || !selected[field.key]?.length || fieldValues(field, row).some((value) => selected[field.key].includes(value)))
}

/** Options per field with counts among rows that pass the other fields' filters. */
export function filterOptions<T>(fields: readonly FilterField<T>[], selected: FilterSelection, rows: readonly T[]) {
  return fields.filter((field) => !field.hidden).map((field) => {
    const counts = new Map<string, number>()
    for (const row of rows) for (const value of fieldValues(field, row)) counts.set(value, (counts.get(value) ?? 0) + (matchesFilters(fields, selected, row, field.key) ? 1 : 0))
    // A picked value stays listed even when no row has it any more.
    for (const value of selected[field.key] ?? []) if (!counts.has(value)) counts.set(value, 0)
    const rank = (value: string) => value === NOT_SET ? Number.MAX_SAFE_INTEGER : field.order?.includes(value) ? field.order.indexOf(value) : (field.order?.length ?? 0)
    const options: FilterOption[] = [...counts].map(([value, count]) => ({ value, count, label: value === NOT_SET ? 'Not set' : field.format?.(value) ?? value }))
      .sort((a, b) => rank(a.value) - rank(b.value) || a.label.localeCompare(b.label))
    return { field, options }
  }).filter((group) => group.options.length > 0)
}

export interface ListFilters<T = unknown> {
  groups: { field: FilterField<T>; options: FilterOption[] }[]
  selected: FilterSelection
  active: number
  toggle: (key: string, value: string) => void
  clear: (key?: string, value?: string) => void
  apply: (rows: readonly T[]) => T[]
}

/** Multi-value filters over `rows` (already narrowed by search). */
export function useListFilters<T>(fields: readonly FilterField<T>[], rows: readonly T[]): ListFilters<T> {
  const [selected, setSelected] = useState<FilterSelection>({})
  const visible = fields.filter((field) => !field.hidden)
  const groups = useMemo(() => filterOptions(fields, selected, rows), [fields, selected, rows])
  const active = visible.reduce((total, field) => total + (selected[field.key]?.length ?? 0), 0)
  return {
    groups, selected, active,
    toggle: (key, value) => setSelected((current) => {
      const picked = current[key] ?? []
      return { ...current, [key]: picked.includes(value) ? picked.filter((item) => item !== value) : [...picked, value] }
    }),
    clear: (key, value) => setSelected((current) => key === undefined ? {} : { ...current, [key]: value === undefined ? [] : (current[key] ?? []).filter((item) => item !== value) }),
    apply: (list) => active ? list.filter((row) => matchesFilters(fields, selected, row)) : [...list],
  }
}

/** "Filter" button with how many are set; its panel lists every field's values as toggles with counts. */
export function FiltersButton<T>({ filters }: { filters: ListFilters<T> }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState<Record<string, string>>({})
  const close = () => { setOpen(false); trigger.current?.focus() }
  useEffect(() => {
    if (!open) return
    // Opened with the mouse, the focus is still outside the panel.
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close() } }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open])
  if (!filters.groups.length) return null
  return <>
    <button ref={trigger} type="button" className={`${tw('button button-secondary toolbar-button')} ui-btn`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
      <ListFilter size={16} aria-hidden="true" />Filter{filters.active > 0 && <b className="ui-count">{filters.active}</b>}
    </button>
    {open && <Popup anchor={trigger.current} align="end" width={300} role="dialog" aria-label="Filters" onClose={() => setOpen(false)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
      <div className="ui-pop-head"><b>Filters</b>{filters.active > 0 && <button type="button" className="ui-msg-act" onClick={() => filters.clear()}>Clear all</button>}<button type="button" className="ui-msg-act ui-pop-done" onClick={close}>Done</button></div>
      <div className="ui-pop-list">{filters.groups.map(({ field, options }) => {
        const search = query[field.key] ?? ''
        const shown = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()))
        return <section key={field.key} aria-label={field.label}>
          <p className="ui-pop-group">{field.label}</p>
          {options.length > 8 && <label className={`${tw('machine-search')} mx-1 mb-1`}><Search size={14} aria-hidden="true" /><input value={search} placeholder={`Search ${field.label.toLowerCase()}`} aria-label={`Search ${field.label.toLowerCase()}`} onChange={(event) => setQuery((current) => ({ ...current, [field.key]: event.target.value }))} /></label>}
          {shown.map((option) => {
            const on = !!filters.selected[field.key]?.includes(option.value)
            return <button key={option.value} type="button" aria-pressed={on} className="ui-opt" onClick={() => filters.toggle(field.key, option.value)}>
              <i className="ui-tick" aria-hidden="true" /><span className="ui-opt-text"><span>{option.label}</span></span><b>{option.count}</b>
            </button>
          })}
        </section>
      })}</div>
    </Popup>}
  </>
}

/** The picked values as removable chips; nothing when no filter is active. */
export function FilterChips<T>({ filters }: { filters: ListFilters<T> }) {
  if (!filters.active) return null
  return <div className={tw('filter-chips')} aria-label="Active filters">
    {filters.groups.flatMap(({ field, options }) => (filters.selected[field.key] ?? []).map((value) => {
      const label = options.find((option) => option.value === value)?.label ?? (value === NOT_SET ? 'Not set' : value)
      return <span key={`${field.key}:${value}`} className={`inline-flex items-center rounded-md bg-fill pl-2 text-small text-ink ${tw('filter-chip')}`}><span className="min-w-0 truncate" title={`${field.label}: ${label}`}>{field.label}: {label}</span><button type="button" aria-label={`Remove ${field.label}: ${label}`} onClick={() => filters.clear(field.key, value)}><X size={12} aria-hidden="true" /></button></span>
    }))}
    <button type="button" className={tw('text-link')} onClick={() => filters.clear()}>Clear all</button>
  </div>
}
