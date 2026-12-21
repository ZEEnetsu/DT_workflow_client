import type { DeviceAssignment, DeviceRecord, DeviceSighting, DeviceStatus } from './device.js'
import type { EventContext, IdentityEvent } from './events.js'
import type { SecuritySettings } from './security-settings.js'
import type { User } from './user.js'
import type { Role } from './access.js'

/** Server-side session; `id` is the SHA-256 of the cookie token, so a leaked table can't sign anyone in. */
export interface Session {
  id: string
  userId: string
  createdAt: Date
  expiresAt: Date
  lastUsedAt: Date
  ip: string | null
  userAgent: string | null
  /** The device that signed in; null when the device lock was off (or the browser sent no proof in Watch mode). */
  deviceId: string | null
  /** Last time the device key signed a check for this session. */
  deviceProvedAt: Date | null
  /** Password must be changed before anything else. */
  restricted: boolean
  /** A Director's selected business workspace for this login session. */
  activeRole?: Role | null
}

export type SessionChanges = Partial<Pick<Session, 'lastUsedAt' | 'expiresAt' | 'deviceId' | 'deviceProvedAt' | 'restricted' | 'activeRole'>>

export interface UserRepository {
  findById(id: string): Promise<User | null>
  findByLoginId(loginId: string): Promise<User | null>
  /** The login that belongs to an employee record, if any. */
  findByEmployeeId(employeeId: string): Promise<User | null>
  list(): Promise<User[]>
  /** Inserts or updates the user and its roles together. */
  save(user: User): Promise<void>
  /** Removes the account; its roles, sessions, device links and password history go with it. */
  delete(id: string): Promise<void>
  countActiveDevelopers(): Promise<number>
}

export interface SessionRepository {
  create(session: Session): Promise<void>
  find(id: string): Promise<Session | null>
  update(id: string, changes: SessionChanges): Promise<void>
  delete(id: string): Promise<void>
  /** Signs the user out everywhere, optionally keeping one session (the one changing the password). */
  deleteForUser(userId: string, keepSessionId?: string): Promise<number>
  /** Ends every session on a device, or only one account's sessions there. */
  deleteForDevice(deviceId: string, userId?: string): Promise<number>
  /** Everyone, except optionally the caller's own session. */
  deleteAll(keepSessionId?: string): Promise<number>
  deleteExpired(now: Date): Promise<number>
}

export interface DeviceRepository {
  findById(id: string): Promise<DeviceRecord | null>
  findByThumbprint(thumbprint: string): Promise<DeviceRecord | null>
  /** A pending or changed device holding this code. */
  findByRequestCode(code: string): Promise<DeviceRecord | null>
  list(): Promise<DeviceRecord[]>
  /** Inserts or updates. */
  save(device: DeviceRecord): Promise<void>
  /**
   * Applies the changes only while the device still has `status`; false when someone (a Developer approving or
   * revoking it) changed it first. Keeps a browser's routine check from overwriting a decision made meanwhile.
   */
  updateIfStatus(id: string, status: DeviceStatus, changes: Partial<Omit<DeviceRecord, 'id' | 'thumbprint' | 'createdAt'>>): Promise<boolean>
  /** Open requests from one IP (or from everyone). */
  countPending(ip?: string | null): Promise<number>
  /** Requests past their 24 hours: requested-only devices are removed, devices seen at sign-in go back to "seen". */
  expireRequests(now: Date): Promise<number>
  assignments(): Promise<DeviceAssignment[]>
  isAssigned(deviceId: string, userId: string): Promise<boolean>
  /** Adds and removes links in one transaction. */
  changeAssignments(changes: { add: { deviceId: string; userId: string }[]; remove: { deviceId: string; userId: string }[] }, by: string | null, now: Date): Promise<void>
  recordSighting(deviceId: string, userId: string, now: Date): Promise<void>
  sightings(): Promise<DeviceSighting[]>
}

export interface SettingsRepository {
  get(): Promise<SecuritySettings>
  save(settings: SecuritySettings, by: string | null, now: Date): Promise<void>
}

export interface PasswordHistoryRepository {
  /** Newest first. */
  recent(userId: string, count: number): Promise<string[]>
  add(userId: string, passwordHash: string, now: Date): Promise<void>
}

export interface PasswordHasher {
  hash(password: string): Promise<string>
  verify(hash: string, password: string): Promise<boolean>
}

export interface AuthEventRow {
  id: string
  type: string
  userId: string | null
  loginId: string
  actorId: string | null
  deviceId: string | null
  ip: string | null
  userAgent: string | null
  detail: Record<string, unknown> | null
  at: Date
}

export interface AuthEventQuery {
  types?: readonly string[]
  userId?: string
  deviceId?: string
  from?: Date
  to?: Date
  limit: number
  offset: number
}

export interface AuthEventLog {
  record(events: readonly IdentityEvent[], context?: EventContext): Promise<void>
  /** Newest first. */
  query(filter: AuthEventQuery): Promise<{ rows: AuthEventRow[]; total: number }>
}
