import { useEffect, useId, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { Part } from '../../domain/types'
import { partRemovalOptions, removePartFromOrder, type PartRemovalOption } from '../../lib/workflow-api'
import { dialogClass, useModal } from '../../shared/components/Dialog'
import { tw } from '../../shared/styles/classes'

export function DeletePartDialog({ part, modelCode, onClose, onDeleted }: {
  part: Part; modelCode: string; onClose: () => void; onDeleted: (orderCode: string) => void
}) {
  const id = useId()
  const [orders, setOrders] = useState<PartRemovalOption[] | null>(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const modal = useModal(onClose, busy)
  useEffect(() => {
    let active = true
    partRemovalOptions(modelCode, part.id).then(({ orders: current }) => {
      if (!active) return
      setOrders(current)
      setSelected(current.find((order) => !order.blockedReason)?.code ?? '')
    }).catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : 'Could not check orders.') })
    return () => { active = false }
  }, [modelCode, part.id])
  const choice = orders?.find((order) => order.code === selected)
  const remove = async () => {
    if (!choice || choice.blockedReason || busy) return
    setBusy(true); setError('')
    try {
      await removePartFromOrder(modelCode, choice.code, part, choice.partRevision)
      onDeleted(choice.code)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not remove this part.') }
    finally { setBusy(false) }
  }
  return <dialog {...modal} className={`${dialogClass} max-w-[590px]`} aria-labelledby={`${id}-title`}>
    <header className="flex items-start justify-between gap-3 border-b border-line pb-4">
      <div><p className="text-xs font-bold uppercase tracking-widest text-danger-ink">Designer · order part</p>
        <h2 id={`${id}-title`} className="mt-1 text-xl font-bold">Remove {part.partNo} from an order?</h2>
        <p className="mt-1 text-sm text-muted">{part.partName} · Model {modelCode}</p></div>
      <button type="button" className={tw('icon-button')} aria-label="Close remove part dialog" disabled={busy} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="grid max-h-[55dvh] gap-4 overflow-y-auto py-5 pr-1">
      <section aria-label="Choose order"><h3 className="text-sm font-bold">Choose the affected order</h3>
        <p className="mt-1 text-xs text-muted">The model part and other orders remain. Only this order loses the part.</p>
        {!orders && !error && <p className="mt-3 text-sm text-muted" role="status">Checking orders…</p>}
        {orders?.length === 0 && <p className="mt-3 rounded-xl bg-surface-soft p-3 text-sm text-muted">No open orders contain this part.</p>}
        <div className="mt-3 grid gap-2">{orders?.map((order) => <label key={order.code} className={`flex items-start gap-3 rounded-xl border p-3 ${order.code === selected ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface-soft'} ${order.blockedReason ? 'opacity-65' : 'cursor-pointer'}`}>
          <input type="radio" name={`${id}-order`} className="mt-1 accent-accent" checked={order.code === selected} disabled={busy || !!order.blockedReason} onChange={() => setSelected(order.code)} />
          <span className="min-w-0 text-sm"><strong className="block text-ink">Order {order.code} · {order.status}</strong>
            {order.blockedReason && <small className="mt-1 block text-danger-ink">{order.blockedReason}</small>}</span>
        </label>)}</div>
      </section>
      {choice && <section className="rounded-xl border border-line bg-danger-soft p-3 text-sm text-ink-soft" aria-label="Review removal">
        <strong className="text-danger-ink">Review removal</strong>
        <p className="mt-1">Remove <b>{part.partNo}</b> from order <b>{choice.code}</b>. Its queued machine work will also leave that order. The model list, other orders, and saved history remain.</p>
      </section>}
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">{error}</p>}
    <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
      <button type="button" className={tw('button button-secondary')} disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className={`${tw('button')} bg-danger-soft text-danger-ink`} disabled={busy || !choice || !!choice.blockedReason} onClick={() => void remove()}><Trash2 size={16} />{busy ? 'Removing…' : 'Remove from order'}</button>
    </footer>
  </dialog>
}
