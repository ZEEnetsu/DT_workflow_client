import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Clock } from '../../../shared/application/clock.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { addHours } from '../../../shared/domain/time.js'
import { comingSoonFor, permissionsFor, ROLE_LABELS, ROLE_PERMISSIONS, ROLES, workspacesFor, type Permission, type Role } from '../domain/access.js'
import { describeHours, ipAllowed, withinHours, type AllowedHours } from '../domain/account-rules.js'
import type { DeviceRecord } from '../domain/device.js'
import { cannotSignIn, loginRoleOf, type EmployeeDirectory, type EmployeeSnapshot } from '../domain/employee-link.js'
import type { EventContext, IdentityEvent } from '../domain/events.js'
import type { AuthEventLog, DeviceRepository, PasswordHasher, PasswordHistoryRepository, Session, SessionRepository, SettingsRepository, UserRepository } from '../domain/ports.js'
import { assertPassword, passwordExpired, passwordProblem, type SecurityMode, type SecuritySettings } from '../domain/security-settings.js'
import { normalizeLoginId, User, type UserStatus } from '../domain/user.js'
import { ChallengeStore, type DeviceProofInput, type VerifiedProof } from './device-proof.js'
import { DeviceService } from './device-service.js'
import { DeveloperService } from './developer-service.js'
import { noAlerts, type SecurityAlertSink } from './security-alerts.js'

export interface IdentityDeps {
  users: UserRepository
  sessions: SessionRepository
  hasher: PasswordHasher
  events: AuthEventLog
  devices: DeviceRepository
  settings: SettingsRepository
  passwordHistory: PasswordHistoryRepository
  clock: Clock
  sessionTtlHours: number
  challenges?: ChallengeStore
  alerts?: SecurityAlertSink
  /** Shared development password for new accounts and resets when none is given. */
  defaultPassword?: string
  newId?: () => string
}

/** Deps after defaults are filled in; what the device and Developer services get. */
export type ResolvedDeps = IdentityDeps & { challenges: ChallengeStore; alerts: SecurityAlertSink }

/** Who is making a request, resolved from the session cookie. */
export interface AuthContext {
  userId: string
  loginId: string
  displayName: string
  /** Reminder digest address; absent on contexts built outside a session. */
  email?: string | null
  roles: Role[]
  /** Effective workspace; the authenticated identity in userId/displayName never changes. */
  activeRole?: Role | null
  permissions: Permission[]
  sessionId: string
  /** The device this session signed in on. */
  deviceId?: string | null
  /** The password must be changed before anything else. */
  restricted?: boolean
  /** The employee record this login belongs to; null for Developer and Job floor screen logins and older unlinked ones. */
  employeeId?: string | null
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
  mustChangePassword: boolean
  allowedIps: string[]
  allowedHours: AllowedHours | null
  /** The employee record this login belongs to, if any. */
  employeeId: string | null
  createdAt: string
}

/** Where a change comes from: a Developer in the panel (`actor`) or the server's command line. */
export interface ChangeSource {
  actor?: AuthContext
  /** Only the command line may create, change or recover Developer accounts. */
  cli?: boolean
}

export type AuthResult = { auth: AuthContext; renewedUntil?: Date; proofRequired?: false } | { proofRequired: true }

const BAD_CREDENTIALS = 'Employee ID or password is incorrect.'
const NOT_APPROVED = 'This device is not approved. Reload the page to ask the Developer for approval.'
const DEVELOPER_ON_SERVER = 'Developer accounts are managed on the server (SSH).'
const FROM_RECORD = "This login's name, email and role come from the employee record. The Director changes them there."
const SCREEN_ROLE: Role = 'shopfloor'
// Sliding sessions are extended once less than half their lifetime is left; last-use is written at most every 5 minutes.
const TOUCH_INTERVAL_MS = 5 * 60_000
/** In Enforce mode the browser re-proves its device every 10 minutes; a session silent for longer than this must prove again. */
export const PROOF_MAX_AGE_MS = 20 * 60_000
const SETTINGS_CACHE_MS = 5_000

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export class IdentityService {
  private timingHash?: Promise<string>
  private readonly newId: () => string
  private readonly deps: ResolvedDeps
  private cachedSettings?: { value: SecuritySettings; at: number }
  private employees?: EmployeeDirectory
  readonly devices: DeviceService
  readonly developer: DeveloperService

  constructor(deps: IdentityDeps) {
    this.deps = { ...deps, challenges: deps.challenges ?? new ChallengeStore(deps.clock), alerts: deps.alerts ?? noAlerts }
    this.newId = deps.newId ?? randomUUID
    this.devices = new DeviceService(this.deps, () => this.mode())
    this.developer = new DeveloperService(this.deps, this)
  }

  // ---- Settings ----

  /** Read on every request, so cached for a few seconds; a Developer's change clears the cache at once. */
  async settings(): Promise<SecuritySettings> {
    const now = Date.now()
    if (!this.cachedSettings || now - this.cachedSettings.at > SETTINGS_CACHE_MS) this.cachedSettings = { value: await this.deps.settings.get(), at: now }
    return structuredClone(this.cachedSettings.value)
  }

  async mode(): Promise<SecurityMode> {
    return (await this.settings()).mode
  }

  forgetSettings() {
    this.cachedSettings = undefined
  }

  /** Connects the employee directory, which staff logins follow (the workflow module provides it). */
  useEmployees(directory: EmployeeDirectory) {
    this.employees = directory
  }

  // ---- Sign-in and sessions ----

  /**
   * Enforce mode checks, in order: the device proof and approval, the password (with lockout), the account being
   * assigned to this device, the account's networks, then its hours. Watch mode logs what Enforce would refuse and lets
   * the sign-in through. Account rules (networks, hours) apply in every mode.
   */
  async login(loginId: string, password: string, request: RequestInfo = {}, deviceProof?: DeviceProofInput) {
    const now = this.deps.clock.now()
    const settings = await this.settings()
    const typed = loginId.trim().toLowerCase().slice(0, 64)
    let device: DeviceRecord | null = null
    let proof: VerifiedProof | null = null
    if (settings.mode !== 'off' && deviceProof) {
      try {
        ({ device, proof } = await this.devices.check(deviceProof, 'login', request))
      } catch (error) {
        if (settings.mode === 'enforce') throw error
      }
    }
    if (settings.mode === 'enforce' && device?.status !== 'approved') {
      await this.block({ loginId: typed, at: now, deviceId: device?.id ?? null }, device ? `device ${device.status}` : 'unapproved device', request, device)
      throw new DomainError('device_not_approved', NOT_APPROVED)
    }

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
      await this.deps.events.record([{ type: 'LoginFailed', loginId: normalized, at: now, deviceId: device?.id, detail: { reason: 'unknown login ID' } }], request)
      throw new DomainError('unauthenticated', BAD_CREDENTIALS)
    }
    if (user.isLocked(now)) throw this.lockedError(user.lockedUntil!, now)
    const matches = await this.deps.hasher.verify(user.passwordHash, password)
    // A staff login is checked against its record first, in case a change to the record didn't reach it.
    if (matches && user.employeeId) await this.followRecord(user, { ...request, deviceId: device?.id })
    if (!matches || user.status !== 'active') {
      if (matches) await this.deps.events.record([{ type: 'LoginFailed', userId: user.id, loginId: user.loginId, at: now, deviceId: device?.id, detail: { reason: 'account disabled' } }], request)
      else {
        user.recordFailedLogin(now, settings.lockout)
        await this.persist(user, { ...request, deviceId: device?.id })
        if (user.isLocked(now)) {
          this.deps.alerts.raise({
            type: 'account_locked', at: now, title: `Account locked: ${user.loginId}`,
            details: [`${settings.lockout.maxFailedAttempts} wrong passwords; locked for ${settings.lockout.lockMinutes} minutes`, `IP ${request.ip ?? 'unknown'}`], link: '/developer/log',
          })
          throw this.lockedError(user.lockedUntil!, now)
        }
      }
      throw new DomainError('unauthenticated', BAD_CREDENTIALS)
    }

    // Right password from here on: the reason for a refusal may be told.
    const account = { userId: user.id, loginId: user.loginId, at: now, deviceId: device?.id ?? null }
    const deviceReason = settings.mode === 'off' ? null
      : !device ? 'no approved device'
        : device.status !== 'approved' ? `device ${device.status}`
          : !(await this.deps.devices.isAssigned(device.id, user.id)) ? 'account not assigned to this device' : null
    if (deviceReason && settings.mode === 'enforce') {
      await this.block(account, deviceReason, request, device)
      throw new DomainError('sign_in_blocked', 'This account isn\'t allowed on this device. Ask the Developer to assign it.')
    }
    const { allowedIps, allowedHours } = user.rules
    if (!ipAllowed(request.ip, allowedIps)) {
      await this.block(account, `network ${request.ip ?? 'unknown'} not allowed`, request, device, { ip: request.ip ?? null })
      throw new DomainError('sign_in_blocked', `This account can't sign in from this network (IP ${request.ip ?? 'unknown'}). Ask the Developer.`)
    }
    if (!withinHours(allowedHours, now)) {
      await this.block(account, 'outside allowed hours', request, device)
      throw new DomainError('sign_in_blocked', `This account can sign in only ${describeHours(allowedHours!)}.`)
    }
    if (deviceReason) await this.deps.events.record([{ type: 'WouldBlock', userId: user.id, loginId: user.loginId, at: now, deviceId: device?.id, detail: { reason: deviceReason } }], request)

    if (settings.mode !== 'off' && proof) {
      device ??= await this.devices.recordSeen(proof, account, request)
      await this.deps.devices.recordSighting(device.id, user.id, now)
      await this.deps.devices.save({ ...device, lastSignInAt: now })
    }
    const problem = passwordProblem(password, settings.password) ?? (passwordExpired(user.passwordChangedAt, settings.password, now) ? `older than ${settings.password.expiryDays} days` : null)
    if (problem) user.requirePasswordChange(problem, now)
    user.recordSuccessfulLogin(now)
    await this.persist(user, { ...request, deviceId: device?.id })
    const token = randomBytes(32).toString('base64url')
    const session: Session = {
      id: hashToken(token), userId: user.id, createdAt: now, lastUsedAt: now,
      expiresAt: addHours(now, this.deps.sessionTtlHours), ip: request.ip ?? null, userAgent: request.userAgent ?? null,
      deviceId: device?.id ?? null, deviceProvedAt: proof ? now : null, restricted: user.mustChangePassword, activeRole: null,
    }
    await this.deps.sessions.create(session)
    return { token, expiresAt: session.expiresAt, auth: this.contextFor(user, session) }
  }

  /**
   * Resolves a session cookie. `renewedUntil` is set when the sliding expiry moved and the cookie should be re-sent.
   * `renew: false` (a background tab polling) neither extends the session nor counts as use, so a forgotten tab on a
   * shared PC still signs out when the session ends. Account rules end a session the moment they stop matching; in
   * Enforce mode so does losing the device's approval, and a session whose device hasn't proved itself lately must
   * prove again (`proofRequired`) before it is used.
   */
  async authenticate(token: string, { renew: mayRenew = true, request = {}, allowStaleProof = false }: { renew?: boolean; request?: RequestInfo; allowStaleProof?: boolean } = {}): Promise<AuthResult | null> {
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
    const end = async (reason: string) => {
      await this.deps.sessions.delete(session.id)
      await this.deps.events.record([{ type: 'SessionEnded', userId: user.id, loginId: user.loginId, at: now, deviceId: session.deviceId, detail: { reason } }], request)
      return null
    }
    if (!ipAllowed(request.ip, user.rules.allowedIps)) return end(`network ${request.ip ?? 'unknown'} not allowed`)
    if (!withinHours(user.rules.allowedHours, now)) return end('outside allowed hours')
    if ((await this.mode()) === 'enforce') {
      const device = session.deviceId ? await this.deps.devices.findById(session.deviceId) : null
      if (!device || device.status !== 'approved' || !(await this.deps.devices.isAssigned(device.id, user.id))) return end('device not approved for this account')
      if (!allowStaleProof && (!session.deviceProvedAt || now.getTime() - session.deviceProvedAt.getTime() > PROOF_MAX_AGE_MS)) return { proofRequired: true }
    }
    if (!mayRenew) return { auth: this.contextFor(user, session) }
    const ttlMs = this.deps.sessionTtlHours * 3_600_000
    const renew = session.expiresAt.getTime() - now.getTime() < ttlMs / 2
    if (renew || now.getTime() - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      const expiresAt = renew ? addHours(now, this.deps.sessionTtlHours) : session.expiresAt
      await this.deps.sessions.update(session.id, { lastUsedAt: now, expiresAt })
      return { auth: this.contextFor(user, session), renewedUntil: renew ? expiresAt : undefined }
    }
    return { auth: this.contextFor(user, session) }
  }

  /** Housekeeping: expired sessions, device requests and nonces are already refused; this removes them. */
  async purgeExpiredSessions() {
    const now = this.deps.clock.now()
    this.deps.challenges.purge()
    await this.deps.devices.expireRequests(now)
    return this.deps.sessions.deleteExpired(now)
  }

  /** Sends security alerts held back by the 15-minute window. */
  flushAlerts() {
    return this.deps.alerts.flush()
  }

  async logout(auth: AuthContext, request: RequestInfo = {}) {
    await this.deps.sessions.delete(auth.sessionId)
    await this.deps.events.record([{ type: 'LoggedOut', userId: auth.userId, loginId: auth.loginId, at: this.deps.clock.now(), deviceId: auth.deviceId }], request)
  }

  /** The signed-in user's profile, permissions and the dashboards they can open. */
  profile(auth: AuthContext) {
    const workspaceRoles = auth.roles.includes('director') ? [auth.activeRole ?? 'director'] : auth.roles
    return {
      user: { id: auth.userId, loginId: auth.loginId, displayName: auth.displayName, email: auth.email ?? null, roles: auth.roles, employeeId: auth.employeeId ?? null },
      permissions: auth.restricted ? [] : auth.permissions,
      workspaces: auth.restricted ? [] : workspacesFor(workspaceRoles),
      comingSoon: comingSoonFor(workspaceRoles),
      activeRole: auth.roles.includes('director') ? auth.activeRole ?? 'director' : null,
      mustChangePassword: !!auth.restricted,
    }
  }

  async switchRole(auth: AuthContext, role: Role, request: RequestInfo = {}) {
    if (auth.restricted) throw new DomainError('password_change_required', 'Choose a new password first.')
    if (!auth.roles.includes('director')) throw new DomainError('forbidden', 'Only a Director can switch roles.')
    if (role === 'developer' || !ROLES.includes(role)) throw new DomainError('invalid', 'Choose a business role.')
    const user = await this.requireUser(auth.userId)
    if (!user.hasRole('director')) throw new DomainError('forbidden', 'Director access was removed.')
    const from = auth.activeRole ?? 'director'
    await this.deps.sessions.update(auth.sessionId, { activeRole: role === 'director' ? null : role })
    if (from !== role) await this.deps.events.record([{ type: 'RoleSwitched', userId: user.id, loginId: user.loginId, at: this.deps.clock.now(), deviceId: auth.deviceId, detail: { from, to: role } }], request)
    return this.profile(this.contextFor(user, { id: auth.sessionId, deviceId: auth.deviceId ?? null, restricted: false, activeRole: role === 'director' ? null : role }))
  }

  /** Changes your own password and signs out your other sessions. A forced change also lifts the session's restriction. */
  async changePassword(auth: AuthContext, currentPassword: string, newPassword: string, request: RequestInfo = {}) {
    const user = await this.requireUser(auth.userId)
    if (!(await this.deps.hasher.verify(user.passwordHash, currentPassword))) throw new DomainError('invalid', 'The current password is incorrect.')
    const { password: rules } = await this.settings()
    assertPassword(newPassword, rules)
    // "The last N" counts the current password; a forced change must at least pick a different one.
    const blocked = rules.historyCount || (user.mustChangePassword ? 1 : 0)
    const earlier = blocked ? [user.passwordHash, ...(await this.deps.passwordHistory.recent(user.id, blocked - 1))] : []
    for (const hash of earlier) {
      if (await this.deps.hasher.verify(hash, newPassword)) throw new DomainError('invalid', rules.historyCount > 1 ? `Choose a password you haven't used in your last ${rules.historyCount}.` : 'Choose a new password, not the current one.')
    }
    const now = this.deps.clock.now()
    await this.deps.passwordHistory.add(user.id, user.passwordHash, now)
    user.changePassword(await this.deps.hasher.hash(newPassword), now)
    await this.persist(user, { ...request, deviceId: auth.deviceId })
    await this.deps.sessions.update(auth.sessionId, { restricted: false })
    await this.deps.sessions.deleteForUser(user.id, auth.sessionId)
  }

  /** Sets (or, when blank, clears) your own reminder email. */
  async changeEmail(auth: AuthContext, email: string, request: RequestInfo = {}) {
    const user = await this.requireUser(auth.userId)
    if (user.employeeId) throw new DomainError('conflict', 'Your email comes from your employee record. Ask the Director to change it.')
    user.setEmail(email, this.deps.clock.now())
    await this.persist(user, request)
    const session = await this.deps.sessions.find(auth.sessionId)
    return this.profile(this.contextFor(user, session ?? { id: auth.sessionId, deviceId: auth.deviceId ?? null, restricted: !!auth.restricted, activeRole: auth.activeRole }))
  }

  // ---- Accounts (Developer panel and command line) ----

  async listUsers(): Promise<UserSummary[]> {
    return (await this.deps.users.list()).map((user) => this.summary(user))
  }

  roleMatrix() {
    return ROLES.map((role) => ({ role, label: ROLE_LABELS[role], permissions: [...ROLE_PERMISSIONS[role]] }))
  }

  /**
   * The panel's new accounts choose their own password at first sign-in unless the Developer unticks it
   * (`mustChangePassword: false`); the command line's keep the one given.
   */
  async createUser(input: { loginId: string; displayName: string; email?: string; roles: string[]; password?: string; mustChangePassword?: boolean }, request: RequestInfo = {}, source: ChangeSource = {}) {
    if (input.roles.includes('developer') && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    const password = await this.passwordOrDefault(input.password)
    const loginId = normalizeLoginId(input.loginId)
    if (await this.deps.users.findByLoginId(loginId)) throw new DomainError('conflict', `Login ID "${loginId}" is already taken.`)
    const user = User.create({
      id: this.newId(), loginId, displayName: input.displayName, email: input.email, roles: input.roles, passwordHash: await this.deps.hasher.hash(password),
      now: this.deps.clock.now(), mustChangePassword: input.mustChangePassword ?? !source.cli,
    })
    await this.persist(user, this.context(request, source))
    return this.summary(user)
  }

  async setRoles(userId: string, roles: string[], request: RequestInfo = {}, source: ChangeSource = {}) {
    const user = await this.requireUser(userId)
    if ((user.hasRole('developer') || roles.includes('developer')) && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    if (user.employeeId) throw new DomainError('conflict', FROM_RECORD)
    // A staff login's role is its employee's role; the panel can't hand out access outside the directory.
    if (!source.cli) throw new DomainError('conflict', 'Roles come from the employee record. Link this login to its employee instead.')
    if (user.hasRole('developer') && user.status === 'active' && !roles.includes('developer')) await this.assertNotLastDeveloper('remove the Developer role from')
    user.setRoles(roles, this.deps.clock.now())
    await this.persist(user, this.context(request, source))
    return this.summary(user)
  }

  /**
   * Sets a new password (the shared default when none is given), unlocks the account and signs it out everywhere.
   * The next sign-in must choose a new one unless `mustChange` is false.
   */
  async resetPassword(userId: string, password: string | undefined, request: RequestInfo = {}, source: ChangeSource = {}, mustChange = true) {
    const user = await this.requireUser(userId)
    if (user.hasRole('developer') && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    const now = this.deps.clock.now()
    const hash = await this.deps.hasher.hash(await this.passwordOrDefault(password))
    await this.deps.passwordHistory.add(user.id, user.passwordHash, now)
    user.changePassword(hash, now, { reset: true, mustChange })
    await this.persist(user, this.context(request, source))
    await this.deps.sessions.deleteForUser(user.id)
    return this.summary(user)
  }

  /** Renames a business account. A new login ID signs it out everywhere, so it signs in again under the new one. */
  async setProfile(userId: string, input: { loginId: string; displayName: string }, request: RequestInfo = {}, source: ChangeSource = {}) {
    const user = await this.requireUser(userId)
    if (user.hasRole('developer') && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    if (user.employeeId) throw new DomainError('conflict', FROM_RECORD)
    const loginId = normalizeLoginId(input.loginId)
    const renamed = loginId !== user.loginId
    if (renamed) {
      const holder = await this.deps.users.findByLoginId(loginId)
      if (holder && holder.id !== user.id) throw new DomainError('conflict', `Login ID "${loginId}" is already taken.`)
    }
    user.setProfile({ loginId, displayName: input.displayName }, this.deps.clock.now())
    await this.persist(user, this.context(request, source))
    if (renamed) await this.deps.sessions.deleteForUser(user.id)
    return this.summary(user)
  }

  /**
   * Permanently removes a disabled business account with its sessions, device links and password history.
   * Business history keeps the name it was saved with; the security log keeps the login ID and a UserDeleted record.
   */
  async deleteUser(userId: string, request: RequestInfo = {}, source: ChangeSource = {}) {
    const user = await this.requireUser(userId)
    if (user.hasRole('developer') && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    if (source.actor?.userId === user.id) throw new DomainError('conflict', "You can't delete your own account.")
    if (user.status !== 'disabled') throw new DomainError('conflict', 'Disable the account before deleting it.')
    await this.deps.events.record(user.deleted(this.deps.clock.now()), this.context(request, source))
    await this.deps.sessions.deleteForUser(user.id)
    await this.deps.users.delete(user.id)
  }

  async setEmail(userId: string, email: string, request: RequestInfo = {}, source: ChangeSource = {}) {
    const user = await this.requireUser(userId)
    if (user.hasRole('developer') && !source.cli && source.actor?.userId !== user.id) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    if (user.employeeId) throw new DomainError('conflict', FROM_RECORD)
    user.setEmail(email, this.deps.clock.now())
    await this.persist(user, this.context(request, source))
    return this.summary(user)
  }

  async setStatus(userId: string, status: UserStatus, request: RequestInfo = {}, source: ChangeSource = {}) {
    const user = await this.requireUser(userId)
    if (user.hasRole('developer') && !source.cli) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    if (status === 'disabled' && user.hasRole('developer') && user.status === 'active') await this.assertNotLastDeveloper('disable')
    if (status === 'active' && user.employeeId && this.employees) {
      const employee = await this.employees.find(user.employeeId)
      const problem = employee ? cannotSignIn(employee) : 'Its employee record is missing.'
      if (problem) throw new DomainError('conflict', `${problem} The login follows the record, so it stays disabled.`)
    }
    user.setStatus(status, this.deps.clock.now())
    await this.persist(user, this.context(request, source))
    if (status === 'disabled') await this.deps.sessions.deleteForUser(user.id)
    return this.summary(user)
  }

  // ---- Staff logins and the employee directory ----

  private directory(): EmployeeDirectory {
    if (!this.employees) throw new DomainError('unavailable', 'The employee directory is not available.')
    return this.employees
  }

  /** The Developer makes a staff login for an employee: its ID is the EMP Id, its name, email and role the record's. */
  async createEmployeeLogin(employeeId: string, input: { password?: string; mustChangePassword?: boolean }, request: RequestInfo = {}, source: ChangeSource = {}) {
    const directory = this.directory()
    return directory.whileLocked(async () => {
      const employee = await this.employeeFor(employeeId)
      const loginId = await this.freeLoginId(employee)
      const password = await this.passwordOrDefault(input.password)
      const user = User.create({
        id: this.newId(), loginId, displayName: employee.name, email: employee.email ?? undefined, roles: [loginRoleOf(employee)!], employeeId: employee.id,
        passwordHash: await this.deps.hasher.hash(password), now: this.deps.clock.now(), mustChangePassword: input.mustChangePassword ?? !source.cli,
      })
      await this.persist(user, this.context(request, source))
      return this.summary(user)
    })
  }

  /** The shared Job floor screen login: the one business login kept outside the employee directory. */
  async createScreenLogin(input: { loginId: string; displayName: string; password?: string; mustChangePassword?: boolean }, request: RequestInfo = {}, source: ChangeSource = {}) {
    return this.createUser({ ...input, roles: [SCREEN_ROLE] }, request, source)
  }

  /**
   * An older login joins its employee record: its login ID becomes the EMP Id, its name, email and role the
   * record's, and it is signed out everywhere so it signs in again under the new ID.
   */
  async linkEmployee(userId: string, employeeId: string, request: RequestInfo = {}, source: ChangeSource = {}) {
    const directory = this.directory()
    return directory.whileLocked(async () => {
      const user = await this.requireUser(userId)
      if (user.hasRole('developer')) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
      if (user.hasRole(SCREEN_ROLE)) throw new DomainError('conflict', 'The Job floor screen login stays outside the employee directory.')
      if (user.employeeId) throw new DomainError('conflict', `${user.loginId} already belongs to an employee.`)
      const employee = await this.employeeFor(employeeId)
      const loginId = await this.freeLoginId(employee, user.id)
      const now = this.deps.clock.now()
      user.setProfile({ loginId, displayName: employee.name }, now)
      user.linkEmployee(employee.id, now)
      this.follow(user, employee)
      await this.persist(user, this.context(request, source))
      await this.deps.sessions.deleteForUser(user.id)
      return this.summary(user)
    })
  }

  /**
   * Brings an employee's login in step with their record, after the Director changed it: name and email, the role,
   * and whether it may sign in (not when the record is on hold or deleted, or its role is on record only). A role
   * change or a disabled login signs it out everywhere. `enable`: the change made the record able to sign in again
   * (made active, restored, or given a role that signs in), so its login is enabled; any other change leaves a login
   * the Developer disabled as it is. Null when the employee has no login.
   */
  async syncEmployee(employee: EmployeeSnapshot, request: RequestInfo = {}, source: ChangeSource = {}, enable = false) {
    const user = await this.deps.users.findByEmployeeId(employee.id)
    if (!user) return null
    const { changed, signOut } = this.follow(user, employee, enable)
    if (changed) await this.persist(user, this.context(request, source))
    if (signOut) await this.deps.sessions.deleteForUser(user.id)
    return { loginId: user.loginId, status: user.status, signedOut: signOut }
  }

  /** Each employee's login, by employee id, with the devices it may sign in on (for the Director's directory). */
  async employeeLogins() {
    const [users, links, devices] = await Promise.all([this.deps.users.list(), this.deps.devices.assignments(), this.deps.devices.list()])
    const byId = new Map(devices.map((device) => [device.id, device]))
    return new Map(users.filter((user) => user.employeeId).map((user) => [user.employeeId!, {
      loginId: user.loginId, status: user.status,
      devices: links.filter((link) => link.userId === user.id).map((link) => byId.get(link.deviceId)).filter((device): device is DeviceRecord => !!device)
        .map((device) => ({ name: device.name ?? device.requesterName ?? 'Unnamed device', status: device.status })),
    }]))
  }

  /** The records the Developer can pick from, each with whether it already has a login. */
  async employeesForLogins() {
    const [employees, users] = await Promise.all([this.directory().list(), this.deps.users.list()])
    const linked = new Set(users.map((user) => user.employeeId).filter(Boolean))
    return employees.map((employee) => ({ ...employee, loginRole: loginRoleOf(employee), hasLogin: linked.has(employee.id), problem: cannotSignIn(employee) }))
  }

  private async employeeFor(employeeId: string) {
    const employee = await this.directory().find(employeeId)
    if (!employee) throw new DomainError('not_found', 'Employee not found.')
    const problem = cannotSignIn(employee)
    if (problem) throw new DomainError('conflict', problem)
    const existing = await this.deps.users.findByEmployeeId(employee.id)
    if (existing) throw new DomainError('conflict', `${employee.name} (${employee.empId}) already has a login.`)
    return employee
  }

  /** The EMP Id as a login ID, unless another login holds it. */
  private async freeLoginId(employee: EmployeeSnapshot, own?: string) {
    const loginId = normalizeLoginId(employee.empId)
    const holder = await this.deps.users.findByLoginId(loginId)
    if (holder && holder.id !== own) throw new DomainError('conflict', `Login ID ${loginId} is already used by ${holder.displayName}'s login. Link that login to ${employee.name} instead.`)
    return loginId
  }

  /**
   * Applies the record to its login; says whether anything changed and whether the login must sign out. A record
   * that can't sign in disables its login; only `enable` turns one on, so the record never undoes a Developer's
   * disable by itself (not at the next edit, nor at a sign-in with the right password).
   */
  private follow(user: User, employee: EmployeeSnapshot, enable = false) {
    const now = this.deps.clock.now()
    const before = JSON.stringify([user.displayName, user.email, user.roles, user.status])
    const role = loginRoleOf(employee)
    user.setProfile({ loginId: user.loginId, displayName: employee.name }, now)
    user.setEmail(employee.email ?? '', now)
    const roleChanged = !!role && !(user.roles.length === 1 && user.roles[0] === role)
    if (roleChanged) user.setRoles([role], now)
    const status: UserStatus = !role || !employee.active ? 'disabled' : enable ? 'active' : user.status
    const disabling = user.status === 'active' && status === 'disabled'
    user.setStatus(status, now)
    return { changed: JSON.stringify([user.displayName, user.email, user.roles, user.status]) !== before, signOut: roleChanged || disabling }
  }

  /** At sign-in: a staff login whose record changed meanwhile is brought in step first. */
  private async followRecord(user: User, context: EventContext) {
    if (!this.employees || !user.employeeId) return
    const employee = await this.employees.find(user.employeeId)
    const { changed, signOut } = employee ? this.follow(user, employee) : { changed: user.status !== 'disabled', signOut: true }
    if (!employee) user.setStatus('disabled', this.deps.clock.now())
    if (changed) await this.persist(user, context)
    if (signOut) await this.deps.sessions.deleteForUser(user.id)
  }

  // ---- Helpers shared with the Developer service ----

  summary(user: User): UserSummary {
    const props = user.toProps()
    return {
      id: props.id, loginId: props.loginId, displayName: props.displayName, email: props.email, roles: props.roles, status: props.status,
      // Only a lock that is still in force; an expired one is just history.
      lockedUntil: user.isLocked(this.deps.clock.now()) ? props.lockedUntil!.toISOString() : null,
      mustChangePassword: props.mustChangePassword, allowedIps: props.allowedIps, allowedHours: props.allowedHours,
      employeeId: props.employeeId, createdAt: props.createdAt.toISOString(),
    }
  }

  async requireUser(userId: string) {
    const user = await this.deps.users.findById(userId)
    if (!user) throw new DomainError('not_found', 'User not found.')
    return user
  }

  async persist(user: User, context: EventContext) {
    await this.deps.users.save(user)
    await this.deps.events.record(user.pullEvents(), context)
  }

  context(request: RequestInfo, source: ChangeSource): EventContext {
    return { ...request, actorId: source.actor?.userId ?? null, deviceId: source.actor?.deviceId ?? null }
  }

  private contextFor(user: User, session: Pick<Session, 'id' | 'deviceId' | 'restricted' | 'activeRole'>): AuthContext {
    const roles = [...user.roles]
    const activeRole = roles.includes('director') && session.activeRole && session.activeRole !== 'developer' ? session.activeRole : null
    return {
      userId: user.id, loginId: user.loginId, displayName: user.displayName, email: user.email, roles, activeRole, permissions: permissionsFor(roles.includes('director') ? [activeRole ?? 'director'] : roles),
      sessionId: session.id, deviceId: session.deviceId, restricted: session.restricted, employeeId: user.employeeId,
    }
  }

  /** Records a refused sign-in and alerts the Developers. */
  private async block(event: Omit<IdentityEvent, 'type'>, reason: string, request: RequestInfo, device: DeviceRecord | null, extra: Record<string, unknown> = {}) {
    await this.deps.events.record([{ ...event, type: 'LoginBlocked', detail: { reason, ...extra } }], request)
    this.deps.alerts.raise({
      type: 'blocked_sign_in', at: event.at, title: `Blocked sign-in${event.loginId ? `: ${event.loginId}` : ''}`,
      details: [`Reason: ${reason}`, device ? `Device: ${device.name ?? device.requesterName ?? 'unnamed'} (${device.status})` : 'Device: not approved', `IP ${request.ip ?? 'unknown'}`],
      link: '/developer/log',
    })
  }

  private async assertNotLastDeveloper(action: string) {
    if ((await this.deps.users.countActiveDevelopers()) <= 1) throw new DomainError('conflict', `You can't ${action} the last active Developer.`)
  }

  private async passwordOrDefault(password?: string) {
    const chosen = password ?? this.deps.defaultPassword
    if (!chosen) throw new DomainError('invalid', 'Give a password, or set DEFAULT_USER_PASSWORD in server/.env.')
    assertPassword(chosen, (await this.settings()).password)
    return chosen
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
