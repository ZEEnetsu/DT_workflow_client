import { DomainError } from '../../../shared/domain/errors.js'
import { orderLabel } from '../../../shared/domain/orders.js'
import { daysBetween, dayOf } from '../../notifications/domain/time.js'
import type { MachineRecord, OrderPause, OrderStatus } from './state.js'

/**
 * An order's stage runs Draft → Active → Completed. The Director can pause an Active order (On hold) and delete
 * any order (Deleted); both keep everything, so Resume and Restore carry on where the order left off.
 */

/** Seen by the other teams: Active, On hold and Completed. Drafts are not published yet; Deleted orders are gone. */
export const isPublished = (order: Pick<MachineRecord, 'status'>) => order.status === 'Active' || order.status === 'On hold' || order.status === 'Completed'
/** On the Quality and Assembly boards: Active, and On hold (read-only). */
export const onBoard = (order: Pick<MachineRecord, 'status'>) => order.status === 'Active' || order.status === 'On hold'

/** The open pause the order is in now: its delete when deleted, else its hold. */
export const currentPause = (order: Pick<MachineRecord, 'pauses'>): OrderPause | undefined => [...(order.pauses ?? [])].reverse().find((pause) => !pause.endedAt)
/** The hold still open on the order, also while it is deleted: what the teams are told it waits for. */
export const openHold = (order: Pick<MachineRecord, 'pauses'>) => order.pauses?.find((pause) => pause.kind === 'hold' && !pause.endedAt)
/** Where the order stands apart from a delete: the stage a Deleted order returns to when restored. */
export const lifecycleOf = (order: Pick<MachineRecord, 'status' | 'pauses'>): Exclude<OrderStatus, 'Deleted'> =>
  order.status === 'Deleted' ? [...(order.pauses ?? [])].reverse().find((pause) => pause.kind === 'delete' && !pause.endedAt)?.from ?? 'Draft' : order.status

/**
 * India days the order spent paused (on hold or deleted) between `from` and `to`, both YYYY-MM-DD. A pause
 * still open runs to `to`; holding and resuming on the same day pauses nothing.
 */
export function pausedDays(order: Pick<MachineRecord, 'pauses'>, from: string, to: string) {
  const spans = (order.pauses ?? []).map((pause) => [dayOf(pause.at), pause.endedAt ? dayOf(pause.endedAt) : to] as const)
    .filter((span): span is readonly [string, string] => !!span[0] && !!span[1])
    .map(([start, end]) => [start < from ? from : start, end > to ? to : end] as const)
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0].localeCompare(b[0]))
  // A hold that continues under a delete overlaps it; each day counts once.
  let total = 0, reached = from
  for (const [start, end] of spans) {
    const begin = start > reached ? start : reached
    if (end > begin) { total += daysBetween(begin, end); reached = end }
  }
  return total
}

/** Why an order's parts cannot be planned, sent, inspected or built right now; undefined while it is Active. */
export function blockedReason(order: Pick<MachineRecord, 'code' | 'status'>, doing = 'planned, sent or ordered') {
  const label = `Order ${orderLabel(order.code)}`
  switch (order.status) {
    case 'Active': return undefined
    case 'Draft': return `${label} is not published yet, so its parts cannot be ${doing}.`
    case 'On hold': return `${label} is on hold, so its parts cannot be ${doing} until the Director resumes it.`
    case 'Deleted': return `${label} was deleted by the Director.`
    case 'Completed': return `${label} is completed, so its parts can no longer be ${doing}.`
  }
}
/** Throws the reason an order cannot be worked on, if any. */
export function assertWorkable(order: Pick<MachineRecord, 'code' | 'status'>, doing?: string) {
  const reason = blockedReason(order, doing)
  if (reason) throw new DomainError(order.status === 'Deleted' ? 'not_found' : 'conflict', reason)
}
