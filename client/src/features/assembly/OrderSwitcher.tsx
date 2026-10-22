import type { Batch } from '../../domain/types'
import { BatchPicker } from '../../shared/components/BatchPicker'
import { tw } from '../../shared/styles/classes'

/** An order on the Assembly board as a batch, with what its machines can do now. */
export type OrderSummary = Batch & { machines: number; free: number; building: number; built: number; builds: number }

/**
 * The bar above the matrix: the batch dropdown (newest first; free kits as each batch's badge), and the
 * batch's machine builds completed so far.
 */
export function OrderSwitcher({ orders, selected, onSelect }: { orders: OrderSummary[]; selected: string; onSelect: (code: string) => void }) {
  const current = orders.find((order) => order.code === selected) ?? orders[0]
  if (!current) return null
  const byCode = new Map(orders.map((order) => [order.code, order]))
  const percent = current.builds ? Math.round((current.built / current.builds) * 100) : 0
  return <section className={tw('q-mbar')} aria-label="Order and build progress">
    <BatchPicker variant="bar" batches={orders} selected={current.code} onSelect={onSelect} badge={(batch) => {
      const free = byCode.get(batch.code)?.free ?? 0
      return free > 0 ? <span className={tw('q-mswitch-hot')} aria-label={`${free} free ${free === 1 ? 'kit' : 'kits'}`}>{free}</span> : undefined
    }} />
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
