import type { RevisionDecision, RevisionOrder, RevisionOutcome, RevisionRequest } from '../../lib/revisions-api'

export interface RevisionChoice { outcome: RevisionOutcome; emailVendors: boolean; note: string }
/** A choice belongs to the order as it was shown: once the order changes, the Director chooses again. */
export const choiceKey = (order: Pick<RevisionOrder, 'orderCode' | 'partRevision' | 'stage'>) => `${order.orderCode}:${order.partRevision}:${order.stage ?? ''}`
export type RevisionChoices = Record<string, RevisionChoice>
export const OUTCOME_LABEL = { record: 'Record only', reorder: 'Reorder', auto: 'Takes the new drawing' } as const

const pcs = (count: number) => `${count} ${count === 1 ? 'pc' : 'pcs'}`

/** What either choice does to one order, in one line. */
export function effectOf(order: Pick<RevisionOrder, 'stage' | 'quantity' | 'openWith'>, outcome: RevisionOutcome): string {
  const po = order.openWith.find((work) => work.kind === 'ORDER')?.poNumber ?? 'The purchase order'
  if (outcome === 'record') {
    switch (order.stage) {
      case 'RFQ sent': case 'Vendor chosen': return 'Drawing replaced. The RFQ stays open.'
      case 'PO sent': case 'Partially received': return `Drawing replaced. ${po} stays as it is.`
      case 'In machining': return 'Drawing replaced. Work continues on the new one.'
      default: return 'Drawing replaced. The pieces stay in use.'
    }
  }
  const back = `${pcs(order.quantity)} back to PPC for routing.`
  switch (order.stage) {
    case 'RFQ sent': return `RFQ withdrawn. ${back}`
    case 'Vendor chosen': return `Vendor choice cancelled and open RFQs withdrawn. ${back}`
    case 'PO sent': return `${po} cancelled. ${back}`
    case 'Partially received': return `${po} cancelled and received pieces become obsolete. ${back}`
    case 'In machining': return `Machine work stops and made pieces become obsolete. ${back}`
    default: return `The pieces become obsolete. ${back}`
  }
}

/** CAD files in use that the request does not replace: approval removes them. */
export const droppedCad = (request: Pick<RevisionRequest, 'current' | 'files'>) =>
  ([['step', 'STEP'], ['dxf', 'DXF']] as const).filter(([key]) => request.current[key] && !request.files[key]).map(([, label]) => label)

/** The choices as the server takes them; an order still without one is left out. */
export const decisionsOf = (orders: readonly RevisionOrder[], choices: RevisionChoices): RevisionDecision[] =>
  orders.filter((order) => order.choice).flatMap((order) => {
    const choice = choices[choiceKey(order)]
    if (!choice) return []
    const note = choice.note.trim()
    return [{ orderCode: order.orderCode, partRevision: order.partRevision, outcome: choice.outcome, emailVendors: choice.emailVendors, ...(note ? { note } : {}) }]
  })
