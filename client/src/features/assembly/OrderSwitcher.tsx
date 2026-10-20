import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { modelCodeOf, orderLabel, orderNoLabel } from '../../domain/orders'
import { tw } from '../../shared/styles/classes'

/** An order on the Assembly board, with what its machines can do now. */
export interface OrderSummary { code: string; name: string; company?: string; machines: number; free: number; building: number; built: number; builds: number }

/**
 * The bar above the matrix: a searchable order dropdown (orders with a free kit first), and the order's
 * machine builds completed so far.
 */
export function OrderSwitcher({ orders, selected, onSelect }: { orders: OrderSummary[]; selected: string; onSelect: (code: string) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const current = orders.find((order) => order.code === selected) ?? orders[0]
  const text = query.trim().toLowerCase()
  const shown = orders.filter((order) => !text || `${order.code} ${orderLabel(order.code)} ${order.name} ${order.company ?? ''}`.toLowerCase().includes(text))
  const close = (focusTrigger: boolean) => { setOpen(false); setQuery(''); if (focusTrigger) trigger.current?.focus() }

  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) close(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-option]')]
    const index = options.indexOf(event.target as HTMLButtonElement)
    const focus = (next: number) => { event.preventDefault(); if (next < 0) search.current?.focus(); else options[Math.min(next, options.length - 1)]?.focus() }
    if (event.key === 'Escape') { event.preventDefault(); close(true) }
    else if (event.key === 'ArrowDown') focus(index + 1)
    else if (event.key === 'ArrowUp') focus(index - 1)
    else if (event.key === 'Enter' && event.target === search.current && options[0]) { event.preventDefault(); options[0].click() }
  }

  if (!current) return null
  const percent = current.builds ? Math.round((current.built / current.builds) * 100) : 0
  return <section className={tw('q-mbar')} aria-label="Order and build progress">
    <div className={tw('q-mswitch')} ref={root}>
      <button ref={trigger} type="button" className={tw('q-mswitch-trigger')} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Order: ${orderLabel(current.code)} · ${current.name}. Change order`} onClick={() => open ? close(false) : setOpen(true)}>
        <span className={tw('q-mswitch-mark q-mswitch-mark-lg')}>{modelCodeOf(current.code)}</span>
        <span className={tw('q-mswitch-title')}><small>MODEL {modelCodeOf(current.code)} · ORDER {orderNoLabel(current.code)}</small><strong>{current.name}</strong></span>
        <ChevronDown size={18} aria-hidden="true" className={tw('q-mswitch-chevron')} />
      </button>
      {open && <div className={tw('q-mswitch-menu')} role="dialog" aria-label="Choose an order" onKeyDown={onMenuKey}>
        <label className={tw('machine-search')}><Search size={15} aria-hidden="true" /><input ref={search} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search model, order or name" aria-label="Search orders" /></label>
        <div className={tw('q-mswitch-list')}>
          {shown.map((order) => <button key={order.code} type="button" data-option className={tw('q-mswitch-option')} aria-current={order.code === current.code ? 'true' : undefined} onClick={() => { onSelect(order.code); close(true) }}>
            <span className={tw('q-mswitch-mark q-mswitch-mark-sm')}>{modelCodeOf(order.code)}</span>
            <strong className={tw('q-mswitch-name')}>{order.name}<span className="ml-1.5 font-bold text-muted">{orderNoLabel(order.code)}{order.company ? ` · ${order.company}` : ''} · {order.machines} {order.machines === 1 ? 'machine' : 'machines'}</span></strong>
            {order.free > 0 ? <span className={tw('q-mswitch-hot')} aria-label={`${order.free} free ${order.free === 1 ? 'kit' : 'kits'}`}>{order.free}</span> : <span aria-hidden="true" />}
            {order.code === current.code ? <Check size={16} aria-hidden="true" /> : <span aria-hidden="true" />}
          </button>)}
          {!shown.length && <p className={tw('machine-empty')}>No order matches “{query.trim()}”.</p>}
        </div>
      </div>}
    </div>
    <div className={tw('q-mbar-progress')}>
      <span className={tw('q-stack q-stack-lg')} role="img" aria-label={`${current.built} of ${current.builds} builds completed`}>
        {current.built > 0 && <span className={tw('q-seg-ok')} style={{ flexGrow: current.built }} />}
        {current.building > 0 && <span className={tw('q-seg-rework')} style={{ flexGrow: current.building }} />}
        {current.builds - current.built - current.building > 0 && <span className={tw('q-seg-free')} style={{ flexGrow: current.builds - current.built - current.building }} />}
      </span>
      <span className={tw('q-mbar-pct')}><b>{percent}%</b>built</span>
    </div>
  </section>
}
