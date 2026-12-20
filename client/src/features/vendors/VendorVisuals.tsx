import type { Vendor } from '../../domain/types'
import { VENDOR_MACHINES } from '../../domain/vendor-fields'
import { money, shortDate } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { Ring, Steps } from '../../shared/ui/Progress'
import type { VendorPartActivity } from '../director/vendors-api'

const bandSignal = (value: number) => value >= 8 ? 'done' : value >= 5 ? 'todo' : 'problem'

/** A rating from 1 to 10; "Not rated" stays an empty ring. */
export function RatingGauge({ label, value, size = 92 }: { label: string; value?: number | null; size?: number }) {
  return <figure className="m-0 grid justify-items-center gap-1.5">
    <Ring share={(value ?? 0) / 10} signal={value ? bandSignal(value) : 'idle'} size={size} label={`${label}: ${value ? `${value} out of 10` : 'not rated'}`}><b>{value ?? '–'}</b><small>{value ? 'of 10' : 'not rated'}</small></Ring>
    <figcaption className="text-small text-soft">{label}</figcaption>
  </figure>
}

/** Every machine in the register with its number. Missing machines stay visible but quiet, so gaps are clear too. */
export function MachineTiles({ vendor }: { vendor: Pick<Vendor, 'machines'> }) {
  return <dl className="ui-tally">{VENDOR_MACHINES.map((machine) => {
    const count = vendor.machines?.[machine] ?? 0
    return <div key={machine} data-none={count ? undefined : ''}><dt>{machine}</dt><dd>{count || '—'}</dd></div>
  })}</dl>
}

export type Stage = 'Chosen' | 'Asked' | 'Quoted' | 'Not selected' | 'Won' | 'Ordered' | 'Delayed' | 'Received' | 'Cancelled'
/** Where a part stands with this vendor, from first being chosen to receipt, or cancelled by the Director. */
export function stageOf(part: VendorPartActivity): Stage {
  if (part.cancelled) return 'Cancelled'
  if (part.deliveryStage === 'Received' || part.deliveryStage === 'Delayed') return part.deliveryStage
  if (part.orderSentAt) return 'Ordered'
  if (part.winner) return 'Won'
  if (part.otherWinner) return 'Not selected'
  if (part.quote?.price) return 'Quoted'
  if (part.rfqSentAt) return 'Asked'
  return 'Chosen'
}
export const STAGE_TONE: Record<Stage, 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple'> = {
  Chosen: 'neutral', Asked: 'amber', Quoted: 'blue', 'Not selected': 'red', Won: 'purple', Ordered: 'blue', Delayed: 'red', Received: 'green', Cancelled: 'red',
}

/**
 * The day under a row's price: when it was received, or while on order its due day (the agreed day struck
 * through once PPC revised it); before an order, the quote's day.
 */
export function OrderDay({ part }: { part: VendorPartActivity }) {
  if (part.cancelled) return <>cancelled {shortDate(part.archivedAt)}</>
  if (part.deliveryStage === 'Received' && part.receivedDate) return <>received {shortDate(part.receivedDate)}</>
  const agreed = part.quote?.expectedDate
  if (part.deliveryStage !== 'Received' && part.dueDate) return <>
    {agreed && agreed !== part.dueDate && <><s className={tw('due-struck')} title="Agreed with the vendor">{shortDate(agreed)}</s>{' '}</>}
    by {shortDate(part.dueDate)}
  </>
  return <>{agreed ? `by ${shortDate(agreed)}` : part.quote?.price ? 'unit price' : 'no quote yet'}</>
}

/** RFQ → quote → chosen → PO → received as five steps, with the date or value of each step on hover. */
export function PartPipeline({ part }: { part: VendorPartActivity }) {
  const direct = part.sourcing === 'Direct'
  const receipt = part.deliveryStage
  const steps: { label: string; done: boolean; detail: string; failed?: boolean }[] = [
    { label: direct ? 'Direct' : 'RFQ', done: direct || !!part.rfqSentAt, detail: direct ? 'Ordered without quotation' : part.rfqSentAt ? `RFQ sent ${shortDate(part.rfqSentAt)}` : 'RFQ not sent yet' },
    // A direct order may go without a price (quantities only), so once chosen its price step is settled.
    { label: direct ? 'Price' : 'Quote', done: !!part.quote?.price || (direct && (part.winner || !!part.orderSentAt)), detail: part.quote?.price ? `${money(part.quote.price)}${part.quote.expectedDate ? ` · by ${shortDate(part.quote.expectedDate)}` : ''}` : direct && (part.winner || part.orderSentAt) ? 'Not on PO (quantities only)' : 'No price yet' },
    { label: part.otherWinner ? 'Not chosen' : 'Chosen', done: part.winner, failed: part.otherWinner, detail: part.winner ? `Chosen${part.winnerChosenAt ? ` ${shortDate(part.winnerChosenAt)}` : ''}` : part.otherWinner ? 'Another vendor was chosen' : 'Not decided' },
    { label: 'PO', done: !!part.orderSentAt, detail: part.orderSentAt ? `${part.poNumber ?? 'PO'} · ${shortDate(part.orderSentAt)}` : 'Not ordered' },
    part.cancelled
      ? { label: 'Cancelled', done: false, failed: true, detail: `Cancelled by the Director ${shortDate(part.archivedAt)}` }
      : { label: receipt === 'Delayed' ? 'Delayed' : 'Received', done: receipt === 'Received', failed: receipt === 'Delayed', detail: receipt === 'Received' ? `Received${part.receivedDate ? ` ${shortDate(part.receivedDate)}` : ''}` : receipt ? `${receipt}${part.dueDate ? ` · due ${shortDate(part.dueDate)}${part.revisedDate ? ' (revised)' : ''}` : ''}` : 'Not ordered' },
  ]
  const current = part.cancelled ? -1 : steps.findIndex((step) => !step.done)
  return <Steps label="Progress with this vendor" items={steps.map((step, index) => {
    const state = step.failed ? 'failed' : step.done ? 'done' : index === current && !part.otherWinner ? 'current' : 'todo'
    return { label: step.label, title: step.detail, state, signal: ({ failed: 'problem', done: 'done', current: 'active', todo: 'idle' } as const)[state] }
  })} />
}
