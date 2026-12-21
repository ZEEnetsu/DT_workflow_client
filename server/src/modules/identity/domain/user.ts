import { addMinutes } from '../../../shared/domain/time.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { isRole, type Role } from './access.js'
import { normalizeAllowedHours, normalizeAllowedIps, type AccountRules, type AllowedHours } from './account-rules.js'
import type { IdentityEvent } from './events.js'
import { DEFAULT_SECURITY_SETTINGS, type LockoutRules } from './security-settings.js'

export type UserStatus = 'active' | 'disabled'

/** Default lockout: five failed sign-ins within 15 minutes lock the account for 15 minutes. The Developer can change it. */
export const LOCKOUT: LockoutRules = DEFAULT_SECURITY_SETTINGS.lockout

/**
 * Login IDs are case-insensitive: stored lower-case, 1–32 of a–z, 0–9, dot, dash, underscore or slash, with a letter
 * or digit. A staff login's ID is its employee's EMP Id (letters, digits, "/", "_", "-").
 */
export function normalizeLoginId(raw: string): string {
  const loginId = raw.trim().toLowerCase()
  if (!/^[a-z0-9._/-]{1,32}$/.test(loginId) || !/[a-z0-9]/.test(loginId)) throw new DomainError('invalid', 'Login ID must be 1–32 characters: letters, numbers, dot, dash, underscore or slash.')
  return loginId
}

export function normalizeDisplayName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ')
  // Up to 130: a staff login takes its employee's full name (three parts of up to 40).
  if (name.length < 1 || name.length > 130) throw new DomainError('invalid', 'Name must be 1–130 characters.')
  return name
}

/** Email for reminder digests; blank clears it. Stored lower-case. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase()
  if (!email) return null
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError('invalid', 'Enter a valid email address.')
  return email
}

export function normalizeRoles(roles: readonly string[]): Role[] {
  const unique = [...new Set(roles)]
  const unknown = unique.filter((role) => !isRole(role))
  if (unknown.length) throw new DomainError('invalid', `Unknown role: ${unknown.join(', ')}.`)
  if (!unique.length) throw new DomainError('invalid', 'A user needs at least one role.')
  // The Developer panel never shows business data, so a Developer account can't also be a business role.
  if (unique.includes('developer') && unique.length > 1) throw new DomainError('invalid', "A Developer account can't hold any other role.")
  return unique as Role[]
}

export interface UserProps {
  id: string
  loginId: string
  displayName: string
  /** Where reminder digests (and, for Developers, security alerts) go; null until set. */
  email: string | null
  roles: Role[]
  status: UserStatus
  /** The employee record this login belongs to (its id in the directory); null for Developer and Job floor screen logins and for older logins not linked yet. */
  employeeId: string | null
  passwordHash: string
  failedAttempts: number
  lastFailedAt: Date | null
  lockedUntil: Date | null
  passwordChangedAt: Date
  /** Set by a Developer reset or a password that no longer meets the rules: the next session may only change it. */
  mustChangePassword: boolean
  /** Empty = any network. */
  allowedIps: string[]
  allowedHours: AllowedHours | null
  createdAt: Date
  updatedAt: Date
}

/** User aggregate: identity, credentials and sign-in protection. Changes are recorded as events. */
export class User {
  private events: IdentityEvent[] = []

  private constructor(private props: UserProps) {}

  static create(input: { id: string; loginId: string; displayName: string; email?: string; roles: readonly string[]; passwordHash: string; now: Date; mustChangePassword?: boolean; employeeId?: string }): User {
    const user = new User({
      id: input.id,
      loginId: normalizeLoginId(input.loginId),
      displayName: normalizeDisplayName(input.displayName),
      email: normalizeEmail(input.email ?? ''),
      roles: normalizeRoles(input.roles),
      status: 'active',
      employeeId: input.employeeId ?? null,
      passwordHash: input.passwordHash,
      failedAttempts: 0,
      lastFailedAt: null,
      lockedUntil: null,
      passwordChangedAt: input.now,
      mustChangePassword: input.mustChangePassword ?? false,
      allowedIps: [],
      allowedHours: null,
      createdAt: input.now,
      updatedAt: input.now,
    })
    user.record('UserCreated', input.now, { roles: user.props.roles, ...(input.employeeId ? { employeeId: input.employeeId } : {}) })
    return user
  }

  static restore(props: UserProps): User {
    return new User({
      ...props, email: props.email ?? null, roles: [...props.roles], mustChangePassword: props.mustChangePassword ?? false, employeeId: props.employeeId ?? null,
      allowedIps: [...(props.allowedIps ?? [])], allowedHours: props.allowedHours ?? null,
    })
  }

  get id() { return this.props.id }
  get loginId() { return this.props.loginId }
  get displayName() { return this.props.displayName }
  get email() { return this.props.email }
  get roles(): readonly Role[] { return this.props.roles }
  get status() { return this.props.status }
  get employeeId() { return this.props.employeeId }
  get passwordHash() { return this.props.passwordHash }
  get lockedUntil() { return this.props.lockedUntil }
  get passwordChangedAt() { return this.props.passwordChangedAt }
  get mustChangePassword() { return this.props.mustChangePassword }
  get rules(): AccountRules { return { allowedIps: [...this.props.allowedIps], allowedHours: this.props.allowedHours } }

  isLocked(now: Date): boolean {
    return !!this.props.lockedUntil && this.props.lockedUntil > now
  }

  hasRole(role: Role): boolean {
    return this.props.roles.includes(role)
  }

  /** Counts a wrong password; the last allowed one inside the window locks the account. */
  recordFailedLogin(now: Date, lockout: LockoutRules = LOCKOUT): void {
    const windowStart = addMinutes(now, -lockout.windowMinutes)
    const attempts = this.props.lastFailedAt && this.props.lastFailedAt > windowStart ? this.props.failedAttempts + 1 : 1
    this.props.failedAttempts = attempts
    this.props.lastFailedAt = now
    this.record('LoginFailed', now, { attempts })
    if (attempts >= lockout.maxFailedAttempts) {
      this.props.lockedUntil = addMinutes(now, lockout.lockMinutes)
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

  /**
   * A reset by a Developer (or on the server) unlocks the account and, unless `mustChange` is false, makes the next
   * sign-in choose a new password.
   */
  changePassword(passwordHash: string, now: Date, { reset = false, mustChange = reset }: { reset?: boolean; mustChange?: boolean } = {}): void {
    this.props.passwordHash = passwordHash
    this.props.passwordChangedAt = now
    this.props.mustChangePassword = mustChange
    if (reset) this.clearLockout()
    this.record('PasswordChanged', now, reset ? { reset, mustChange } : { reset })
    this.touch(now)
  }

  /** The typed password no longer meets the rules, or has expired. */
  requirePasswordChange(reason: string, now: Date): void {
    if (this.props.mustChangePassword) return
    this.props.mustChangePassword = true
    this.record('PasswordChangeRequired', now, { reason })
    this.touch(now)
  }

  setRules(rules: { allowedIps: readonly string[]; allowedHours: AllowedHours | null }, now: Date): void {
    const allowedIps = normalizeAllowedIps(rules.allowedIps)
    const allowedHours = normalizeAllowedHours(rules.allowedHours)
    if (JSON.stringify([allowedIps, allowedHours]) === JSON.stringify([this.props.allowedIps, this.props.allowedHours])) return
    this.record('AccountRulesChanged', now, { from: this.rules, to: { allowedIps, allowedHours } })
    this.props.allowedIps = allowedIps
    this.props.allowedHours = allowedHours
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

  /** Renames the account. The event carries the old login ID, so the log still finds it under the name it had. */
  setProfile(input: { loginId: string; displayName: string }, now: Date): void {
    const loginId = normalizeLoginId(input.loginId)
    const displayName = normalizeDisplayName(input.displayName)
    if (loginId === this.props.loginId && displayName === this.props.displayName) return
    this.record('UserProfileChanged', now, { from: { loginId: this.props.loginId, displayName: this.props.displayName }, to: { loginId, displayName } })
    this.props.loginId = loginId
    this.props.displayName = displayName
    this.touch(now)
  }

  /** An older login joins its employee record: from now on its ID, name, email, role and status follow the record. */
  linkEmployee(employeeId: string, now: Date): void {
    if (this.props.employeeId === employeeId) return
    this.record('EmployeeLinked', now, { employeeId, loginId: this.props.loginId })
    this.props.employeeId = employeeId
    this.touch(now)
  }

  /** The audit record written just before the account is removed: who it was, since the row itself goes. */
  deleted(now: Date): IdentityEvent[] {
    this.record('UserDeleted', now, { displayName: this.props.displayName, roles: [...this.props.roles], email: this.props.email })
    return this.pullEvents()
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
    return { ...this.props, roles: [...this.props.roles], allowedIps: [...this.props.allowedIps] }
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
