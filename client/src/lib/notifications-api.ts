export type NotificationSeverity = 'info' | 'warning' | 'danger'
/** Roles with a notification bell and the daily reminder email. */
export const NOTIFIED_ROLES = ['director', 'designer', 'ppc', 'quality', 'assembly', 'electrical', 'purchase'] as const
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

export type NotificationFetch = { status: 'unchanged' } | { status: 'ok'; list: NotificationList; etag: string | null }

/**
 * With the last answer's ETag, an unchanged list comes back as 304 (no body to download or parse). `background`
 * marks a poll from a hidden tab, which must not keep the session alive.
 */
export async function listNotifications({ etag, background = false }: { etag?: string | null; background?: boolean } = {}): Promise<NotificationFetch> {
  const headers: Record<string, string> = {}
  if (etag) headers['If-None-Match'] = etag
  if (background) headers['X-Background'] = '1'
  // no-store: the browser neither keeps this per-person data nor answers from its own cache, so a 304 reaches us.
  const response = await fetch('/api/notifications', { credentials: 'same-origin', cache: 'no-store', headers })
  // A 304 is not `ok`, so it is handled before `checked`.
  if (response.status === 304) return { status: 'unchanged' }
  const body: unknown = await (await checked(response)).json()
  const list = parseNotificationList(body)
  if (!list) throw new Error('The notification list could not be read.')
  return { status: 'ok', list, etag: response.headers.get('ETag') }
}

const KINDS: readonly unknown[] = ['update', 'reminder']
const SEVERITIES: readonly unknown[] = ['info', 'warning', 'danger']
const isItem = (value: unknown): value is NotificationItem => {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && KINDS.includes(item.kind) && SEVERITIES.includes(item.severity)
    && typeof item.role === 'string' && typeof item.type === 'string' && typeof item.title === 'string' && typeof item.body === 'string' && typeof item.createdAt === 'string' && typeof item.read === 'boolean'
    && (item.machineCode === null || typeof item.machineCode === 'string')
    // Links open with the router: only paths inside this app.
    && typeof item.link === 'string' && item.link.startsWith('/') && !item.link.startsWith('//')
}
/** The list as the bell trusts it: from the server, or from another tab of this app. Anything else is rejected. */
export function parseNotificationList(value: unknown): NotificationList | null {
  if (!value || typeof value !== 'object') return null
  const { unread, items } = value as Record<string, unknown>
  if (typeof unread !== 'number' || !Array.isArray(items) || items.length > 200 || !items.every(isItem)) return null
  return { unread, items }
}
export async function markNotificationsRead(ids: string[]) {
  await checked(await post('/api/notifications/read', { ids }))
}
export async function markAllNotificationsRead() {
  await checked(await post('/api/notifications/read-all'))
}
