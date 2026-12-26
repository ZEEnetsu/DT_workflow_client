/** Roles that receive notices. Admin and the roles without screens get none. Purchase is Purchase Major (STD). */
export const NOTIFY_ROLES = ['director', 'designer', 'ppc', 'quality', 'assembly', 'electrical', 'purchase'] as const
export type NotifyRole = (typeof NOTIFY_ROLES)[number]
export const notifyRolesOf = (roles: readonly string[]) => NOTIFY_ROLES.filter((role) => roles.includes(role))

export type Severity = 'info' | 'warning' | 'danger'

/**
 * `update`: a hand-off from another role; it stays as history.
 * `reminder`: open while its condition holds, identified by `dedupeKey`, resolved by the reminder job.
 */
export interface Notice {
  role: NotifyRole
  kind: 'update' | 'reminder'
  type: string
  severity: Severity
  title: string
  body: string
  /** Client route that opens the work. */
  link: string
  machineCode?: string
  dedupeKey?: string
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** "3 parts (5069-001-001, 5069-001-002 +1 more)". */
export function partList(partNos: readonly string[]) {
  const sorted = [...new Set(partNos)].sort()
  const shown = sorted.slice(0, 3).join(', ')
  return `${plural(sorted.length, 'part')} (${shown}${sorted.length > 3 ? ` +${sorted.length - 3} more` : ''})`
}
