import { istToday } from '../../domain/days'
import { isDirect, unsentVendors } from '../../domain/model'
import { machiningState } from '../../domain/ppc-stages'
import { returnProgress, type ReturnProgress } from '../../domain/quality'
import type { Part, VendorFlow } from '../../domain/types'

/** What a part needs next, and the page where that is done. Without `to` it is done in the part's details. */
export interface NextStep {
  label: string
  to?: string
  /** PPC has to do it now; otherwise PPC only follows it. */
  act: boolean
  /** The part's other page. */
  also?: { label: string; to: string }
}

export const partPage = {
  receiving: (part: Part) => `/ppc/receiving?part=${encodeURIComponent(part.id)}`,
  machining: (part: Part) => `/ppc/machining?part=${encodeURIComponent(part.id)}`,
  operations: (part: Part) => `/ppc/operations?part=${encodeURIComponent(part.id)}`,
  returns: (part: Part, tab: string) => `/ppc/quality-returns?tab=${tab}&q=${encodeURIComponent(part.partNo)}`,
}

const operationsPlanned = (part: Part) => !!part.ppc.operations?.length && part.ppc.operations.every((step) => step.hoursPerPiece)

function vendorStep(flow: VendorFlow): Pick<NextStep, 'label' | 'act'> {
  if (isDirect(flow)) return { label: flow.winningVendorCode ? 'Direct order · ready' : 'Direct order', act: true }
  if (flow.winningVendorCode) return { label: 'Send the PO', act: true }
  const unsent = unsentVendors(flow).length
  if (unsent) return { label: `${unsent} RFQ${unsent === 1 ? '' : 's'} to send`, act: true }
  return flow.rfqSentAt ? { label: 'Awaiting prices', act: false } : { label: 'Choose vendors', act: true }
}

/** An open return, in words for what PPC does with it: the status beside it says where the pieces are. */
function returnStep(back: ReturnProgress): Pick<NextStep, 'label' | 'act'> {
  if (back.tab === 'confirm') return { label: 'Confirm the return', act: true }
  if (back.tab === 'rework') return { label: back.status.endsWith('to inspect') ? 'See the return' : 'Track rework', act: false }
  if (back.status.endsWith('ready to start')) return { label: 'Start the re-order', act: true }
  if (back.status.endsWith('waiting for receipt')) return { label: 'See the return', act: false }
  return back.tone === 'amber' || back.tone === 'purple' ? { label: 'Continue the re-order', act: true } : { label: 'Track the re-order', act: false }
}

/** Nothing before a route is chosen. An open Quality return comes first, on both routes. */
export function nextStep(part: Part, today = istToday()): NextStep | undefined {
  const back = returnProgress(part, today)
  if (back) return { ...returnStep(back), to: partPage.returns(part, back.tab) }
  if (part.ppc.route === 'In-house') {
    const state = machiningState(part, today)
    const planning = { label: 'Plan operations', to: partPage.operations(part) }
    const receiving = { label: 'Open in-house receiving', to: partPage.machining(part) }
    if (state.late) return { label: 'Chase late material', to: receiving.to, act: true, also: planning }
    if (state.toOrder) return { label: 'Order material', to: receiving.to, act: true, also: planning }
    if (state.awaiting) return { label: 'Awaiting material', to: receiving.to, act: false, also: planning }
    if (!operationsPlanned(part)) return { ...planning, act: true, also: receiving }
    return { label: 'See operations', to: planning.to, act: false, also: receiving }
  }
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
  if (!flow) return undefined
  if (flow.orderSentAt) return { label: flow.deliveryStatus === 'Received' ? 'See receipt' : 'Track receipt', to: partPage.receiving(part), act: false }
  return vendorStep(flow)
}
