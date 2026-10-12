import { addMinutes } from '../../../shared/domain/time.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { isRole, type Role } from './access.js'
import type { IdentityEvent } from './events.js'

export type UserStatus = 'active' | 'disabled'

/** Five failed sign-ins within 15 minutes lock the account for 15 minutes. */
export const LOCKOUT = { maxFailedAttempts: 5, windowMinutes: 15, lockMinutes: 15 }
export const PASSWORD_LENGTH = { min: 8, max: 128 }

/** Login IDs are case-insensitive: stored lower-case, 3–32 of a–z, 0–9, dot, dash, underscore. */
export function normalizeLoginId(raw: string): string {
  const loginId = raw.trim().toLowerCase()
  if (!/^[a-z0-9._-]{3,32}$/.test(loginId)) throw new DomainError('invalid', 'Login ID must be 3–32 characters: letters, numbers, dot, dash or underscore.')
  return loginId
}

export function normalizeDisplayName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ')
  if (name.length < 1 || name.length > 80) throw new DomainError('invalid', 'Name must be 1–80 characters.')
  return name
}

/** Email for reminder digests; blank clears it. Stored lower-case. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase()
  if (!email) return null
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError('invalid', 'Enter a valid email address.')
  return email
}

export function assertPasswordPolicy(password: string): void {
  if (password.length < PASSWORD_LENGTH.min || password.length > PASSWORD_LENGTH.max) {
    throw new DomainError('invalid', `Password must be ${PASSWORD_LENGTH.min}–${PASSWORD_LENGTH.max} characters.`)
  }
}

export function normalizeRoles(roles: readonly string[]): Role[] {
  const unique = [...new Set(roles)]
  const unknown = unique.filter((role) => !isRole(role))
  if (unknown.length) throw new DomainError('invalid', `Unknown role: ${unknown.join(', ')}.`)
  if (!unique.length) throw new DomainError('invalid', 'A user needs at least one role.')
  return unique as Role[]
}

export interface UserProps {
  id: string
  loginId: string
  displayName: string
  /** Where reminder digests go; null until the user (or an admin) sets it. */
  email: string | null
  roles: Role[]
  status: UserStatus
  passwordHash: string
  failedAttempts: number
  lastFailedAt: Date | null
  lockedUntil: Date | null
  passwordChangedAt: Date
  createdAt: Date
  updatedAt: Date
}

/** User aggregate: identity, credentials and sign-in protection. Changes are recorded as events. */
export class User {
  private events: IdentityEvent[] = []

  private constructor(private props: UserProps) {}

  static create(input: { id: string; loginId: string; displayName: string; email?: string; roles: readonly string[]; passwordHash: string; now: Date }): User {
    const user = new User({
      id: input.id,
      loginId: normalizeLoginId(input.loginId),
      displayName: normalizeDisplayName(input.displayName),
      email: normalizeEmail(input.email ?? ''),
      roles: normalizeRoles(input.roles),
      status: 'active',
      passwordHash: input.passwordHash,
      failedAttempts: 0,
      lastFailedAt: null,
      lockedUntil: null,
      passwordChangedAt: input.now,
      createdAt: input.now,
      updatedAt: input.now,
    })
    user.record('UserCreated', input.now, { roles: user.props.roles })
    return user
  }

  static restore(props: UserProps): User {
    return new User({ ...props, email: props.email ?? null, roles: [...props.roles] })
  }

  get id() { return this.props.id }
  get loginId() { return this.props.loginId }
  get displayName() { return this.props.displayName }
  get email() { return this.props.email }
  get roles(): readonly Role[] { return this.props.roles }
  get status() { return this.props.status }
  get passwordHash() { return this.props.passwordHash }
  get lockedUntil() { return this.props.lockedUntil }

  isLocked(now: Date): boolean {
    return !!this.props.lockedUntil && this.props.lockedUntil > now
  }

  hasRole(role: Role): boolean {
    return this.props.roles.includes(role)
  }

  /** Counts a wrong password; the fifth inside the window locks the account. */
  recordFailedLogin(now: Date): void {
    const windowStart = addMinutes(now, -LOCKOUT.windowMinutes)
    const attempts = this.props.lastFailedAt && this.props.lastFailedAt > windowStart ? this.props.failedAttempts + 1 : 1
    this.props.failedAttempts = attempts
    this.props.lastFailedAt = now
    this.record('LoginFailed', now, { attempts })
    if (attempts >= LOCKOUT.maxFailedAttempts) {
      this.props.lockedUntil = addMinutes(now, LOCKOUT.lockMinutes)
      this.props.failedAttempts = 0
      this.record('AccountLocked', now, { until: this.props.lockedUntil.toISOString() })
    }
    this.touch(now)
  }

  recordSuccessfulLogin(now: Date): void {
    this.clearLockout()
    this.record('LoginSucceeded', now)
    this.touch(now)
  }

  changePassword(passwordHash: string, now: Date, byAdmin = false): void {
    this.props.passwordHash = passwordHash
    this.props.passwordChangedAt = now
    if (byAdmin) this.clearLockout()
    this.record('PasswordChanged', now, { byAdmin })
    this.touch(now)
  }

  setRoles(roles: readonly string[], now: Date): void {
    const next = normalizeRoles(roles)
    this.record('UserRolesChanged', now, { from: this.props.roles, to: next })
    this.props.roles = next
    this.touch(now)
  }

  setEmail(raw: string, now: Date): void {
    const email = normalizeEmail(raw)
    if (email === this.props.email) return
    this.record('EmailChanged', now, { email })
    this.props.email = email
    this.touch(now)
  }

  setStatus(status: UserStatus, now: Date): void {
    if (status === this.props.status) return
    this.props.status = status
    if (status === 'active') this.clearLockout()
    this.record('UserStatusChanged', now, { status })
    this.touch(now)
  }

  /** Events since the last call; the application layer writes them to the audit log. */
  pullEvents(): IdentityEvent[] {
    const events = this.events
    this.events = []
    return events
  }

  toProps(): UserProps {
    return { ...this.props, roles: [...this.props.roles] }
  }

  private clearLockout() {
    this.props.failedAttempts = 0
    this.props.lastFailedAt = null
    this.props.lockedUntil = null
  }

  private touch(now: Date) {
    this.props.updatedAt = now
  }

  private record(type: IdentityEvent['type'], at: Date, detail?: Record<string, unknown>) {
    this.events.push({ type, userId: this.props.id, loginId: this.props.loginId, at, detail })
  }
}
