import { daysBetween, istToday, validDay } from '../../domain/days'
import type { StdLine } from './std-api'

type FlowLine = Pick<StdLine, 'orderQty' | 'receivedQty' | 'poSentAt' | 'expectedAt' | 'revisedExpectedAt' | 'purchaseRoute' | 'chosenVendorCode' | 'approvedAt' | 'assigneeId'> & { receipts?: Pick<NonNullable<StdLine['receipts']>[number], 'receivedAt'>[] }

/** STD records created before the date-only sheets may still contain timestamps. */
export function stdDay(value?: string): string | undefined {
  if (!value) return undefined
  const plain = validDay(value)
  if (plain) return plain
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : istToday(date)
}

export const stdDueDay = (line: FlowLine) => stdDay(line.revisedExpectedAt ?? line.expectedAt)
export const stdPending = (line: FlowLine) => line.orderQty > 0 && line.receivedQty < line.orderQty
export const stdComplete = (line: FlowLine) => (!!line.poSentAt || line.purchaseRoute === 'minor') && line.orderQty > 0 && line.receivedQty >= line.orderQty

/** Signed calendar days against the effective due date; open orders are quiet until overdue. */
export function stdDelay(line: FlowLine, today = istToday()): number | undefined {
  const due = stdDueDay(line)
  if (!line.poSentAt || !due) return undefined
  if (stdComplete(line)) {
    const finalDay = (line.receipts ?? []).map((receipt) => stdDay(receipt.receivedAt)).filter((day): day is string => !!day).sort().at(-1)
    return finalDay ? daysBetween(due, finalDay) : undefined
  }
  const late = daysBetween(due, today)
  return late > 0 ? late : undefined
}

export function stdStatus(line: FlowLine, today = istToday()) {
  if (stdComplete(line)) return 'Received'
  if (line.poSentAt) return stdDelay(line, today) ? 'Delayed' : 'Ordered'
  if (line.orderQty === 0) return 'In stock'
  if (line.chosenVendorCode) return 'Ready for PO'
  if (line.approvedAt) return line.assigneeId ? 'Assigned' : 'Awaiting routing'
  return 'Awaiting approval'
}
