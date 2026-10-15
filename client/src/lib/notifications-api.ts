export type NotificationSeverity = 'info' | 'warning' | 'danger'
/** Roles with a notification bell and the daily reminder email. */
export const NOTIFIED_ROLES = ['director', 'designer', 'ppc', 'quality', 'assembly'] as const
export type NotifiedRole = (typeof NOTIFIED_ROLES)[number]
export const isNotified = (roles: readonly string[] = []) => roles.some((role) => (NOTIFIED_ROLES as readonly string[]).includes(role))
export interface NotificationItem {
  id: string
  role: NotifiedRole
  /** `reminder` stays open until the work is done; `update` is a hand-off from another role. */
  kind: 'update' | 'reminder'
  type: string
  severity: NotificationSeverity
  title: string
  body: string
  /** App route that opens the work. */
  link: string
  machineCode: string | null
  createdAt: string
  read: boolean
}
export interface NotificationList { unread: number; items: NotificationItem[] }

async function checked(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new Error(body?.error ?? `Request failed (${response.status}).`)
}
const post = (path: string, body?: unknown) => fetch(path, { method: 'POST', credentials: 'same-origin', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })

export async function listNotifications(): Promise<NotificationList> {
  return checked(await fetch('/api/notifications', { credentials: 'same-origin' })).then((response) => response.json())
}
export async function markNotificationsRead(ids: string[]) {
  await checked(await post('/api/notifications/read', { ids }))
}
export async function markAllNotificationsRead() {
  await checked(await post('/api/notifications/read-all'))
}
