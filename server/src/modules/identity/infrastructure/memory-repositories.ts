import type { IdentityEvent } from '../domain/events.js'
import type { AuthEventLog, PasswordHasher, Session, SessionRepository, UserRepository } from '../domain/ports.js'
import { User } from '../domain/user.js'

/** In-memory adapters for tests: same contracts as the Drizzle repositories, no database. */
export class MemoryUserRepository implements UserRepository {
  private rows = new Map<string, ReturnType<User['toProps']>>()

  async findById(id: string) {
    const props = this.rows.get(id)
    return props ? User.restore(props) : null
  }

  async findByLoginId(loginId: string) {
    const props = [...this.rows.values()].find((row) => row.loginId === loginId)
    return props ? User.restore(props) : null
  }

  async list() {
    return [...this.rows.values()].sort((a, b) => a.loginId.localeCompare(b.loginId)).map((props) => User.restore(props))
  }

  async save(user: User) {
    this.rows.set(user.id, user.toProps())
  }

  async countActiveAdmins() {
    return [...this.rows.values()].filter((row) => row.status === 'active' && row.roles.includes('admin')).length
  }
}

export class MemorySessionRepository implements SessionRepository {
  readonly rows = new Map<string, Session>()

  async create(session: Session) { this.rows.set(session.id, { ...session }) }
  async find(id: string) { return this.rows.get(id) ?? null }
  async update(id: string, changes: Pick<Session, 'lastUsedAt' | 'expiresAt'>) {
    const row = this.rows.get(id)
    if (row) this.rows.set(id, { ...row, ...changes })
  }
  async delete(id: string) { this.rows.delete(id) }
  async deleteForUser(userId: string, keepSessionId?: string) {
    for (const [id, row] of this.rows) if (row.userId === userId && id !== keepSessionId) this.rows.delete(id)
  }
  async deleteExpired(now: Date) {
    let removed = 0
    for (const [id, row] of this.rows) if (row.expiresAt <= now) { this.rows.delete(id); removed++ }
    return removed
  }
}

export class MemoryAuthEventLog implements AuthEventLog {
  readonly events: (IdentityEvent & { ip?: string | null })[] = []
  async record(events: readonly IdentityEvent[], context: { ip?: string | null } = {}) {
    this.events.push(...events.map((event) => ({ ...event, ip: context.ip })))
  }
}

/** Fast stand-in for argon2 in tests. */
export const plainTextHasher: PasswordHasher = {
  hash: async (password) => `plain:${password}`,
  verify: async (stored, password) => stored === `plain:${password}`,
}
