import type { NotificationItem, NotificationSeverity } from '../../lib/notifications-api'

/** What a tab saw last time, per notice: enough to tell a new or re-raised notice from a quiet text update. */
export type Snapshot = ReadonlyMap<string, { createdAt: string; severity: NotificationSeverity }>
export interface Arrivals { snapshot: Snapshot; fresh: NotificationItem[]; urgent: boolean }
/** The server sends the newest 100 (see the notification routes). */
export const LIST_LIMIT = 100

// ISO times from the server compare as text.
const oldestOf = (snapshot: Snapshot) => { let oldest = ''; for (const { createdAt } of snapshot.values()) if (!oldest || createdAt < oldest) oldest = createdAt; return oldest }

/**
 * Which notices just arrived. The first list a tab sees (`previous` null) only sets the baseline, so signing in or
 * reloading never sounds for what is already there. After that an unread notice counts when it is new, when it was
 * raised again (the server keeps its id but moves `createdAt`), or when a reminder turns overdue. Reminder text the
 * reminder job rewrites in place keeps its `createdAt` and stays quiet. When the last list was full, an unknown notice
 * no newer than its oldest is one moving back inside the cut-off, not an arrival.
 */
export function diffArrivals(previous: Snapshot | null, items: readonly NotificationItem[]): Arrivals {
  const snapshot = new Map(items.map((item) => [item.id, { createdAt: item.createdAt, severity: item.severity }]))
  if (!previous) return { snapshot, fresh: [], urgent: false }
  const cutOff = previous.size >= LIST_LIMIT ? oldestOf(previous) : ''
  const fresh = items.filter((item) => {
    if (item.read) return false
    const before = previous.get(item.id)
    if (!before) return !cutOff || item.createdAt > cutOff
    return before.createdAt !== item.createdAt || (item.severity === 'danger' && before.severity !== 'danger')
  })
  return { snapshot, fresh, urgent: fresh.some((item) => item.severity === 'danger') }
}

/** One key per arrival, for tabs that cannot coordinate and must agree who already sounded. Ids and times only. */
export const arrivalKey = (item: NotificationItem) => `${item.id}@${item.createdAt}@${item.severity}`
