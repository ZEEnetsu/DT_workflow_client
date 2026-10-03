import { and, eq, inArray, lte, ne, sql } from 'drizzle-orm'
import type { Database } from '../../../shared/infrastructure/db/client.js'
import type { Role } from '../domain/access.js'
import type { IdentityEvent } from '../domain/events.js'
import type { AuthEventLog, Session, SessionRepository, UserRepository } from '../domain/ports.js'
import { User } from '../domain/user.js'
import { authEvents, sessions, userRoles, users } from './schema.js'

type UserRow = typeof users.$inferSelect

export class DrizzleUserRepository implements UserRepository {
  constructor(private db: Database) {}

  async findById(id: string) {
    return this.one(await this.db.select().from(users).where(eq(users.id, id)).limit(1))
  }

  async findByLoginId(loginId: string) {
    return this.one(await this.db.select().from(users).where(eq(users.loginId, loginId)).limit(1))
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

  async countActiveAdmins() {
    const [result] = await this.db
      .select({ count: sql<number>`count(distinct ${users.id})::int` })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .where(and(eq(users.status, 'active'), eq(userRoles.role, 'admin')))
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

  async update(id: string, changes: Pick<Session, 'lastUsedAt' | 'expiresAt'>) {
    await this.db.update(sessions).set(changes).where(eq(sessions.id, id))
  }

  async delete(id: string) {
    await this.db.delete(sessions).where(eq(sessions.id, id))
  }

  async deleteForUser(userId: string, keepSessionId?: string) {
    await this.db.delete(sessions).where(keepSessionId ? and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)) : eq(sessions.userId, userId))
  }

  async deleteExpired(now: Date) {
    const removed = await this.db.delete(sessions).where(lte(sessions.expiresAt, now)).returning({ id: sessions.id })
    return removed.length
  }
}

export class DrizzleAuthEventLog implements AuthEventLog {
  constructor(private db: Database) {}

  async record(events: readonly IdentityEvent[], context: { ip?: string | null } = {}) {
    if (!events.length) return
    await this.db.insert(authEvents).values(events.map((event) => ({
      userId: event.userId ?? null, loginId: event.loginId, type: event.type, ip: context.ip ?? null, detail: event.detail ?? null, createdAt: event.at,
    })))
  }
}
