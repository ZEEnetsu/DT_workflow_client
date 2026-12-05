/**
 * PPC's machinist plan: one numbered list of a batch's operations, in working order.
 * Keep this file byte-identical with client/src/domain/operation-queue-rules.ts (a server test checks).
 *
 * The list always reads [pinned to the top…][unpinned…][pinned to the bottom…], and each part's operations
 * come in their own order (Op 1 before Op 2). Positions are 1-based, as the numbers PPC sees.
 */
export type QueuePin = 'top' | 'bottom'
export interface QueueEntry {
  /** `partId/stepId` */
  key: string
  partId: string
  /** The operation's place in its part's route: 0 is Op 1. */
  index: number
  pin?: QueuePin
}
export type QueueResult<T extends QueueEntry> = { entries: T[]; issue?: undefined } | { entries?: undefined; issue: string }

export const queueKey = (partId: string, stepId: string) => `${partId}/${stepId}`
const op = (index: number) => `Op ${index + 1}`
const choose = (min: number, max: number) => min === max ? `It can only be at #${min}.` : `Choose #${min}–${max}.`

/** The positions an unpinned row may take: after the top pins and its part's earlier operation, before the bottom pins and its part's next one. */
export function allowedRange(entries: readonly QueueEntry[], key: string): { min: number; max: number } | undefined {
  const from = entries.findIndex((entry) => entry.key === key)
  if (from < 0 || entries[from].pin) return undefined
  const entry = entries[from]
  const rest = entries.filter((_, index) => index !== from)
  let low = 0
  let high = rest.length
  rest.forEach((other, index) => {
    if (other.pin === 'top' || (other.partId === entry.partId && other.index < entry.index)) low = Math.max(low, index + 1)
    if (other.pin === 'bottom' || (other.partId === entry.partId && other.index > entry.index)) high = Math.min(high, index)
  })
  return low <= high ? { min: low + 1, max: high + 1 } : undefined
}

/** Why a row cannot go to a position, in words; undefined when it can. */
export function moveIssue(entries: readonly QueueEntry[], key: string, position: number): string | undefined {
  const from = entries.findIndex((entry) => entry.key === key)
  if (from < 0) return 'This operation is no longer in the plan. Refresh the list.'
  const entry = entries[from]
  if (entry.pin) return `Unpin ${op(entry.index)} before moving it.`
  const range = allowedRange(entries, key)
  if (!range) return 'This operation cannot move until the plan is refreshed.'
  if (!Number.isInteger(position)) return `Enter a whole number. ${choose(range.min, range.max)}`
  if (position === from + 1) return `It is already at #${position}.`
  if (position >= range.min && position <= range.max) return undefined
  if (position < 1 || position > entries.length) return `There is no #${position}. ${choose(range.min, range.max)}`
  // The row that stops it, numbered as PPC sees the list now.
  const rest = entries.filter((_, index) => index !== from)
  const blocker = position < range.min ? rest[range.min - 2] : rest[range.max - 1]
  const at = entries.indexOf(blocker) + 1
  if (blocker.partId === entry.partId)
    return `${op(entry.index)} must stay ${blocker.index < entry.index ? 'after' : 'before'} ${op(blocker.index)} (#${at}). ${choose(range.min, range.max)}`
  return `#${at} is pinned to the ${blocker.pin}. ${choose(range.min, range.max)}`
}

/** The list with one unpinned row moved to a position, or why it cannot go there. */
export function moveTo<T extends QueueEntry>(entries: readonly T[], key: string, position: number): QueueResult<T> {
  const issue = moveIssue(entries, key, position)
  if (issue) return { issue }
  const from = entries.findIndex((entry) => entry.key === key)
  const next = entries.filter((_, index) => index !== from)
  next.splice(position - 1, 0, entries[from])
  return { entries: next }
}

/** Why a row cannot be pinned (or unpinned); undefined when it can. */
export function pinIssue(entries: readonly QueueEntry[], key: string, pin: QueuePin | null): string | undefined {
  const entry = entries.find((item) => item.key === key)
  if (!entry) return 'This operation is no longer in the plan. Refresh the list.'
  if ((entry.pin ?? null) === pin) return pin ? `It is already pinned to the ${pin}.` : 'It is not pinned.'
  const siblings = entries.filter((item) => item.partId === entry.partId && item.key !== key)
  if (pin === 'top') {
    const loose = siblings.filter((item) => item.index < entry.index && item.pin !== 'top')
    if (loose.length) return `Pin ${op(loose[0].index)} to the top first.`
  }
  if (pin === 'bottom') {
    const loose = siblings.filter((item) => item.index > entry.index && item.pin !== 'bottom')
    if (loose.length) return `Pin ${op(loose[loose.length - 1].index)} to the bottom first.`
  }
  if (!pin && entry.pin === 'top') {
    const held = siblings.filter((item) => item.index > entry.index && item.pin === 'top')
    if (held.length) return `Unpin ${op(held[held.length - 1].index)} first.`
  }
  if (!pin && entry.pin === 'bottom') {
    const held = siblings.filter((item) => item.index < entry.index && item.pin === 'bottom')
    if (held.length) return `Unpin ${op(held[0].index)} first.`
  }
  return undefined
}

/**
 * Pinning to the top puts a row last among the top pins; to the bottom, first among the bottom pins.
 * Unpinning puts it just inside the unpinned rows, next to the pins it left.
 */
export function pinTo<T extends QueueEntry>(entries: readonly T[], key: string, pin: QueuePin | null): QueueResult<T> {
  const issue = pinIssue(entries, key, pin)
  if (issue) return { issue }
  const entry = entries.find((item) => item.key === key)!
  const rest = entries.filter((item) => item.key !== key)
  const { pin: _pin, ...plain } = entry
  const moved = (pin ? { ...plain, pin } : plain) as T
  const tops = rest.filter((item) => item.pin === 'top').length
  const firstBottom = rest.findIndex((item) => item.pin === 'bottom')
  const bottomStart = firstBottom < 0 ? rest.length : firstBottom
  const at = pin === 'top' || (!pin && entry.pin === 'top') ? tops : bottomStart
  rest.splice(at, 0, moved)
  return { entries: rest }
}
