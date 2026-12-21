import type { Fingerprint } from '../../domain/device-proof'
import type { Role } from '../../state/auth'
import type { LockMode } from '../device/device-identity'

export type DeviceStatus = 'seen' | 'pending' | 'approved' | 'changed' | 'revoked'
export interface FingerprintChange { key: string; label: string; from: string; to: string; locking: boolean }
export interface DeviceRow {
  id: string
  name: string | null
  status: DeviceStatus
  summary: string
  requesterName: string | null
  requesterNote: string | null
  requestCode: string | null
  requestExpiresAt: string | null
  fingerprint: Fingerprint
  changes: FingerprintChange[]
  firstIp: string | null
  lastIp: string | null
  userAgent: string | null
  lastSeenAt: string
  lastSignInAt: string | null
  createdAt: string
  approvedAt: string | null
  approvedBy: string | null
  revokedAt: string | null
  accountIds: string[]
  seenAccountIds: string[]
  unused: boolean
}
export interface AccountLite { id: string; loginId: string; displayName: string; roles: Role[]; status: 'active' | 'disabled' }
export interface Overview { mode: LockMode; currentDeviceId: string | null; devices: DeviceRow[]; accounts: AccountLite[] }

export interface AllowedHours { days: number[]; from: string; to: string }
export interface Account {
  id: string
  loginId: string
  displayName: string
  email: string | null
  roles: Role[]
  status: 'active' | 'disabled'
  lockedUntil: string | null
  mustChangePassword: boolean
  allowedIps: string[]
  allowedHours: AllowedHours | null
  createdAt: string
  deviceIds: string[]
  /** The employee record the login belongs to; null for Developer and Job floor screen logins and older unlinked ones. */
  employeeId: string | null
}

/** An employee record as the Developer sees it, to make or link a login: no phone or address. */
export interface EmployeeChoice {
  id: string; empId: string; name: string; email: string | null
  /** A key from the employee role list; null while an older record has no listed role. */
  role: string | null
  /** Not on hold and not deleted. */
  active: boolean
  /** The app role its login gets; null when its role is kept on record only. */
  loginRole: Role | null
  hasLogin: boolean
  /** Why it can't have a working login now; null when it can. */
  problem: string | null
}

export interface SecuritySettings {
  mode: LockMode
  password: { minLength: number; requireLetterAndNumber: boolean; expiryDays: number; historyCount: number }
  lockout: { maxFailedAttempts: number; windowMinutes: number; lockMinutes: number }
}
export interface SettingsView { settings: SecuritySettings; accountsWithoutDevice: { id: string; loginId: string; displayName: string }[]; currentDeviceReady: boolean }

export interface LogRow {
  id: string
  type: string
  at: string
  loginId: string
  ip: string | null
  userAgent: string | null
  detail: Record<string, unknown> | null
  user: { id: string; loginId: string; displayName: string } | null
  actor: { id: string; loginId: string } | null
  device: { id: string; name: string | null } | null
}
export interface LogPage { total: number; rows: LogRow[] }
export interface LogFilter { types?: string[]; userId?: string; deviceId?: string; from?: string; to?: string; offset?: number; limit?: number }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/developer${path}`, {
    method, credentials: 'same-origin', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Request failed (${response.status}).`)
  return result as T
}

export const loadOverview = () => call<Overview>('/devices')
export const approveDevice = (id: string, name: string, accountIds: string[]) => call<DeviceRow>(`/devices/${id}/approve`, 'POST', { name, accountIds })
export const approveSeen = (items: { deviceId: string; name: string; accountIds: string[] }[]) => call<Overview>('/devices/approve-seen', 'POST', { items })
export const renameDevice = (id: string, name: string) => call<DeviceRow>(`/devices/${id}`, 'PUT', { name })
export const setDeviceAccounts = (id: string, accountIds: string[]) => call<DeviceRow>(`/devices/${id}/accounts`, 'PUT', { accountIds })
export const revokeDevice = (id: string) => call<DeviceRow>(`/devices/${id}/revoke`, 'POST')
export const signOutDevice = (id: string) => call<{ sessionsEnded: number }>(`/devices/${id}/sign-out`, 'POST')
export const saveMatrix = (changes: { deviceId: string; userId: string; assigned: boolean }[]) => call<Overview>('/matrix', 'PUT', { changes })

export const loadAccounts = () => call<Account[]>('/users')
export const loadEmployees = () => call<EmployeeChoice[]>('/employees')
/** A staff login for an employee: its login ID is the EMP Id, its name, email and role the record's. */
export const createEmployeeLogin = (input: { employeeId: string; password: string; mustChangePassword?: boolean }) =>
  call<Account>('/users', 'POST', { kind: 'employee', ...input, password: input.password || undefined })
/** The shared Job floor screen login, kept outside the employee directory. */
export const createScreenLogin = (input: { loginId: string; displayName: string; password: string; mustChangePassword?: boolean }) =>
  call<Account>('/users', 'POST', { kind: 'screen', ...input, password: input.password || undefined })
/** An older login joins its employee record: the EMP Id becomes its login ID, and it is signed out. */
export const linkEmployee = (id: string, employeeId: string) => call<Account>(`/users/${id}/link-employee`, 'POST', { employeeId })
export const setProfile = (id: string, profile: { loginId: string; displayName: string }) => call<Account>(`/users/${id}/profile`, 'PUT', profile)
export const deleteAccount = (id: string) => call<void>(`/users/${id}`, 'DELETE')
export const resetPassword = (id: string, password: string, mustChangePassword = true) => call<Account>(`/users/${id}/reset-password`, 'POST', { password: password || undefined, mustChangePassword })
export const setEmail = (id: string, email: string) => call<Account>(`/users/${id}/email`, 'PUT', { email: email.trim() })
export const setStatus = (id: string, status: 'active' | 'disabled') => call<Account>(`/users/${id}/status`, 'PUT', { status })
export const setUserDevices = (id: string, deviceIds: string[]) => call<Account>(`/users/${id}/devices`, 'PUT', { deviceIds })
export const setRules = (id: string, rules: { allowedIps: string[]; allowedHours: AllowedHours | null }) => call<Account>(`/users/${id}/rules`, 'PUT', rules)
export const signOutAccount = (id: string) => call<{ sessionsEnded: number }>(`/users/${id}/sign-out`, 'POST')
export const signOutEveryone = () => call<{ sessionsEnded: number }>('/sign-out-everyone', 'POST')

export const loadSettings = () => call<SettingsView>('/settings')
export const saveSettings = (settings: SecuritySettings) => call<SettingsView>('/settings', 'PUT', settings)

export function loadLog(filter: LogFilter = {}) {
  const query = new URLSearchParams()
  for (const type of filter.types ?? []) query.append('type', type)
  for (const key of ['userId', 'deviceId', 'from', 'to'] as const) if (filter[key]) query.set(key, filter[key]!)
  query.set('offset', String(filter.offset ?? 0))
  query.set('limit', String(filter.limit ?? 50))
  return call<LogPage>(`/log?${query}`)
}

/** Business roles the panel can give; Developer accounts are made on the server. */
export const BUSINESS_ROLES: { role: Role; label: string }[] = [
  { role: 'director', label: 'Director' }, { role: 'designer', label: 'Designer' }, { role: 'ppc', label: 'PPC' }, { role: 'quality', label: 'Quality' },
  { role: 'assembly', label: 'Assembly' }, { role: 'mechanist', label: 'Mechanist' }, { role: 'electrical', label: 'Electrical Head' }, { role: 'purchase', label: 'Purchase Major' }, { role: 'purchase_minor', label: 'Purchase Minor' }, { role: 'shopfloor', label: 'Job floor' },
]
export const ROLE_LABEL: Record<Role, string> = { developer: 'Developer', ...Object.fromEntries(BUSINESS_ROLES.map(({ role, label }) => [role, label])) } as Record<Role, string>

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** "31 Oct 2026, 14:05" in IST. */
export const istDateTime = (value: string | null | undefined) => value ? istTime.format(new Date(value)) : '—'
export const deviceName = (device: Pick<DeviceRow, 'name' | 'requesterName'>) => device.name ?? device.requesterName ?? 'Unnamed device'
