import { useEffect, useId, useState } from 'react'
import { I } from '../../shared/ui/icons'
import type { Part } from '../../domain/types'
import { partRemovalOptions, removePartFromOrder, type PartRemovalOption } from '../../lib/workflow-api'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Message, Loading } from '../../shared/ui/Message'
import { ChoiceCard } from '../../shared/ui/Choice'

export function DeletePartDialog({ part, modelCode, onClose, onDeleted }: {
  part: Part; modelCode: string; onClose: () => void; onDeleted: (orderCode: string) => void
}) {
  const id = useId()
  const [orders, setOrders] = useState<PartRemovalOption[] | null>(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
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
  return <Window title={`Remove ${part.partNo} from an order?`} line={`${part.partName} · Model ${modelCode}`} closeLabel="Close remove part dialog" busy={busy} onClose={onClose}
    actions={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="delete" icon={I.trash} disabled={!choice || !!choice.blockedReason} busy={busy} busyLabel="Removing…" onClick={() => void remove()}>Remove from order</Button></>}>
    <Group label="Choose order" title="Choose the affected order" line="The model part and other orders remain. Only this order loses the part.">
      {!orders && !error && <Loading label="Checking orders…" rows={2} />}
      {orders?.length === 0 && <p className="text-muted">No open orders contain this part.</p>}
      {!!orders?.length && <div className="grid gap-2">{orders.map((order) => <ChoiceCard key={order.code} name={`${id}-order`} checked={order.code === selected} disabled={busy || !!order.blockedReason} onChange={() => setSelected(order.code)} line={order.blockedReason}>Order {order.code} · {order.status}</ChoiceCard>)}</div>}
    </Group>
    {choice && <section aria-label="Review removal"><Message signal="todo" live={false}>Remove <b>{part.partNo}</b> from order <b>{choice.code}</b>. Its queued machine work will also leave that order. The model list, other orders, and saved history remain.</Message></section>}
    {error && <Message>{error}</Message>}
  </Window>
}
