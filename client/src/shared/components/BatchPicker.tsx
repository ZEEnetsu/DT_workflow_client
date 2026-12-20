import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowRight, Check, ChevronDown, Search } from 'lucide-react'
import { BATCH_LIMIT, batchLine, pickerBatches } from '../../domain/batches'
import type { Batch } from '../../domain/types'
import { tw } from '../styles/classes'

/** The machine name leads; count and identifiers support it without repeating the model code. */
export function BatchLine({ batch }: { batch: Batch }) {
  const line = batchLine(batch)
  return <span className={tw('batch-line')} title={line.text}>
    <strong className={tw('batch-name')}>{line.name}</strong>
    <span className={tw('batch-count')}>{line.count} {line.count === 1 ? 'machine' : 'machines'}</span>
  </span>
}

/** Under the line: the order number, who it is for, and the status when it is not Active. */
function BatchMeta({ batch }: { batch: Batch }) {
  const line = batchLine(batch)
  return <small className={tw('batch-meta')}>
    <span data-batch-serial className={tw('batch-serial')}>{batch.firstSerial ?? `Model ${line.model}`}</span>
    <span>Order #{line.orderNo}</span>
    {batch.internal ? <span className={tw('batch-internal')}>Internal</span> : batch.company && <span>{batch.company}</span>}
    {batch.status !== 'Active' && <span className={batch.status === 'On hold' ? 'text-warning-ink' : undefined}>{batch.status}</span>}
  </small>
}

/**
 * The batch dropdown every page shares (the frame's header, Quality, Assembly): the button shows the selected
 * batch; the list shows the 10 newest batches, or the first matches of a search across every serial, model and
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
  return <div className={variant === 'top' ? 'fr-pick' : tw('batch-picker-bar')} ref={root}>
    <button ref={trigger} type="button" className={variant === 'top' ? 'fr-pick-btn' : tw('batch-trigger batch-trigger-bar')} title={variant === 'top' ? label : undefined} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`Batch: ${label}. Change batch`} onClick={() => open ? close(false) : setOpen(true)}>
      {variant === 'top' ? <><b>{current ? current.firstSerial ?? batchLine(current).model : 'No batch'}</b>{current && <span>{batchLine(current).name}</span>}</>
        : showPinned ? <span className={tw('batch-current')}><span className={tw('batch-line')}><b className={tw('batch-all')}>ALL</b><strong className={tw('batch-name')}>{showPinned.label}</strong></span><small className={tw('batch-meta')}><span>{showPinned.detail}</span></small></span>
        : current ? <span className={tw('batch-current')}><BatchLine batch={current} /><BatchMeta batch={current} /></span>
        : <span className={tw('batch-current')}><strong className={tw('batch-name')}>No batch</strong></span>}
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div className={tw('batch-menu')} role="dialog" aria-label="Choose a batch" onKeyDown={onMenuKey}>
      <label className={tw('machine-search')}><Search size={15} aria-hidden="true" /><input ref={search} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search serial, model or name" aria-label="Search batches" /></label>
      {!text && <p className="px-2 pt-1 text-small font-bold text-muted">Recent orders</p>}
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
        <span>{text ? more > 0 ? `${more} more matches` : '' : `${Math.min(BATCH_LIMIT, batches.length)} of ${batches.length} orders`}</span>
        <Link className={tw('batch-view-all')} to={`/batches?back=${encodeURIComponent(back)}`} onClick={() => close(false)}>View all batches<ArrowRight size={14} aria-hidden="true" /></Link>
      </div>
    </div>}
  </div>
}
