import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowRight, Check, ChevronDown, Search } from 'lucide-react'
import { BATCH_LIMIT, batchLine, pickerBatches } from '../../domain/batches'
import type { Batch } from '../../domain/types'
import { tw } from '../styles/classes'

/** One batch on one line: `3-BPM5069 │ 5069 │ Bearing Press Machine ×3`. */
export function BatchLine({ batch }: { batch: Batch }) {
  const line = batchLine(batch)
  return <span className={tw('batch-line')} title={line.text}>
    <b className={tw('batch-serial')}>{line.serial}</b><i className={tw('batch-sep')} aria-hidden="true">│</i>
    <span className={tw('batch-model batch-wide-only')}>{line.model}</span><i className={tw('batch-sep batch-wide-only')} aria-hidden="true">│</i>
    <strong className={tw('batch-name')}>{line.name}</strong>
    <span className={tw('batch-count')} aria-label={`${line.count} ${line.count === 1 ? 'machine' : 'machines'}`}>×{line.count}</span>
  </span>
}

/** Under the line: the order number, who it is for, and the status when it is not Active. */
function BatchMeta({ batch }: { batch: Batch }) {
  const line = batchLine(batch)
  return <small className={tw('batch-meta')}>
    <span>Order #{line.orderNo}</span>
    {batch.internal ? <span className={tw('batch-internal')}>Internal</span> : batch.company && <span>· {batch.company}</span>}
    {batch.status !== 'Active' && <span className={batch.status === 'On hold' ? 'text-warning-ink' : undefined}>· {batch.status}</span>}
  </small>
}

/**
 * The batch dropdown every page shares (PPC top bar, Quality, Assembly): the button shows the selected batch's
 * line; the list shows the 10 newest batches, or the first matches of a search across every serial, model and
 * name, and ends with "View all batches". `pinned` keeps an option such as "All orders" on top; `badge` fills the
 * right-hand slot of each option (work waiting, free kits, search matches).
 */
export function BatchPicker({ batches, selected, onSelect, variant = 'top', pinned, badge, dim }: {
  batches: readonly Batch[]
  selected: string
  onSelect: (code: string) => void
  variant?: 'top' | 'bar'
  pinned?: { code: string; label: string; detail: string; badge?: ReactNode }
  badge?: (batch: Batch) => ReactNode
  dim?: (batch: Batch) => boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const current = batches.find((batch) => batch.code === selected)
  const showPinned = pinned && (selected === pinned.code || !current) ? pinned : undefined
  const { items, more } = pickerBatches(batches, query, selected)
  const text = query.trim()
  const pinnedShown = pinned && (!text || pinned.label.toLowerCase().includes(text.toLowerCase()))
  const back = `${location.pathname}${location.search}`

  const close = (focusTrigger: boolean) => { setOpen(false); setQuery(''); if (focusTrigger) trigger.current?.focus() }
  const pick = (code: string) => { onSelect(code); close(true) }

  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) close(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  // ↓ from the search goes into the list, ↑/↓ move through it, Enter in the search takes the first batch.
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-option]')]
    const index = options.indexOf(event.target as HTMLButtonElement)
    const focus = (next: number) => { event.preventDefault(); if (next < 0) search.current?.focus(); else options[Math.min(next, options.length - 1)]?.focus() }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === 'ArrowDown') focus(index + 1)
    else if (event.key === 'ArrowUp') focus(index - 1)
    else if (event.key === 'Enter' && event.target === search.current && options[0]) { event.preventDefault(); options[0].click() }
  }

  const label = showPinned ? showPinned.label : current ? batchLine(current).text : 'No batch'
  return <div className={tw(variant === 'top' ? 'batch-picker-top' : 'batch-picker-bar')} ref={root}>
    <button ref={trigger} type="button" className={tw(`batch-trigger ${variant === 'top' ? 'batch-trigger-top' : 'batch-trigger-bar'}`)} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`Batch: ${label}. Change batch`} onClick={() => open ? close(false) : setOpen(true)}>
      {showPinned ? <span className={tw('batch-current')}><span className={tw('batch-line')}><b className={tw('batch-all')}>ALL</b><strong className={tw('batch-name')}>{showPinned.label}</strong></span><small className={tw('batch-meta')}><span>{showPinned.detail}</span></small></span>
        : current ? <span className={tw('batch-current')}><BatchLine batch={current} /><BatchMeta batch={current} /></span>
        : <span className={tw('batch-current')}><strong className={tw('batch-name')}>No batch</strong></span>}
      <ChevronDown size={17} aria-hidden="true" />
    </button>
    {open && <div className={tw('batch-menu')} role="dialog" aria-label="Choose a batch" onKeyDown={onMenuKey}>
      <label className={tw('machine-search')}><Search size={15} aria-hidden="true" /><input ref={search} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search serial, model or name" aria-label="Search batches" /></label>
      <div className={tw('batch-list')}>
        {pinned && pinnedShown && <button type="button" data-option className={tw('batch-option')} aria-current={selected === pinned.code ? 'true' : undefined} onClick={() => pick(pinned.code)}>
          <span className={tw('batch-current')}><span className={tw('batch-line')}><b className={tw('batch-all')}>ALL</b><strong className={tw('batch-name')}>{pinned.label}</strong></span><small className={tw('batch-meta')}><span>{pinned.detail}</span></small></span>
          {pinned.badge ?? <span aria-hidden="true" />}
          {selected === pinned.code ? <Check size={16} aria-hidden="true" /> : <span aria-hidden="true" />}
        </button>}
        {items.map((batch) => <button key={batch.code} type="button" data-option className={tw('batch-option')} aria-current={batch.code === selected ? 'true' : undefined} data-dim={dim?.(batch) || undefined} onClick={() => pick(batch.code)}>
          <span className={tw('batch-current')}><BatchLine batch={batch} /><BatchMeta batch={batch} /></span>
          {badge?.(batch) ?? <span aria-hidden="true" />}
          {batch.code === selected ? <Check size={16} aria-hidden="true" /> : <span aria-hidden="true" />}
        </button>)}
        {!items.length && !pinnedShown && <p className={tw('machine-empty')}>No batch matches “{text}”.</p>}
      </div>
      <div className={tw('batch-footer')}>
        <span>{text ? more > 0 ? `${more} more` : '' : `Newest ${Math.min(BATCH_LIMIT, batches.length)} of ${batches.length}`}</span>
        <Link className={tw('batch-view-all')} to={`/batches?back=${encodeURIComponent(back)}`} onClick={() => close(false)}>View all batches<ArrowRight size={14} aria-hidden="true" /></Link>
      </div>
    </div>}
  </div>
}
