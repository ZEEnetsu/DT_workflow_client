import { daysBetween, istToday, validDay } from './days'
import { isDirect } from './model'
import { deliveryDelay, deliveryStage, effectiveDue } from './receiving'
import type { Part } from './types'

// One part's way through PPC as a row of steps, for the part drawer: what happened when, and what comes next.

/** `current` is the first step still to do; `late` a due day that passed with the order still out. */
export type TimelineState = 'done' | 'current' | 'late' | 'todo'

export interface TimelineStep {
  key: string
  label: string
  state: TimelineState
  /** The India day it happened or is due (YYYY-MM-DD). */
  day?: string
  note?: string
  /** A direct order: ordered from one vendor without quotations. */
  direct?: boolean
}

/** A timestamp's India day, or a plain day as it is. */
const dayOf = (value?: string) => validDay(value) ?? (value && Number.isFinite(Date.parse(value)) ? istToday(new Date(value)) : undefined)

/** The first step not done yet is the current one, unless a late step already says where the part is stuck. */
function withCurrent(steps: TimelineStep[]): TimelineStep[] {
  const next = steps.findIndex((step) => step.state !== 'done')
  if (next < 0 || steps[next].state === 'late') return steps
  return steps.map((step, index) => index === next ? { ...step, state: 'current' } : step)
}

/**
 * The part's steps for its route: quotation (or direct order), vendor, PO, due day, receipt and Quality for a
 * vendor part; material receipt and any historical machinist assignment for an in-house part; none before a route is chosen.
 */
export function partTimeline(part: Part, vendorName: (code: string) => string, today = istToday()): TimelineStep[] {
  if (part.ppc.route === 'In-house') {
    const material = part.ppc.material
    const status = material?.status ?? 'Needed'
    const expected = validDay(material?.expectedDate)
    const late = status === 'Ordered' && !!expected && today > expected
    return withCurrent([
      { key: 'ordered', label: 'Material ordered', state: status === 'Needed' ? 'todo' : 'done', day: validDay(material?.orderDate), note: material?.supplier || undefined },
      { key: 'due', label: 'Material due', state: status === 'Received' ? 'done' : late ? 'late' : 'todo', day: expected, note: late ? `${daysBetween(expected!, today)}d late` : undefined },
      { key: 'received', label: 'Material received', state: status === 'Received' ? 'done' : 'todo' },
      ...(material?.assignedMachinist ? [{ key: 'machinist', label: 'Machinist', state: 'done' as const, note: material.assignedMachinist }] : []),
    ])
  }
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
  if (!flow) return []
  const direct = isDirect(flow)
  const due = effectiveDue(flow)
  const stage = deliveryStage(flow, today)
  const ledger = part.quality?.ledger
  const asked = Object.keys(flow.rfqSentTo ?? {}).length
  const delay = stage === 'Received' ? deliveryDelay(flow, today) : undefined
  return withCurrent([
    direct
      ? { key: 'sourcing', label: 'Direct order', state: 'done', note: 'No quotation', direct: true }
      : { key: 'sourcing', label: 'RFQ sent', state: flow.rfqSentAt ? 'done' : 'todo', day: dayOf(flow.rfqSentAt), note: asked ? `To ${asked} ${asked === 1 ? 'vendor' : 'vendors'}` : undefined },
    { key: 'vendor', label: 'Vendor chosen', state: flow.winningVendorCode ? 'done' : 'todo', day: dayOf(flow.winnerChosenAt), note: flow.winningVendorCode ? vendorName(flow.winningVendorCode) : undefined },
    { key: 'po', label: 'PO sent', state: flow.orderSentAt ? 'done' : 'todo', day: dayOf(flow.orderSentAt), note: flow.orderSentAt ? flow.poNumber : undefined },
    { key: 'due', label: validDay(flow.revisedDate) ? 'Due (revised)' : 'Due', state: stage === 'Received' ? 'done' : stage === 'Delayed' ? 'late' : 'todo', day: due, note: stage === 'Delayed' && due ? `${daysBetween(due, today)}d late` : undefined },
    { key: 'received', label: 'Received', state: stage === 'Received' ? 'done' : 'todo', day: validDay(flow.receivedDate), note: delay ? `${delay}d late` : undefined },
    { key: 'quality', label: 'Quality OK', state: ledger && ledger.ok >= ledger.required ? 'done' : 'todo', note: ledger ? `${Math.min(ledger.ok, ledger.required)}/${ledger.required} OK` : undefined },
  ])
}
