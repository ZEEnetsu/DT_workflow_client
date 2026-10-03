import type { IdentityEvent } from './events.js'
import type { User } from './user.js'

/** Server-side session; `id` is the SHA-256 of the cookie token, so a leaked table can't sign anyone in. */
export interface Session {
  id: string
  userId: string
  createdAt: Date
  expiresAt: Date
  lastUsedAt: Date
  ip: string | null
  userAgent: string | null
}

export interface UserRepository {
  findById(id: string): Promise<User | null>
  findByLoginId(loginId: string): Promise<User | null>
  list(): Promise<User[]>
  /** Inserts or updates the user and its roles together. */
  save(user: User): Promise<void>
  countActiveAdmins(): Promise<number>
}

export interface SessionRepository {
  create(session: Session): Promise<void>
  find(id: string): Promise<Session | null>
  update(id: string, changes: Pick<Session, 'lastUsedAt' | 'expiresAt'>): Promise<void>
  delete(id: string): Promise<void>
  /** Signs the user out everywhere, optionally keeping one session (the one changing the password). */
  deleteForUser(userId: string, keepSessionId?: string): Promise<void>
  deleteExpired(now: Date): Promise<number>
}

export interface PasswordHasher {
  hash(password: string): Promise<string>
  verify(hash: string, password: string): Promise<boolean>
}

export interface AuthEventLog {
  record(events: readonly IdentityEvent[], context?: { ip?: string | null }): Promise<void>
}
