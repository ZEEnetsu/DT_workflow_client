import { randomUUID } from 'node:crypto'
import type { DeviceAssignment, DeviceRecord, DeviceSighting, DeviceStatus } from '../domain/device.js'
import type { EventContext, IdentityEvent } from '../domain/events.js'
import type {
  AuthEventLog, AuthEventQuery, AuthEventRow, DeviceRepository, PasswordHasher, PasswordHistoryRepository, Session, SessionChanges,
  SessionRepository, SettingsRepository, UserRepository,
} from '../domain/ports.js'
import { DEFAULT_SECURITY_SETTINGS, normalizeSecuritySettings, type SecuritySettings } from '../domain/security-settings.js'
import { User } from '../domain/user.js'

/** In-memory adapters for tests: same contracts as the Drizzle repositories, no database. */
export class MemoryUserRepository implements UserRepository {
  private rows = new Map<string, ReturnType<User['toProps']>>()

  /** `cascade` plays the database's ON DELETE CASCADE for the other in-memory stores. */
  constructor(private cascade: (id: string) => void | Promise<void> = () => {}) {}

  async findById(id: string) {
    const props = this.rows.get(id)
    return props ? User.restore(props) : null
  }

  async findByLoginId(loginId: string) {
    const props = [...this.rows.values()].find((row) => row.loginId === loginId)
    return props ? User.restore(props) : null
  }

  async findByEmployeeId(employeeId: string) {
    const props = [...this.rows.values()].find((row) => row.employeeId === employeeId)
    return props ? User.restore(props) : null
  }

  async list() {
    return [...this.rows.values()].sort((a, b) => a.loginId.localeCompare(b.loginId)).map((props) => User.restore(props))
  }

  async save(user: User) {
    this.rows.set(user.id, user.toProps())
  }

  async delete(id: string) {
    this.rows.delete(id)
    await this.cascade(id)
  }

  async countActiveDevelopers() {
    return [...this.rows.values()].filter((row) => row.status === 'active' && row.roles.includes('developer')).length
  }
}

export class MemorySessionRepository implements SessionRepository {
  readonly rows = new Map<string, Session>()

  async create(session: Session) { this.rows.set(session.id, { ...session }) }
  async find(id: string) {
    const row = this.rows.get(id)
    return row ? { ...row } : null
  }
  async update(id: string, changes: SessionChanges) {
    const row = this.rows.get(id)
    if (row) this.rows.set(id, { ...row, ...changes })
  }
  async delete(id: string) { this.rows.delete(id) }
  async deleteForUser(userId: string, keepSessionId?: string) {
    return this.remove((row) => row.userId === userId && row.id !== keepSessionId)
  }
  async deleteForDevice(deviceId: string, userId?: string) {
    return this.remove((row) => row.deviceId === deviceId && (!userId || row.userId === userId))
  }
  async deleteAll(keepSessionId?: string) {
    return this.remove((row) => row.id !== keepSessionId)
  }
  async deleteExpired(now: Date) {
    return this.remove((row) => row.expiresAt <= now)
  }
  private remove(match: (row: Session) => boolean) {
    let removed = 0
    for (const [id, row] of this.rows) if (match(row)) { this.rows.delete(id); removed++ }
    return removed
  }
}

const copyDevice = (device: DeviceRecord): DeviceRecord => ({
  ...device, publicKey: { ...device.publicKey }, fingerprint: { ...device.fingerprint }, pendingFingerprint: device.pendingFingerprint ? { ...device.pendingFingerprint } : null,
})
const pairKey = (deviceId: string, userId: string) => `${deviceId}|${userId}`

export class MemoryDeviceRepository implements DeviceRepository {
  readonly rows = new Map<string, DeviceRecord>()
  readonly links = new Map<string, DeviceAssignment>()
  readonly seen = new Map<string, DeviceSighting>()

  async findById(id: string) {
    const row = this.rows.get(id)
    return row ? copyDevice(row) : null
  }
  async findByThumbprint(thumbprint: string) {
    const row = [...this.rows.values()].find((device) => device.thumbprint === thumbprint)
    return row ? copyDevice(row) : null
  }
  async findByRequestCode(code: string) {
    const row = [...this.rows.values()].find((device) => device.requestCode === code)
    return row ? copyDevice(row) : null
  }
  async list() {
    return [...this.rows.values()].sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime()).map(copyDevice)
  }
  async save(device: DeviceRecord) {
    this.rows.set(device.id, copyDevice(device))
  }
  async updateIfStatus(id: string, status: DeviceStatus, changes: Partial<DeviceRecord>) {
    const row = this.rows.get(id)
    if (!row || row.status !== status) return false
    this.rows.set(id, copyDevice({ ...row, ...changes }))
    return true
  }
  async countPending(ip?: string | null) {
    return [...this.rows.values()].filter((device) => device.status === 'pending' && (ip === undefined || device.firstIp === ip)).length
  }
  async expireRequests(now: Date) {
    let expired = 0
    for (const device of this.rows.values()) {
      if (device.status !== 'pending' || !device.requestExpiresAt || device.requestExpiresAt > now) continue
      expired++
      if ([...this.seen.values()].some((sighting) => sighting.deviceId === device.id)) this.rows.set(device.id, { ...device, status: 'seen', requestCode: null, requestExpiresAt: null })
      else this.rows.delete(device.id)
    }
    return expired
  }
  async assignments() {
    return [...this.links.values()].map((link) => ({ ...link }))
  }
  async isAssigned(deviceId: string, userId: string) {
    return this.links.has(pairKey(deviceId, userId))
  }
  async changeAssignments(changes: { add: { deviceId: string; userId: string }[]; remove: { deviceId: string; userId: string }[] }, by: string | null, now: Date) {
    for (const { deviceId, userId } of changes.remove) this.links.delete(pairKey(deviceId, userId))
    for (const { deviceId, userId } of changes.add) {
      if (!this.links.has(pairKey(deviceId, userId))) this.links.set(pairKey(deviceId, userId), { deviceId, userId, assignedAt: now, assignedBy: by })
    }
  }
  async recordSighting(deviceId: string, userId: string, now: Date) {
    const existing = this.seen.get(pairKey(deviceId, userId))
    this.seen.set(pairKey(deviceId, userId), existing ? { ...existing, lastAt: now, count: existing.count + 1 } : { deviceId, userId, firstAt: now, lastAt: now, count: 1 })
  }
  async sightings() {
    return [...this.seen.values()].map((sighting) => ({ ...sighting }))
  }
  deleteForUser(userId: string) {
    for (const [key, link] of this.links) {
      if (link.userId === userId) this.links.delete(key)
      else if (link.assignedBy === userId) this.links.set(key, { ...link, assignedBy: null })
    }
    for (const [key, sighting] of this.seen) if (sighting.userId === userId) this.seen.delete(key)
    for (const [key, device] of this.rows) this.rows.set(key, {
      ...device, approvedBy: device.approvedBy === userId ? null : device.approvedBy, revokedBy: device.revokedBy === userId ? null : device.revokedBy,
    })
  }
}

export class MemorySettingsRepository implements SettingsRepository {
  /** Tests start in Watch mode like production: nothing is blocked, devices are recorded. */
  constructor(public value: SecuritySettings = structuredClone(DEFAULT_SECURITY_SETTINGS)) {}
  async get() { return normalizeSecuritySettings(structuredClone(this.value)) }
  async save(settings: SecuritySettings) { this.value = structuredClone(settings) }
}

export class MemoryPasswordHistory implements PasswordHistoryRepository {
  readonly rows: { userId: string; passwordHash: string; at: Date }[] = []
  async recent(userId: string, count: number) {
    return this.rows.filter((row) => row.userId === userId).sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, count).map((row) => row.passwordHash)
  }
  async add(userId: string, passwordHash: string, now: Date) { this.rows.push({ userId, passwordHash, at: now }) }
  deleteForUser(userId: string) { this.rows.splice(0, this.rows.length, ...this.rows.filter((row) => row.userId !== userId)) }
}

export class MemoryAuthEventLog implements AuthEventLog {
  readonly events: (IdentityEvent & EventContext & { id: string })[] = []
  clearUserReferences(userId: string) {
    for (const event of this.events) {
      if (event.userId === userId) delete event.userId
      if (event.actorId === userId) event.actorId = null
    }
  }
  async record(events: readonly IdentityEvent[], context: EventContext = {}) {
    this.events.push(...events.map((event) => ({ ...event, ...context, deviceId: event.deviceId ?? context.deviceId, id: randomUUID() })))
  }
  async query(filter: AuthEventQuery) {
    const matches = this.events.filter((event) => (!filter.types?.length || filter.types.includes(event.type))
      && (!filter.userId || event.userId === filter.userId)
      && (!filter.deviceId || event.deviceId === filter.deviceId)
      && (!filter.from || event.at >= filter.from)
      && (!filter.to || event.at < filter.to))
      .reverse()
    const rows: AuthEventRow[] = matches.slice(filter.offset, filter.offset + filter.limit).map((event) => ({
      id: event.id, type: event.type, userId: event.userId ?? null, loginId: event.loginId, actorId: event.actorId ?? null, deviceId: event.deviceId ?? null,
      ip: event.ip ?? null, userAgent: event.userAgent ?? null, detail: event.detail ?? null, at: event.at,
    }))
    return { rows, total: matches.length }
  }
}

/** Fast stand-in for argon2 in tests. */
export const plainTextHasher: PasswordHasher = {
  hash: async (password) => `plain:${password}`,
  verify: async (stored, password) => stored === `plain:${password}`,
}
