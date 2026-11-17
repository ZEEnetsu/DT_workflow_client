import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { tw } from '../../shared/styles/classes'
import { listStdOrders, type StdOrder } from './std-api'

interface Scope {
  orders: StdOrder[]
  code: string
  select: (code: string) => void
  refresh: () => Promise<void>
  dirty: boolean
  setDirty: (dirty: boolean) => void
  discardNonce: number
}
const Context = createContext<Scope | null>(null)

export function StdOrderProvider({ children }: { children: ReactNode }) {
  const { has, profile } = useAuth()
  const [orders, setOrders] = useState<StdOrder[]>([])
  const [code, setCode] = useState('')
  const [dirty, setDirty] = useState(false)
  const [discardNonce, setDiscardNonce] = useState(0)
  const key = `denso-std-order:${profile?.user.id ?? ''}`
  const refresh = async () => {
    if (!has('std:read')) return
    const result = await listStdOrders()
    setOrders(result.orders)
    setCode((current) => {
      let saved: string | null = null
      try { saved = window.localStorage.getItem(key) } catch { /* Storage is optional. */ }
      return result.orders.some((order) => order.code === current) ? current
        : result.orders.find((order) => order.code === saved)?.code ?? result.orders[0]?.code ?? ''
    })
  }
  useEffect(() => {
    if (!has('std:read')) return
    void refresh().catch(() => undefined)
    const onFocus = () => void refresh().catch(() => undefined)
    const timer = window.setInterval(onFocus, 30_000)
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [profile?.user.id])
  const select = (next: string) => {
    if (next === code || !orders.some((order) => order.code === next)) return
    if (dirty && !window.confirm('Discard unsaved STD sheet changes and switch machine order?')) return
    if (dirty) { setDirty(false); setDiscardNonce((value) => value + 1) }
    try { window.localStorage.setItem(key, next) } catch { /* Storage is optional. */ }
    setCode(next)
  }
  return <Context.Provider value={{ orders, code, select, refresh, dirty, setDirty, discardNonce }}>{children}</Context.Provider>
}

export function useStdOrder() {
  const value = useContext(Context)
  if (!value) throw new Error('STD order scope is missing.')
  return value
}
export const useOptionalStdOrder = () => useContext(Context)

/** The role-scoped STD order picker in the same header position as the PPC batch picker. */
export function StdOrderPicker() {
  const { orders, code, select } = useStdOrder()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const current = orders.find((order) => order.code === code)
  const matches = orders.filter((order) => `${order.code} ${order.name} ${order.status}`.toLowerCase().includes(query.toLowerCase()))
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-std-option]')]
    const index = options.indexOf(event.target as HTMLButtonElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1
      if (next < 0) search.current?.focus()
      else options[Math.min(next, options.length - 1)]?.focus()
    } else if (event.key === 'Enter' && event.target === search.current && options[0]) { event.preventDefault(); options[0].click() }
  }
  return <div className={tw('batch-picker-top')} ref={root}>
    <button type="button" className={tw('batch-trigger batch-trigger-top')} aria-label={`Machine order: ${current?.code ?? 'none'}. Change order`} aria-expanded={open} onClick={() => { setOpen(!open); setQuery('') }}>
      <span className={tw('batch-current')}><span className={tw('batch-line')}><b className={tw('batch-serial')}>{current?.code ?? '—'}</b><strong className={tw('batch-name')}>{current?.name ?? 'No machine order'}</strong><span className={tw('batch-count')}>×{current?.machineCount ?? 0}</span></span><small className={tw('batch-meta')}>{current?.status ?? 'Choose a published order'}</small></span>
      <ChevronDown size={17} aria-hidden="true" />
    </button>
    {open && <div className={tw('batch-menu')} role="dialog" aria-label="Choose a STD machine order" onKeyDown={onMenuKey}>
      <label className={tw('machine-search')}><Search size={15} /><input ref={search} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search order or machine" aria-label="Search STD machine orders" /></label>
      <div className={tw('batch-list')}>{matches.map((order) => <button key={order.code} data-std-option type="button" className={tw('batch-option')} aria-current={order.code === code ? 'true' : undefined} onClick={() => { select(order.code); setOpen(false) }}>
        <span className={tw('batch-current')}><span className={tw('batch-line')}><b className={tw('batch-serial')}>{order.code}</b><strong className={tw('batch-name')}>{order.name}</strong><span className={tw('batch-count')}>×{order.machineCount}</span></span><small className={tw('batch-meta')}>{order.status}</small></span>
        {order.code === code && <Check size={16} />}
      </button>)}</div>
      {!matches.length && <p className={tw('machine-empty')}>No orders match.</p>}
    </div>}
  </div>
}
