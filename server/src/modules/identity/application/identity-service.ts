import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Clock } from '../../../shared/application/clock.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { addHours } from '../../../shared/domain/time.js'
import { comingSoonFor, permissionsFor, ROLE_LABELS, ROLE_PERMISSIONS, ROLES, workspacesFor, type Permission, type Role } from '../domain/access.js'
import type { AuthEventLog, PasswordHasher, Session, SessionRepository, UserRepository } from '../domain/ports.js'
import { assertPasswordPolicy, normalizeLoginId, User, type UserStatus } from '../domain/user.js'

export interface IdentityDeps {
  users: UserRepository
  sessions: SessionRepository
  hasher: PasswordHasher
  events: AuthEventLog
  clock: Clock
  sessionTtlHours: number
  /** Shared development password for new accounts and resets when none is given. */
  defaultPassword?: string
  newId?: () => string
}

/** Who is making a request, resolved from the session cookie. */
export interface AuthContext {
  userId: string
  loginId: string
  displayName: string
  /** Reminder digest address; absent on contexts built outside a session. */
  email?: string | null
  roles: Role[]
  permissions: Permission[]
  sessionId: string
}

export interface RequestInfo {
  ip?: string | null
  userAgent?: string | null
}

export interface UserSummary {
  id: string
  loginId: string
  displayName: string
  email: string | null
  roles: Role[]
  status: UserStatus
  lockedUntil: string | null
  createdAt: string
}

const BAD_CREDENTIALS = 'Login ID or password is incorrect.'
// Sliding sessions are extended once less than half their lifetime is left; last-use is written at most every 5 minutes.
const TOUCH_INTERVAL_MS = 5 * 60_000

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export class IdentityService {
  private timingHash?: Promise<string>
  private readonly newId: () => string

  constructor(private deps: IdentityDeps) {
    this.newId = deps.newId ?? randomUUID
  }

  // ---- Sign-in and sessions ----

  async login(loginId: string, password: string, request: RequestInfo = {}) {
    const now = this.deps.clock.now()
    let normalized: string
    try {
      normalized = normalizeLoginId(loginId)
    } catch {
      throw new DomainError('unauthenticated', BAD_CREDENTIALS)
    }
    const user = await this.deps.users.findByLoginId(normalized)
    if (!user) {
      // Spend the same time as a real check so response timing doesn't reveal which IDs exist.
      await this.deps.hasher.verify(await this.dummyHash(), password)
      await this.deps.events.record([{ type: 'LoginFailed', loginId: normalized, at: now, detail: { reason: 'unknown login ID' } }], request)
      throw new DomainError('unauthenticated', BAD_CREDENTIALS)
    }
    if (user.isLocked(now)) throw this.lockedError(user.lockedUntil!, now)
    const matches = await this.deps.hasher.verify(user.passwordHash, password)
    if (!matches || user.status !== 'active') {
      if (matches) await this.deps.events.record([{ type: 'LoginFailed', userId: user.id, loginId: user.loginId, at: now, detail: { reason: 'account disabled' } }], request)
      else {
        user.recordFailedLogin(now)
        await this.persist(user, request)
        if (user.isLocked(now)) throw this.lockedError(user.lockedUntil!, now)
      }
      throw new DomainError('unauthenticated', BAD_CREDENTIALS)
    }
    user.recordSuccessfulLogin(now)
    await this.persist(user, request)
    const token = randomBytes(32).toString('base64url')
    const session: Session = {
      id: hashToken(token), userId: user.id, createdAt: now, lastUsedAt: now,
      expiresAt: addHours(now, this.deps.sessionTtlHours), ip: request.ip ?? null, userAgent: request.userAgent ?? null,
    }
    await this.deps.sessions.create(session)
    return { token, expiresAt: session.expiresAt, auth: this.contextFor(user, session.id) }
  }

  /**
   * Resolves a session cookie. `renewedUntil` is set when the sliding expiry moved and the cookie should be re-sent.
   * `renew: false` (a background tab polling) neither extends the session nor counts as use, so a forgotten tab on a
   * shared PC still signs out when the session ends.
   */
  async authenticate(token: string, { renew: mayRenew = true }: { renew?: boolean } = {}): Promise<{ auth: AuthContext; renewedUntil?: Date } | null> {
    const now = this.deps.clock.now()
    const session = await this.deps.sessions.find(hashToken(token))
    if (!session) return null
    if (session.expiresAt <= now) {
      await this.deps.sessions.delete(session.id)
      return null
    }
    const user = await this.deps.users.findById(session.userId)
    if (!user || user.status !== 'active') {
      await this.deps.sessions.delete(session.id)
      return null
    }
    if (!mayRenew) return { auth: this.contextFor(user, session.id) }
    const ttlMs = this.deps.sessionTtlHours * 3_600_000
    const renew = session.expiresAt.getTime() - now.getTime() < ttlMs / 2
    if (renew || now.getTime() - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      const expiresAt = renew ? addHours(now, this.deps.sessionTtlHours) : session.expiresAt
      await this.deps.sessions.update(session.id, { lastUsedAt: now, expiresAt })
      return { auth: this.contextFor(user, session.id), renewedUntil: renew ? expiresAt : undefined }
    }
    return { auth: this.contextFor(user, session.id) }
  }

  /** Housekeeping: expired sessions are already refused, this removes them. */
  purgeExpiredSessions() {
    return this.deps.sessions.deleteExpired(this.deps.clock.now())
  }

  async logout(auth: AuthContext, request: RequestInfo = {}) {
    await this.deps.sessions.delete(auth.sessionId)
    await this.deps.events.record([{ type: 'LoggedOut', userId: auth.userId, loginId: auth.loginId, at: this.deps.clock.now() }], request)
  }

  /** The signed-in user's profile, permissions and the dashboards they can open. */
  profile(auth: AuthContext) {
    return {
      user: { id: auth.userId, loginId: auth.loginId, displayName: auth.displayName, email: auth.email ?? null, roles: auth.roles },
      permissions: auth.permissions,
      workspaces: workspacesFor(auth.roles),
      comingSoon: comingSoonFor(auth.roles),
    }
  }

  /** Changes your own password and signs out your other sessions. */
  async changePassword(auth: AuthContext, currentPassword: string, newPassword: string, request: RequestInfo = {}) {
    const user = await this.requireUser(auth.userId)
    if (!(await this.deps.hasher.verify(user.passwordHash, currentPassword))) throw new DomainError('invalid', 'The current password is incorrect.')
    assertPasswordPolicy(newPassword)
    user.changePassword(await this.deps.hasher.hash(newPassword), this.deps.clock.now())
    await this.persist(user, request)
    await this.deps.sessions.deleteForUser(user.id, auth.sessionId)
  }

  /** Sets (or, when blank, clears) your own reminder email. */
  async changeEmail(auth: AuthContext, email: string, request: RequestInfo = {}) {
    const user = await this.requireUser(auth.userId)
    user.setEmail(email, this.deps.clock.now())
    await this.persist(user, request)
    return this.profile(this.contextFor(user, auth.sessionId))
  }

  // ---- Admin: user management ----

  async listUsers(): Promise<UserSummary[]> {
    return (await this.deps.users.list()).map((user) => this.summary(user))
  }

  roleMatrix() {
    return ROLES.map((role) => ({ role, label: ROLE_LABELS[role], permissions: [...ROLE_PERMISSIONS[role]] }))
  }

  async createUser(input: { loginId: string; displayName: string; email?: string; roles: string[]; password?: string }, request: RequestInfo = {}) {
    const password = this.passwordOrDefault(input.password)
    const loginId = normalizeLoginId(input.loginId)
    if (await this.deps.users.findByLoginId(loginId)) throw new DomainError('conflict', `Login ID "${loginId}" is already taken.`)
    const user = User.create({ id: this.newId(), loginId, displayName: input.displayName, email: input.email, roles: input.roles, passwordHash: await this.deps.hasher.hash(password), now: this.deps.clock.now() })
    await this.persist(user, request)
    return this.summary(user)
  }

  async setRoles(userId: string, roles: string[], request: RequestInfo = {}) {
    const user = await this.requireUser(userId)
    if (user.hasRole('admin') && user.status === 'active' && !roles.includes('admin')) await this.assertNotLastAdmin('remove the Admin role from')
    user.setRoles(roles, this.deps.clock.now())
    await this.persist(user, request)
    return this.summary(user)
  }

  /** Sets a new password (the shared default when none is given), unlocks the account and signs it out everywhere. */
  async resetPassword(userId: string, password: string | undefined, request: RequestInfo = {}) {
    const user = await this.requireUser(userId)
    user.changePassword(await this.deps.hasher.hash(this.passwordOrDefault(password)), this.deps.clock.now(), true)
    await this.persist(user, request)
    await this.deps.sessions.deleteForUser(user.id)
    return this.summary(user)
  }

  async setEmail(userId: string, email: string, request: RequestInfo = {}) {
    const user = await this.requireUser(userId)
    user.setEmail(email, this.deps.clock.now())
    await this.persist(user, request)
    return this.summary(user)
  }

  async setStatus(userId: string, status: UserStatus, request: RequestInfo = {}) {
    const user = await this.requireUser(userId)
    if (status === 'disabled' && user.hasRole('admin') && user.status === 'active') await this.assertNotLastAdmin('disable')
    user.setStatus(status, this.deps.clock.now())
    await this.persist(user, request)
    if (status === 'disabled') await this.deps.sessions.deleteForUser(user.id)
    return this.summary(user)
  }

  // ---- Helpers ----

  private contextFor(user: User, sessionId: string): AuthContext {
    const roles = [...user.roles]
    return { userId: user.id, loginId: user.loginId, displayName: user.displayName, email: user.email, roles, permissions: permissionsFor(roles), sessionId }
  }

  private async persist(user: User, request: RequestInfo) {
    await this.deps.users.save(user)
    await this.deps.events.record(user.pullEvents(), request)
  }

  private async requireUser(userId: string) {
    const user = await this.deps.users.findById(userId)
    if (!user) throw new DomainError('not_found', 'User not found.')
    return user
  }

  private async assertNotLastAdmin(action: string) {
    if ((await this.deps.users.countActiveAdmins()) <= 1) throw new DomainError('conflict', `You can't ${action} the last active Admin.`)
  }

  private passwordOrDefault(password?: string) {
    const chosen = password ?? this.deps.defaultPassword
    if (!chosen) throw new DomainError('invalid', 'Give a password, or set DEFAULT_USER_PASSWORD in server/.env.')
    assertPasswordPolicy(chosen)
    return chosen
  }

  private summary(user: User): UserSummary {
    const props = user.toProps()
    return {
      id: props.id, loginId: props.loginId, displayName: props.displayName, email: props.email, roles: props.roles, status: props.status,
      // Only a lock that is still in force; an expired one is just history.
      lockedUntil: user.isLocked(this.deps.clock.now()) ? props.lockedUntil!.toISOString() : null,
      createdAt: props.createdAt.toISOString(),
    }
  }

  private lockedError(until: Date, now: Date) {
    const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000))
    return new DomainError('locked', `Too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`)
  }

  private dummyHash() {
    this.timingHash ??= this.deps.hasher.hash(randomBytes(16).toString('hex'))
    return this.timingHash
  }
}

