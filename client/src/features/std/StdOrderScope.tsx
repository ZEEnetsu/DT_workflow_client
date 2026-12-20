import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../../state/auth'
import { OrderPick } from '../../shared/components/OrderPick'
import { listStdOrders, type StdOrder } from './std-api'
import { usePageFrame, useUnsaved } from '../../shared/frame/page-frame'

interface Scope {
  orders: StdOrder[]
  code: string
  select: (code: string) => void
  refresh: () => Promise<void>
  /** Some page has entries that are not saved, also one in a background tab. */
  dirty: boolean
  report: (id: string, dirty: boolean) => void
  discardNonce: number
}
const Context = createContext<Scope | null>(null)

export function StdOrderProvider({ children }: { children: ReactNode }) {
  const { has, profile } = useAuth()
  const [orders, setOrders] = useState<StdOrder[]>([])
  const [code, setCode] = useState('')
  const [dirtyPages, setDirtyPages] = useState<ReadonlySet<string>>(new Set())
  const dirty = dirtyPages.size > 0
  const [discardNonce, setDiscardNonce] = useState(0)
  const report = useCallback((id: string, next: boolean) => setDirtyPages((current) => {
    if (current.has(id) === next) return current
    const copy = new Set(current)
    if (next) copy.add(id); else copy.delete(id)
    return copy
  }), [])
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
    if (dirty) { setDirtyPages(new Set()); setDiscardNonce((value) => value + 1) }
    try { window.localStorage.setItem(key, next) } catch { /* Storage is optional. */ }
    setCode(next)
  }
  return <Context.Provider value={{ orders, code, select, refresh, dirty, report, discardNonce }}>{children}</Context.Provider>
}

export function useStdOrder() {
  const value = useContext(Context)
  if (!value) throw new Error('STD order scope is missing.')
  return value
}
export const useOptionalStdOrder = () => useContext(Context)

/** Tells the order picker and the page's tab that there are entries not saved yet. `discard` drops them. */
export function useStdDirty(dirty: boolean, discard?: () => void) {
  const { report } = useStdOrder()
  const frame = usePageFrame()
  const id = useId()
  const latest = useRef(frame)
  latest.current = frame
  useUnsaved(dirty, () => { report(id, false); discard?.() })
  useEffect(() => report(id, dirty), [dirty, id, report])
  // A page that only goes to the background keeps its entries, so it stays reported.
  useEffect(() => () => { if (latest.current?.isCurrent() ?? true) report(id, false) }, [id, report])
}

/** The role-scoped STD order picker in the same header position as the PPC batch picker. */
export function StdOrderPicker() {
  const { orders, code, select } = useStdOrder()
  const current = orders.find((order) => order.code === code)
  return <OrderPick code={current?.code ?? 'No order'} name={current?.name} says={`Machine order: ${current?.code ?? 'none'}. Change order`} title={current && `${current.code}: ${current.name} ×${current.machineCount}`}
    label="STD machine orders" placeholder="Search order or machine" value={code} onSelect={select}
    options={orders.map((order) => ({ value: order.code, code: order.code, label: order.name, note: `${order.machineCount} ${order.machineCount === 1 ? 'machine' : 'machines'}, ${order.status}` }))} />
}
