import { and, count, desc, eq, gte, inArray, isNotNull, lt, lte, ne, notExists, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../../../shared/infrastructure/db/client.js'
import type { Role } from '../domain/access.js'
import type { DeviceRecord, DeviceStatus } from '../domain/device.js'
import type { EventContext, IdentityEvent } from '../domain/events.js'
import type {
  AuthEventLog, AuthEventQuery, DeviceRepository, PasswordHistoryRepository, Session, SessionChanges, SessionRepository, SettingsRepository, UserRepository,
} from '../domain/ports.js'
import { DEFAULT_SECURITY_SETTINGS, normalizeSecuritySettings, type SecuritySettings } from '../domain/security-settings.js'
import { User } from '../domain/user.js'
import { authEvents, deviceAccounts, devices, deviceSightings, passwordHistory, securitySettings, sessions, userRoles, users } from './schema.js'

type UserRow = typeof users.$inferSelect

export class DrizzleUserRepository implements UserRepository {
  constructor(private db: Database) {}

  async findById(id: string) {
    return this.one(await this.db.select().from(users).where(eq(users.id, id)).limit(1))
  }

  async findByLoginId(loginId: string) {
    return this.one(await this.db.select().from(users).where(eq(users.loginId, loginId)).limit(1))
  }

  async findByEmployeeId(employeeId: string) {
    return this.one(await this.db.select().from(users).where(eq(users.employeeId, employeeId)).limit(1))
  }

  async list() {
    return this.hydrate(await this.db.select().from(users).orderBy(users.loginId))
  }

  async save(user: User) {
    const props = user.toProps()
    const { roles, ...row } = props
    const { id: _id, createdAt: _createdAt, ...changes } = row
    await this.db.transaction(async (tx) => {
      await tx.insert(users).values(row).onConflictDoUpdate({ target: users.id, set: changes })
      await tx.delete(userRoles).where(eq(userRoles.userId, props.id))
      await tx.insert(userRoles).values(roles.map((role) => ({ userId: props.id, role })))
    })
  }

  async delete(id: string) {
    // Foreign keys cascade to roles, sessions, device links, sightings, password history and notification reads;
    // auth_events, devices and settings keep their rows with the reference set to null.
    await this.db.delete(users).where(eq(users.id, id))
  }

  async countActiveDevelopers() {
    const [result] = await this.db
      .select({ count: sql<number>`count(distinct ${users.id})::int` })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .where(and(eq(users.status, 'active'), eq(userRoles.role, 'developer')))
    return result?.count ?? 0
  }

  private async one(rows: UserRow[]) {
    return (await this.hydrate(rows))[0] ?? null
  }

  private async hydrate(rows: UserRow[]) {
    if (!rows.length) return []
    const roleRows = await this.db.select().from(userRoles).where(inArray(userRoles.userId, rows.map((row) => row.id)))
    const rolesByUser = new Map<string, Role[]>()
    for (const { userId, role } of roleRows) rolesByUser.set(userId, [...(rolesByUser.get(userId) ?? []), role])
    return rows.map((row) => User.restore({ ...row, roles: rolesByUser.get(row.id) ?? [] }))
  }
}

export class DrizzleSessionRepository implements SessionRepository {
  constructor(private db: Database) {}

  async create(session: Session) {
    await this.db.insert(sessions).values(session)
  }

  async find(id: string) {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.id, id)).limit(1)
    return row ?? null
  }

  async update(id: string, changes: SessionChanges) {
    if (Object.keys(changes).length) await this.db.update(sessions).set(changes).where(eq(sessions.id, id))
  }

  async delete(id: string) {
    await this.db.delete(sessions).where(eq(sessions.id, id))
  }

  async deleteForUser(userId: string, keepSessionId?: string) {
    return this.remove(keepSessionId ? and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId))! : eq(sessions.userId, userId))
  }

  async deleteForDevice(deviceId: string, userId?: string) {
    return this.remove(userId ? and(eq(sessions.deviceId, deviceId), eq(sessions.userId, userId))! : eq(sessions.deviceId, deviceId))
  }

  async deleteAll(keepSessionId?: string) {
    return this.remove(keepSessionId ? ne(sessions.id, keepSessionId) : sql`true`)
  }

  async deleteExpired(now: Date) {
    return this.remove(lte(sessions.expiresAt, now))
  }

  private async remove(where: SQL) {
    return (await this.db.delete(sessions).where(where).returning({ id: sessions.id })).length
  }
}

export class DrizzleDeviceRepository implements DeviceRepository {
  constructor(private db: Database) {}

  async findById(id: string) {
    const [row] = await this.db.select().from(devices).where(eq(devices.id, id)).limit(1)
    return row ?? null
  }

  async findByThumbprint(thumbprint: string) {
    const [row] = await this.db.select().from(devices).where(eq(devices.thumbprint, thumbprint)).limit(1)
    return row ?? null
  }

  async findByRequestCode(code: string) {
    const [row] = await this.db.select().from(devices).where(eq(devices.requestCode, code)).limit(1)
    return row ?? null
  }

  async list() {
    return this.db.select().from(devices).orderBy(desc(devices.lastSeenAt))
  }

  async save(device: DeviceRecord) {
    const { id: _id, createdAt: _createdAt, thumbprint: _thumbprint, ...changes } = device
    await this.db.insert(devices).values(device).onConflictDoUpdate({ target: devices.id, set: changes })
  }

  async updateIfStatus(id: string, status: DeviceStatus, changes: Partial<DeviceRecord>) {
    const updated = await this.db.update(devices).set(changes).where(and(eq(devices.id, id), eq(devices.status, status))).returning({ id: devices.id })
    return updated.length > 0
  }

  async countPending(ip?: string | null) {
    const where = ip === undefined ? eq(devices.status, 'pending') : and(eq(devices.status, 'pending'), ip === null ? sql`${devices.firstIp} is null` : eq(devices.firstIp, ip))
    const [result] = await this.db.select({ count: count() }).from(devices).where(where)
    return result?.count ?? 0
  }

  async expireRequests(now: Date) {
    return this.db.transaction(async (tx) => {
      const expired = and(eq(devices.status, 'pending'), isNotNull(devices.requestExpiresAt), lte(devices.requestExpiresAt, now))!
      const seenAtSignIn = sql`exists (select 1 from ${deviceSightings} where ${deviceSightings.deviceId} = ${devices.id})`
      const reverted = await tx.update(devices).set({ status: 'seen', requestCode: null, requestExpiresAt: null }).where(and(expired, seenAtSignIn)).returning({ id: devices.id })
      const removed = await tx.delete(devices).where(and(expired, notExists(tx.select({ one: sql`1` }).from(deviceSightings).where(eq(deviceSightings.deviceId, devices.id))))).returning({ id: devices.id })
      return reverted.length + removed.length
    })
  }

  async assignments() {
    return this.db.select().from(deviceAccounts)
  }

  async isAssigned(deviceId: string, userId: string) {
    const [row] = await this.db.select({ deviceId: deviceAccounts.deviceId }).from(deviceAccounts).where(and(eq(deviceAccounts.deviceId, deviceId), eq(deviceAccounts.userId, userId))).limit(1)
    return !!row
  }

  async changeAssignments(changes: { add: { deviceId: string; userId: string }[]; remove: { deviceId: string; userId: string }[] }, by: string | null, now: Date) {
    await this.db.transaction(async (tx) => {
      if (changes.remove.length) {
        await tx.delete(deviceAccounts).where(or(...changes.remove.map(({ deviceId, userId }) => and(eq(deviceAccounts.deviceId, deviceId), eq(deviceAccounts.userId, userId)))))
      }
      if (changes.add.length) {
        await tx.insert(deviceAccounts).values(changes.add.map(({ deviceId, userId }) => ({ deviceId, userId, assignedAt: now, assignedBy: by }))).onConflictDoNothing()
      }
    })
  }

  async recordSighting(deviceId: string, userId: string, now: Date) {
    await this.db.insert(deviceSightings).values({ deviceId, userId, firstAt: now, lastAt: now, count: 1 })
      .onConflictDoUpdate({ target: [deviceSightings.deviceId, deviceSightings.userId], set: { lastAt: now, count: sql`${deviceSightings.count} + 1` } })
  }

  async sightings() {
    return this.db.select().from(deviceSightings)
  }
}

export class DrizzleSettingsRepository implements SettingsRepository {
  constructor(private db: Database) {}

  async get() {
    const [row] = await this.db.select().from(securitySettings).where(eq(securitySettings.id, 1)).limit(1)
    return normalizeSecuritySettings(row?.value ?? DEFAULT_SECURITY_SETTINGS)
  }

  async save(settings: SecuritySettings, by: string | null, now: Date) {
    await this.db.insert(securitySettings).values({ id: 1, value: settings, updatedAt: now, updatedBy: by })
      .onConflictDoUpdate({ target: securitySettings.id, set: { value: settings, updatedAt: now, updatedBy: by } })
  }
}

/** Keeps the newest 24 hashes per account: the most the rules can ask for. */
const HISTORY_KEEP = 24

export class DrizzlePasswordHistory implements PasswordHistoryRepository {
  constructor(private db: Database) {}

  async recent(userId: string, limit: number) {
    if (limit <= 0) return []
    const rows = await this.db.select({ hash: passwordHistory.passwordHash }).from(passwordHistory).where(eq(passwordHistory.userId, userId)).orderBy(desc(passwordHistory.createdAt)).limit(limit)
    return rows.map((row) => row.hash)
  }

  async add(userId: string, passwordHash: string, now: Date) {
    await this.db.transaction(async (tx) => {
      await tx.insert(passwordHistory).values({ userId, passwordHash, createdAt: now })
      const keep = tx.select({ id: passwordHistory.id }).from(passwordHistory).where(eq(passwordHistory.userId, userId)).orderBy(desc(passwordHistory.createdAt)).limit(HISTORY_KEEP)
      await tx.delete(passwordHistory).where(and(eq(passwordHistory.userId, userId), sql`${passwordHistory.id} not in (${keep})`))
    })
  }
}

export class DrizzleAuthEventLog implements AuthEventLog {
  constructor(private db: Database) {}

  async record(events: readonly IdentityEvent[], context: EventContext = {}) {
    if (!events.length) return
    await this.db.insert(authEvents).values(events.map((event) => ({
      userId: event.userId ?? null, loginId: event.loginId, type: event.type, ip: context.ip ?? null, userAgent: context.userAgent ?? null,
      actorUserId: context.actorId ?? null, deviceId: event.deviceId ?? context.deviceId ?? null, detail: event.detail ?? null, createdAt: event.at,
    })))
  }

  async query(filter: AuthEventQuery) {
    const conditions = [
      filter.types?.length ? inArray(authEvents.type, [...filter.types]) : undefined,
      filter.userId ? eq(authEvents.userId, filter.userId) : undefined,
      filter.deviceId ? eq(authEvents.deviceId, filter.deviceId) : undefined,
      filter.from ? gte(authEvents.createdAt, filter.from) : undefined,
      filter.to ? lt(authEvents.createdAt, filter.to) : undefined,
    ].filter((condition): condition is SQL => !!condition)
    const where = conditions.length ? and(...conditions) : undefined
    const [rows, [total]] = await Promise.all([
      this.db.select().from(authEvents).where(where).orderBy(desc(authEvents.createdAt), desc(authEvents.id)).limit(filter.limit).offset(filter.offset),
      this.db.select({ count: count() }).from(authEvents).where(where),
    ])
    return {
      rows: rows.map((row) => ({
        id: row.id, type: row.type, userId: row.userId, loginId: row.loginId, actorId: row.actorUserId, deviceId: row.deviceId,
        ip: row.ip, userAgent: row.userAgent, detail: row.detail as Record<string, unknown> | null, at: row.createdAt,
      })),
      total: total?.count ?? 0,
    }
  }
}
