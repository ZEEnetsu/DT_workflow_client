import { randomUUID } from 'node:crypto'
import { DomainError } from '../../../shared/domain/errors.js'
import type { StdOrderLine } from './state.js'

/**
 * Partial ordering for STD parts. Purchase may place a PO for part of a line (`poQty`): once that PO is placed (emailed,
 * recorded off-system or ordered directly) the line keeps the PO with the pieces it asked for, and what is still to
 * order moves to a new line of the same part (`splitOf` the first), which keeps the RFQ and its quotes so the rest can
 * go to another vendor. Each line then has its own PO, dispatches, receipts and cancellation, as any STD line. A PO
 * for more than the line needs is allowed: the extra is spare.
 *
 * The part's lines on one order are its group; the group as a whole covers what the order needs
 * (quantity per machine × machines − stock).
 */

/** The most pieces one STD purchase order line may ask for. */
export const MAX_STD_PO_QTY = 1_000_000

/** The lines of this line's part on its order, oldest first: one, or several once the part was ordered in portions. */
export const stdGroupOf = (lines: readonly StdOrderLine[], line: Pick<StdOrderLine, 'orderCode' | 'catalogId'>) =>
  lines.filter((item) => !item.archivedAt && item.orderCode === line.orderCode && item.catalogId === line.catalogId)

/** The part is ordered in portions on this order: its quantity per machine and stock are fixed now. */
export const stdSplit = (lines: readonly StdOrderLine[] | undefined, line: Pick<StdOrderLine, 'orderCode' | 'catalogId'>) => stdGroupOf(lines ?? [], line).length > 1

/** Pieces the line's next PO asks for: Purchase's quantity, else all of the line. */
export const stdPoQty = (line: Pick<StdOrderLine, 'poQty' | 'orderQty'>) => line.poQty ?? line.orderQty

export function stdPoQtyIssue(qty: number): string | undefined {
  return Number.isInteger(qty) && qty >= 1 && qty <= MAX_STD_PO_QTY ? undefined : `Order a whole number of pieces, 1 to ${MAX_STD_PO_QTY.toLocaleString('en-IN')}.`
}

/** The line with Purchase's quantity for its next PO; blank (null) orders all of it. */
export function withPoQty(line: StdOrderLine, qty: number | null | undefined): StdOrderLine {
  if (qty === undefined) return line
  if (line.poSentAt && qty !== (line.poQty ?? null)) throw new DomainError('forbidden', 'The sent purchase order is final.')
  if (qty === null || qty === line.orderQty) { const { poQty: _old, ...rest } = line; return rest }
  const issue = stdPoQtyIssue(qty)
  if (issue) throw new DomainError('invalid', issue)
  return { ...line, poQty: qty }
}

/**
 * The line once its PO is placed, and the new line for what is still to order when the PO asked for less. The placed
 * line's quantity becomes the PO's (above the need it is spare).
 */
export function splitAtPo(placed: StdOrderLine): { sent: StdOrderLine; rest?: StdOrderLine } {
  const { poQty, ...line } = placed
  const qty = poQty ?? line.orderQty
  if (qty >= line.orderQty) return { sent: { ...line, orderQty: qty } }
  const rest: StdOrderLine = {
    id: randomUUID(), catalogId: line.catalogId, orderCode: line.orderCode, reqQtyPerMachine: line.reqQtyPerMachine, inStock: line.inStock,
    orderQty: line.orderQty - qty, revision: 1, splitOf: line.splitOf ?? line.id,
    ...(line.approvedAt ? { approvedAt: line.approvedAt, approvedBy: line.approvedBy, ...(line.approvedById ? { approvedById: line.approvedById } : {}), ...(line.approvalSource ? { approvalSource: line.approvalSource } : {}) } : {}),
    ...(line.assigneeId ? { assigneeId: line.assigneeId, assigneeName: line.assigneeName, ...(line.purchaseRoute ? { purchaseRoute: line.purchaseRoute } : {}), ...(line.routedAt ? { routedAt: line.routedAt } : {}) } : {}),
    // The RFQ went out for the whole part: its vendors and quotes stay, so the rest can be awarded to another of them.
    ...(line.sourcing ? { sourcing: line.sourcing } : {}),
    ...(line.sourcing === 'RFQ' ? { rfqVendorCodes: line.rfqVendorCodes, rfqSentTo: line.rfqSentTo, ...(line.rfqSource ? { rfqSource: line.rfqSource } : {}), quotes: line.quotes } : {}),
  }
  return { sent: { ...line, orderQty: qty }, rest }
}

/** The lines after these were placed on POs: each placed line split as `splitAtPo` says, its rest right after it. */
export function withPlacedLines(lines: readonly StdOrderLine[], placed: ReadonlyMap<string, StdOrderLine>): StdOrderLine[] {
  return lines.flatMap((line) => {
    const next = placed.get(line.id)
    if (!next) return [line]
    if (!next.poSentAt) return [next]
    const { sent, rest } = splitAtPo(next)
    return rest ? [sent, rest] : [sent]
  })
}

/**
 * What this line covers once the part's other lines on the order count: the order's need less the pieces the other
 * lines already ask for. A part ordered in one line covers the whole need.
 */
export function stdLineShare(lines: readonly StdOrderLine[], line: StdOrderLine, need: number) {
  const others = stdGroupOf(lines, line).filter((item) => item.id !== line.id).reduce((total, item) => total + item.orderQty, 0)
  return Math.max(0, need - others)
}

/** An unsent line's quantity changed with the order: Electrical Head approves it again; the RFQ for the part stays. */
const requantified = (line: StdOrderLine, orderQty: number): StdOrderLine =>
  ({ ...line, orderQty, revision: line.revision + 1, approvedBy: undefined, approvedById: undefined, approvedAt: undefined, approvalSource: undefined })

/**
 * The order's STD lines once it builds `machines` machines. A part on one unsent line takes the new quantity, as
 * before (its approval and RFQ start again). A part with pieces on order (partial ordering) keeps every sent PO as it is:
 * its unsent line takes what the POs leave, or a new line is added for pieces the POs no longer cover.
 */
export function followStdNeed(lines: readonly StdOrderLine[], orderCode: string, machines: number): StdOrderLine[] {
  let next = [...lines]
  const done = new Set<string>()
  for (const line of lines) {
    if (line.orderCode !== orderCode || line.archivedAt || done.has(line.catalogId)) continue
    done.add(line.catalogId)
    const group = stdGroupOf(next, line)
    const need = Math.max(0, line.reqQtyPerMachine * machines - line.inStock)
    const sent = group.filter((item) => item.poSentAt)
    if (!sent.length && group.length === 1) {
      if (need === line.orderQty) continue
      next = next.map((item) => item.id === line.id ? { ...requantified(item, need), rfqSentTo: undefined, chosenVendorCode: undefined, quotes: undefined } : item)
      continue
    }
    const open = group.find((item) => !item.poSentAt)
    if (open) {
      const share = stdLineShare(next, open, need)
      if (share !== open.orderQty) next = next.map((item) => item.id === open.id ? requantified(item, share) : item)
      continue
    }
    const short = need - sent.reduce((total, item) => total + item.orderQty, 0)
    if (short <= 0) continue
    const first = group[0]
    const rest: StdOrderLine = {
      id: randomUUID(), catalogId: first.catalogId, orderCode, reqQtyPerMachine: first.reqQtyPerMachine, inStock: first.inStock, orderQty: short, revision: 1, splitOf: first.splitOf ?? first.id,
      ...(first.assigneeId ? { assigneeId: first.assigneeId, assigneeName: first.assigneeName, ...(first.purchaseRoute ? { purchaseRoute: first.purchaseRoute } : {}), ...(first.routedAt ? { routedAt: first.routedAt } : {}) } : {}),
    }
    const at = next.indexOf(group.at(-1)!)
    next = [...next.slice(0, at + 1), rest, ...next.slice(at + 1)]
  }
  return next
}
