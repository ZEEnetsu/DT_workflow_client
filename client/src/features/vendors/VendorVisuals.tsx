import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { Vendor } from '../../domain/types'
import { VENDOR_MACHINES } from '../../domain/vendor-fields'
import { money, shortDate } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import type { VendorPartActivity } from '../director/vendors-api'

const bandColour = (value: number) => value >= 8 ? 'var(--positive-ink)' : value >= 5 ? 'var(--warning)' : 'var(--danger)'

/** A 1–10 rating as a ring that fills on first view; "Not rated" stays an empty ring. */
export function RatingGauge({ label, value, size = 92 }: { label: string; value?: number | null; size?: number }) {
  const [shown, setShown] = useState(0)
  useEffect(() => { const frame = requestAnimationFrame(() => setShown(value ?? 0)); return () => cancelAnimationFrame(frame) }, [value])
  const radius = 38, circumference = 2 * Math.PI * radius
  return <figure className="m-0 flex flex-col items-center gap-1.5" aria-label={`${label}: ${value ? `${value} out of 10` : 'not rated'}`}>
    <svg width={size} height={size} viewBox="0 0 92 92" aria-hidden="true">
      <circle cx="46" cy="46" r={radius} fill="none" stroke="var(--line)" strokeWidth="8" />
      <circle cx="46" cy="46" r={radius} fill="none" stroke={value ? bandColour(value) : 'transparent'} strokeWidth="8" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - shown / 10)} transform="rotate(-90 46 46)"
        className="transition-[stroke-dashoffset] duration-1000 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none" />
      <text x="46" y="44" textAnchor="middle" className="fill-ink text-[22px] font-extrabold">{value ?? '–'}</text>
      <text x="46" y="60" textAnchor="middle" className="fill-muted text-[10px] font-bold">{value ? 'of 10' : 'not rated'}</text>
    </svg>
    <figcaption className="text-[11px] font-bold text-ink-soft">{label}</figcaption>
  </figure>
}

/**
 * Every machine in the register as a tile: the count, and a bar for its share of the vendor's
 * machines. Missing machines stay visible but quiet, so gaps are as clear as strengths.
 */
export function MachineTiles({ vendor, compact = false }: { vendor: Pick<Vendor, 'machines'>; compact?: boolean }) {
  const total = VENDOR_MACHINES.reduce((sum, machine) => sum + (vendor.machines?.[machine] ?? 0), 0)
  return <dl className={`m-0 grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3'}`}>
    {VENDOR_MACHINES.map((machine) => {
      const count = vendor.machines?.[machine] ?? 0
      return <div key={machine} className={`${tw('vp-machine')} ${count ? '' : tw('vp-machine-none')}`}>
        <dt>{machine}</dt>
        <dd>{count || '—'}</dd>
        <span className={tw('vp-machine-bar')} aria-hidden="true">{count > 0 && <span style={{ width: `${Math.max(6, (count / total) * 100)}%` }} />}</span>
      </div>
    })}
  </dl>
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
  return <ol className={tw('vp-pipeline')} aria-label="Progress with this vendor">
    {steps.map((step, index) => {
      const state = step.failed ? 'failed' : step.done ? 'done' : index === current && !part.otherWinner ? 'current' : 'todo'
      return <li key={step.label} data-state={state} title={step.detail}>
        <span className={tw('vp-step-dot')}>{state === 'done' ? <Check size={11} strokeWidth={3} /> : state === 'failed' ? <X size={11} strokeWidth={3} /> : index + 1}</span>
        <span className={tw('vp-step-label')}>{step.label}</span>
      </li>
    })}
  </ol>
}
