import { useRef, useState } from 'react'
import { reasonIssue } from '../../domain/input-rules'
import { arrivalLots, orderPieces, pendingPieces, receivedPieces } from '../../domain/receiving'
import { orderRefOf } from '../../domain/model'
import type { InspectionLot, Part } from '../../domain/types'
import { addArrival, voidArrival } from '../../lib/workflow-api'
import { tw } from '../../shared/styles/classes'
import { useDemo } from '../../state/store'
import { Window, Group } from '../../shared/ui/Window'
import { Button } from '../../shared/ui/Button'
import { Field, Quantity } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Section, Figures } from '../../shared/ui/Details'

/**
 * Each arrival goes to Quality at once; the confirmation shows the balance that will remain on this PO. `part` may be
 * the view of one of its split-off purchase orders (partial ordering): the arrival then names that PO.
 */
export function ArrivalDialog({ part, onClose }: { part: Part; onClose: () => void }) {
  const { refresh, notify } = useDemo()
  const [quantity, setQuantity] = useState('')
  const [returned, setReturned] = useState(part.ppc.vendor?.returnedMaterialQty === undefined ? '' : String(part.ppc.vendor.returnedMaterialQty))
  const [voiding, setVoiding] = useState<InspectionLot | null>(null)
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestId = useRef(crypto.randomUUID())
  const flow = part.ppc.vendor!
  const ordered = orderPieces(part), received = receivedPieces(part), pending = pendingPieces(part)
  const qty = Number(quantity)
  const qtyIssue = !quantity || !Number.isInteger(qty) || qty < 1 || qty > pending ? `Enter a whole number from 1 to ${pending}.` : ''
  const material = flow.poTerms?.material
  const house = material?.source === 'house'
  const returnedQty = returned === '' ? undefined : Number(returned)
  const returnIssue = house && returnedQty !== undefined && (!Number.isFinite(returnedQty) || returnedQty < 0 || returnedQty > material.quantity)
    ? `Enter a returned quantity from 0 to ${material.quantity} ${material.unit}.` : ''
  const finalReturnIssue = house && !qtyIssue && qty === pending && (returnedQty ?? 0) < (material.expectedReturn ?? 0)
    ? `Record at least ${material.expectedReturn ?? 0} ${material.unit} of leftover material before the final arrival.` : ''
  const voidIssue = reasonIssue(reason)
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setAttempted(true); setError('')
    if (voiding ? voidIssue : qtyIssue || returnIssue || finalReturnIssue) return
    setBusy(true)
    try {
      if (voiding) await voidArrival(part.id, voiding.id, part.revision ?? 0, reason.trim())
      else await addArrival(part.id, part.revision ?? 0, qty, requestId.current, house ? returnedQty : undefined, part.ppc.portions?.length ? orderRefOf(flow) : undefined)
      await refresh()
      notify('success', voiding ? 'Arrival removed.' : `${qty} pieces recorded and sent to Quality.`)
      onClose()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update the arrival.') }
    finally { setBusy(false) }
  }
  const arrivals = arrivalLots(part).sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt))
  return <Window id="arrival" title={voiding ? 'Remove arrival' : 'Add arrival'} line={`${part.partNo} · ${part.partName} · ${flow.poNumber ?? 'Purchase order'}`} busy={busy} onClose={onClose} onSubmit={(event) => void save(event)}
    summary={!voiding && pending > 0 && !qtyIssue && <>After this arrival: <strong>{received + qty} received · {pending - qty} pending</strong>. Quality can inspect these {qty} pieces immediately.</>}
    actions={<>
      <Button disabled={busy} onClick={voiding ? () => { setVoiding(null); setAttempted(false); setReason('') } : onClose}>{voiding ? 'Back' : 'Close'}</Button>
      {(voiding || pending > 0) && <Button type="submit" kind={voiding ? 'reject' : 'main'} busy={busy} busyLabel="Saving…">{voiding ? 'Remove arrival' : 'Record arrival'}</Button>}
    </>}>
    <Figures label="Purchase order balance" items={[['Ordered', ordered], ['Received', received], ['Pending', pending]]} />
    {voiding ? <Group label="Arrival correction">
      <p>Remove {voiding.qty} pieces recorded by {voiding.deliveredBy}. Quality’s uninspected lot will be withdrawn; {pending + voiding.qty} pieces will remain pending.</p>
      <Field label="Reason for correction" error={attempted && voidIssue}><textarea id="arrival-reason" value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
    </Group> : pending > 0 && <Group label="New arrival">
      <Field label="Quantity arriving now" hint={pending === 1 ? '1 piece is pending.' : `Up to ${pending} pieces are pending.`} error={attempted && qtyIssue}><Quantity id="arrival-quantity" min="1" max={pending} step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></Field>
      {house && <Field label={`Leftover material returned so far (${material.unit})`} hint={`Expected from Denso Tech supplied material: ${material.expectedReturn ?? 0} ${material.unit}. Enter 0 if none has been returned.`} error={attempted && (returnIssue || finalReturnIssue)}>
        <input id="arrival-returned" type="number" min="0" max={material.quantity} step="any" inputMode="decimal" value={returned} onChange={(event) => setReturned(event.target.value)} /></Field>}
    </Group>}
    <Section title="Arrivals so far">
      {arrivals.length ? <ul className="pn-rows">{arrivals.map((lot) => <li key={lot.id}>
        <div><b>{lot.qty} pcs</b> · {lot.verdict ? 'Inspected' : 'Awaiting inspection'}<small>{new Date(lot.deliveredAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' })} · {lot.deliveredBy}</small></div>
        {!lot.verdict && <button type="button" className={tw('text-link')} disabled={busy} onClick={() => { setVoiding(lot); setAttempted(false); setError('') }}>Remove</button>}
      </li>)}</ul> : <p>No arrivals recorded on this PO.</p>}
    </Section>
    {error && <Message>{error}</Message>}
  </Window>
}
