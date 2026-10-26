import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Search, SlidersHorizontal, X } from 'lucide-react'
import { scrollbar, tw } from '../styles/classes'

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

const GAP = 8
const EDGE = 12

/** "Filters" button; its panel lists every field's values as toggles with counts. */
export function FiltersButton<T>({ filters }: { filters: ListFilters<T> }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null)
  const [query, setQuery] = useState<Record<string, string>>({})

  // Right-aligned under the button (above it when there is more room there), inside the window;
  // it follows the button while the page scrolls.
  const measure = () => {
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    if (rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return }
    const width = Math.min(320, window.innerWidth - EDGE * 2)
    const left = Math.min(Math.max(EDGE, rect.right - width), window.innerWidth - width - EDGE)
    const below = window.innerHeight - rect.bottom - GAP - EDGE
    const above = rect.top - GAP - EDGE
    setPlace(below >= 360 || below >= above
      ? { left, top: rect.bottom + GAP, maxHeight: below }
      : { left, bottom: window.innerHeight - rect.top + GAP, maxHeight: above })
  }
  useLayoutEffect(() => { if (open) measure() }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    const follow = (event: Event) => { if (!panel.current?.contains(event.target as Node)) measure() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', measure)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', measure)
    }
  }, [open])

  if (!filters.groups.length) return null
  return <>
    <button ref={trigger} type="button" className={tw('button button-secondary toolbar-button')} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
      <SlidersHorizontal size={15} aria-hidden="true" />Filters{filters.active > 0 && <span className={tw('count-chip')}>{filters.active}</span>}
    </button>
    {open && place && createPortal(<div ref={panel} role="dialog" aria-label="Filters" className={tw('filter-panel')} style={{ left: place.left, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight }}>
      <div className="flex items-center justify-between gap-3 px-2.5 pt-1.5 pb-2"><strong className="text-xs">Filters</strong>{filters.active > 0 && <button type="button" className={tw('text-link')} onClick={() => filters.clear()}>Clear all</button>}</div>
      <div className="my-1 h-px shrink-0 bg-line-soft" />
      <div className={`min-h-0 overflow-y-auto ${scrollbar}`}>{filters.groups.map(({ field, options }) => {
        const search = query[field.key] ?? ''
        const shown = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()))
        return <section key={field.key} aria-label={field.label} className="pb-1">
          <p className={`${tw('section-kicker')} px-2.5 pt-2 pb-1`}>{field.label.toUpperCase()}</p>
          {options.length > 8 && <label className={`${tw('machine-search')} mx-1 mb-1`}><Search size={14} aria-hidden="true" /><input value={search} placeholder={`Search ${field.label.toLowerCase()}`} aria-label={`Search ${field.label.toLowerCase()}`} onChange={(event) => setQuery((current) => ({ ...current, [field.key]: event.target.value }))} /></label>}
          {shown.map((option) => {
            const on = !!filters.selected[field.key]?.includes(option.value)
            return <button key={option.value} type="button" aria-pressed={on} className={`${tw(`dropdown-option ${on ? 'dropdown-option-selected' : ''}`)} w-full border-0 bg-transparent text-left hover:bg-surface-hover`} onClick={() => filters.toggle(field.key, option.value)}>
              <span className="min-w-0 truncate">{option.label}</span>
              <span className="flex shrink-0 items-center gap-2"><small className="text-[11px] font-semibold text-muted">{option.count}</small>{on ? <Check size={14} aria-hidden="true" /> : <span className="size-3.5" aria-hidden="true" />}</span>
            </button>
          })}
        </section>
      })}</div>
    </div>, document.body)}
  </>
}

/** The picked values as removable chips; nothing when no filter is active. */
export function FilterChips<T>({ filters }: { filters: ListFilters<T> }) {
  if (!filters.active) return null
  return <div className={tw('filter-chips')} aria-label="Active filters">
    {filters.groups.flatMap(({ field, options }) => (filters.selected[field.key] ?? []).map((value) => {
      const label = options.find((option) => option.value === value)?.label ?? (value === NOT_SET ? 'Not set' : value)
      return <span key={`${field.key}:${value}`} className={`${tw('status-pill status-blue')} ${tw('filter-chip')}`}><span className="min-w-0 truncate" title={`${field.label}: ${label}`}>{field.label}: {label}</span><button type="button" aria-label={`Remove ${field.label}: ${label}`} onClick={() => filters.clear(field.key, value)}><X size={12} aria-hidden="true" /></button></span>
    }))}
    <button type="button" className={tw('text-link')} onClick={() => filters.clear()}>Clear all</button>
  </div>
}
