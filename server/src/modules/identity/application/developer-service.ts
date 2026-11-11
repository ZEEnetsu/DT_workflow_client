import { formatRequestCode, type Fingerprint } from '../../../shared/domain/device-proof.js'
import { DomainError } from '../../../shared/domain/errors.js'
import type { Role } from '../domain/access.js'
import { ipAllowed, withinHours, type AllowedHours } from '../domain/account-rules.js'
import {
  cleanDeviceText, DEVICE_NAME_MAX, deviceSummary, fingerprintDiff, fingerprintHash, UNUSED_DAYS,
  type DeviceRecord, type DeviceStatus, type FingerprintChange,
} from '../domain/device.js'
import type { IdentityEvent } from '../domain/events.js'
import type { AuthEventQuery } from '../domain/ports.js'
import { normalizeSecuritySettings, type SecurityMode, type SecuritySettings } from '../domain/security-settings.js'
import type { User } from '../domain/user.js'
import type { AuthContext, IdentityService, RequestInfo, ResolvedDeps, UserSummary } from './identity-service.js'

export interface DeviceView {
  id: string
  name: string | null
  status: DeviceStatus
  summary: string
  requesterName: string | null
  requesterNote: string | null
  requestCode: string | null
  requestExpiresAt: string | null
  fingerprint: Fingerprint
  /** Changed devices: what differs from the approved fingerprint. */
  changes: FingerprintChange[]
  firstIp: string | null
  lastIp: string | null
  userAgent: string | null
  lastSeenAt: string
  lastSignInAt: string | null
  createdAt: string
  approvedAt: string | null
  approvedBy: string | null
  revokedAt: string | null
  accountIds: string[]
  /** Accounts that signed in on it (Watch mode and after). */
  seenAccountIds: string[]
  /** Approved but no sign-in for 30+ days. */
  unused: boolean
}

export interface AccountLite { id: string; loginId: string; displayName: string; roles: Role[]; status: 'active' | 'disabled' }
export type AccountView = UserSummary & { deviceIds: string[] }
export interface Link { deviceId: string; userId: string }

const DEVELOPER_ON_SERVER = 'Another Developer\'s account is managed on the server (SSH).'
const iso = (date: Date | null) => date?.toISOString() ?? null
const pairs = (links: readonly Link[]) => new Set(links.map((link) => `${link.deviceId}|${link.userId}`))

/** Everything the Developer panel does. Every change is audited with the Developer as actor. */
export class DeveloperService {
  constructor(private deps: ResolvedDeps, private identity: IdentityService) {}

  // ---- Devices ----

  async overview(actor: AuthContext) {
    const [devices, users, links, sightings, mode] = await Promise.all([
      this.deps.devices.list(), this.deps.users.list(), this.deps.devices.assignments(), this.deps.devices.sightings(), this.identity.mode(),
    ])
    const users_ = new Map(users.map((user) => [user.id, user]))
    const now = this.deps.clock.now().getTime()
    const view = (device: DeviceRecord): DeviceView => ({
      id: device.id, name: device.name, status: device.status, summary: deviceSummary(device.fingerprint),
      requesterName: device.requesterName, requesterNote: device.requesterNote,
      requestCode: device.requestCode && (device.status === 'pending' || device.status === 'changed') ? formatRequestCode(device.requestCode) : null,
      requestExpiresAt: iso(device.requestExpiresAt), fingerprint: device.fingerprint,
      changes: device.status === 'changed' && device.pendingFingerprint ? fingerprintDiff(device.fingerprint, device.pendingFingerprint) : [],
      firstIp: device.firstIp, lastIp: device.lastIp, userAgent: device.userAgent, lastSeenAt: device.lastSeenAt.toISOString(), lastSignInAt: iso(device.lastSignInAt),
      createdAt: device.createdAt.toISOString(), approvedAt: iso(device.approvedAt), approvedBy: device.approvedBy ? users_.get(device.approvedBy)?.loginId ?? null : null,
      revokedAt: iso(device.revokedAt),
      accountIds: links.filter((link) => link.deviceId === device.id).map((link) => link.userId),
      seenAccountIds: sightings.filter((sighting) => sighting.deviceId === device.id).map((sighting) => sighting.userId),
      unused: device.status === 'approved' && now - (device.lastSignInAt ?? device.approvedAt ?? device.createdAt).getTime() > UNUSED_DAYS * 86_400_000,
    })
    return {
      mode,
      currentDeviceId: actor.deviceId ?? null,
      devices: devices.map(view),
      accounts: users.map((user): AccountLite => ({ id: user.id, loginId: user.loginId, displayName: user.displayName, roles: [...user.roles], status: user.status })),
    }
  }

  /** Approves a request, a seen device, a revoked one again, or a changed device's new fingerprint; sets exactly these accounts. */
  async approve(actor: AuthContext, deviceId: string, input: { name: string; accountIds: string[] }, request: RequestInfo) {
    const device = await this.requireDevice(deviceId)
    if (device.status === 'approved') throw new DomainError('conflict', 'This device is already approved.')
    const name = cleanDeviceText(input.name, DEVICE_NAME_MAX, 'Device name', true)
    const now = this.deps.clock.now()
    const changes = device.status === 'changed' && device.pendingFingerprint ? fingerprintDiff(device.fingerprint, device.pendingFingerprint) : []
    const from = device.status
    if (device.pendingFingerprint) {
      device.fingerprint = device.pendingFingerprint
      device.fingerprintHash = fingerprintHash(device.pendingFingerprint)
    }
    Object.assign(device, {
      status: 'approved', name, pendingFingerprint: null, requestCode: null, requestExpiresAt: null, approvedAt: now, approvedBy: actor.userId, revokedAt: null, revokedBy: null,
    })
    await this.setAccountsOn(actor, device.id, input.accountIds, request, false)
    await this.deps.devices.save(device)
    const accounts = await this.loginIds(input.accountIds)
    await this.record([{ type: 'DeviceApproved', loginId: '', at: now, deviceId: device.id, detail: { name, from, accounts, ...(changes.length ? { changes } : {}) } }], actor, request)
    return this.deviceOut(actor, device.id)
  }

  async approveSeen(actor: AuthContext, items: { deviceId: string; name: string; accountIds: string[] }[], request: RequestInfo) {
    for (const item of items) await this.approve(actor, item.deviceId, item, request)
    return this.overview(actor)
  }

  async rename(actor: AuthContext, deviceId: string, rawName: string, request: RequestInfo) {
    const device = await this.requireDevice(deviceId)
    const name = cleanDeviceText(rawName, DEVICE_NAME_MAX, 'Device name', true)
    if (name !== device.name) {
      await this.record([{ type: 'DeviceRenamed', loginId: '', at: this.deps.clock.now(), deviceId, detail: { from: device.name, to: name } }], actor, request)
      await this.deps.devices.save({ ...device, name })
    }
    return this.deviceOut(actor, deviceId)
  }

  /** Revoked devices are refused at once; their sessions end. The account links stay, so approving again can restore them. */
  async revoke(actor: AuthContext, deviceId: string, request: RequestInfo) {
    const device = await this.requireDevice(deviceId)
    if (device.status === 'revoked') return this.deviceOut(actor, deviceId)
    if (deviceId === actor.deviceId && (await this.identity.mode()) === 'enforce') throw new DomainError('conflict', 'You are signed in on this device. Revoking it would lock you out.')
    const now = this.deps.clock.now()
    await this.deps.devices.save({ ...device, status: 'revoked', requestCode: null, requestExpiresAt: null, pendingFingerprint: null, revokedAt: now, revokedBy: actor.userId })
    const ended = await this.deps.sessions.deleteForDevice(deviceId)
    await this.record([{ type: 'DeviceRevoked', loginId: '', at: now, deviceId, detail: { name: device.name, from: device.status, sessionsEnded: ended } }], actor, request)
    return this.deviceOut(actor, deviceId)
  }

  async setDeviceAccounts(actor: AuthContext, deviceId: string, accountIds: string[], request: RequestInfo) {
    await this.requireDevice(deviceId)
    await this.setAccountsOn(actor, deviceId, accountIds, request, true)
    return this.deviceOut(actor, deviceId)
  }

  async setUserDevices(actor: AuthContext, userId: string, deviceIds: string[], request: RequestInfo) {
    await this.manageable(actor, userId)
    const current = (await this.deps.devices.assignments()).filter((link) => link.userId === userId)
    const wanted = new Set(deviceIds)
    await this.applyLinks(actor, {
      add: [...wanted].filter((deviceId) => !current.some((link) => link.deviceId === deviceId)).map((deviceId) => ({ deviceId, userId })),
      remove: current.filter((link) => !wanted.has(link.deviceId)).map(({ deviceId }) => ({ deviceId, userId })),
    }, request)
    return (await this.accounts()).find((account) => account.id === userId)!
  }

  /** The matrix tab: many ticks saved together. */
  async saveMatrix(actor: AuthContext, changes: { deviceId: string; userId: string; assigned: boolean }[], request: RequestInfo) {
    const existing = pairs(await this.deps.devices.assignments())
    await this.applyLinks(actor, {
      add: changes.filter((change) => change.assigned && !existing.has(`${change.deviceId}|${change.userId}`)),
      remove: changes.filter((change) => !change.assigned && existing.has(`${change.deviceId}|${change.userId}`)),
    }, request)
    return this.overview(actor)
  }

  async signOutDevice(actor: AuthContext, deviceId: string, request: RequestInfo) {
    const device = await this.requireDevice(deviceId)
    const ended = await this.deps.sessions.deleteForDevice(deviceId)
    await this.record([{ type: 'SessionEnded', loginId: '', at: this.deps.clock.now(), deviceId, detail: { reason: 'signed out by Developer', device: device.name, sessionsEnded: ended } }], actor, request)
    return { sessionsEnded: ended }
  }

  // ---- Accounts ----

  async accounts(): Promise<AccountView[]> {
    const [users, links] = await Promise.all([this.identity.listUsers(), this.deps.devices.assignments()])
    return users.map((user) => ({ ...user, deviceIds: links.filter((link) => link.userId === user.id).map((link) => link.deviceId) }))
  }

  /** Networks and hours. Your own rules can't be set so that they sign you out right now. */
  async setRules(actor: AuthContext, userId: string, rules: { allowedIps: string[]; allowedHours: AllowedHours | null }, request: RequestInfo) {
    const user = await this.manageable(actor, userId)
    const now = this.deps.clock.now()
    user.setRules(rules, now)
    if (user.id === actor.userId && (!ipAllowed(request.ip, user.rules.allowedIps) || !withinHours(user.rules.allowedHours, now))) {
      throw new DomainError('conflict', 'These rules would sign you out right now. Include your current network and time.')
    }
    await this.identity.persist(user, this.identity.context(request, { actor }))
    return (await this.accounts()).find((account) => account.id === userId)!
  }

  async signOutUser(actor: AuthContext, userId: string, request: RequestInfo) {
    const user = await this.identity.requireUser(userId)
    const ended = await this.deps.sessions.deleteForUser(userId, user.id === actor.userId ? actor.sessionId : undefined)
    await this.record([{ type: 'SessionEnded', userId, loginId: user.loginId, at: this.deps.clock.now(), detail: { reason: 'signed out by Developer', sessionsEnded: ended } }], actor, request)
    return { sessionsEnded: ended }
  }

  /** Everyone but the Developer pressing the button. */
  async signOutEveryone(actor: AuthContext, request: RequestInfo) {
    const ended = await this.deps.sessions.deleteAll(actor.sessionId)
    await this.record([{ type: 'SessionEnded', loginId: '', at: this.deps.clock.now(), detail: { reason: 'everyone signed out by Developer', sessionsEnded: ended } }], actor, request)
    return { sessionsEnded: ended }
  }

  // ---- Settings ----

  async settingsView(actor: AuthContext) {
    const [settings, users, links, devices] = await Promise.all([this.identity.settings(), this.deps.users.list(), this.deps.devices.assignments(), this.deps.devices.list()])
    const approved = new Set(devices.filter((device) => device.status === 'approved').map((device) => device.id))
    const ready = (userId: string) => links.some((link) => link.userId === userId && approved.has(link.deviceId))
    return {
      settings,
      accountsWithoutDevice: users.filter((user) => user.status === 'active' && !ready(user.id)).map((user) => ({ id: user.id, loginId: user.loginId, displayName: user.displayName })),
      currentDeviceReady: !!actor.deviceId && approved.has(actor.deviceId) && links.some((link) => link.userId === actor.userId && link.deviceId === actor.deviceId),
    }
  }

  async saveSettings(actor: AuthContext, input: unknown, request: RequestInfo) {
    const next = normalizeSecuritySettings(input)
    const before = await this.identity.settings()
    if (next.mode === 'enforce' && before.mode !== 'enforce' && !(await this.settingsView(actor)).currentDeviceReady) {
      throw new DomainError('conflict', 'Approve this device for your own account first. Switching to Enforce from here would lock you out.')
    }
    if (JSON.stringify(next) !== JSON.stringify(before)) {
      const now = this.deps.clock.now()
      await this.deps.settings.save(next, actor.userId, now)
      this.identity.forgetSettings()
      await this.record([{ type: 'SecuritySettingsChanged', loginId: '', at: now, detail: { from: before, to: next } }], actor, request)
    }
    return this.settingsView(actor)
  }

  /** For the command line's recovery: lets the account sign in from any network at any time again. */
  async clearRulesFromServer(loginId: string) {
    const user = await this.deps.users.findByLoginId(loginId)
    if (!user) throw new DomainError('not_found', `No account "${loginId}".`)
    user.setRules({ allowedIps: [], allowedHours: null }, this.deps.clock.now())
    await this.identity.persist(user, { ip: 'cli' })
    return user.loginId
  }

  /** For the command line's recovery: no actor, no self-lockout guard. */
  async setModeFromServer(mode: SecurityMode) {
    const before = await this.identity.settings()
    const next: SecuritySettings = { ...before, mode }
    if (before.mode === mode) return next
    const now = this.deps.clock.now()
    await this.deps.settings.save(next, null, now)
    this.identity.forgetSettings()
    await this.deps.events.record([{ type: 'SecuritySettingsChanged', loginId: '', at: now, detail: { from: before, to: next } }], { ip: 'cli' })
    return next
  }

  /** For the command line: approve by code (or re-approve a changed device) and add accounts. */
  async approveFromServer(code: string, loginIds: string[], name?: string) {
    const device = await this.deps.devices.findByRequestCode(code)
    if (!device) throw new DomainError('not_found', `No device is waiting with code ${formatRequestCode(code)}.`)
    const users = await Promise.all(loginIds.map(async (loginId) => {
      const user = await this.deps.users.findByLoginId(loginId)
      if (!user) throw new DomainError('not_found', `No account "${loginId}".`)
      return user
    }))
    const now = this.deps.clock.now()
    const finalName = cleanDeviceText(name ?? device.name ?? device.requesterName ?? 'Device', DEVICE_NAME_MAX, 'Device name', true)
    if (device.pendingFingerprint) {
      device.fingerprint = device.pendingFingerprint
      device.fingerprintHash = fingerprintHash(device.pendingFingerprint)
    }
    const from = device.status
    Object.assign(device, { status: 'approved', name: finalName, pendingFingerprint: null, requestCode: null, requestExpiresAt: null, approvedAt: now, approvedBy: null, revokedAt: null, revokedBy: null })
    await this.deps.devices.save(device)
    await this.deps.devices.changeAssignments({ add: users.map((user) => ({ deviceId: device.id, userId: user.id })), remove: [] }, null, now)
    await this.deps.events.record([{ type: 'DeviceApproved', loginId: '', at: now, deviceId: device.id, detail: { name: finalName, from, accounts: users.map((user) => user.loginId) } }], { ip: 'cli' })
    return { name: finalName, accounts: users.map((user) => user.loginId) }
  }

  // ---- Security log ----

  async log(filter: Omit<AuthEventQuery, 'limit' | 'offset'> & { limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200)
    const offset = Math.max(filter.offset ?? 0, 0)
    const [{ rows, total }, users, devices] = await Promise.all([this.deps.events.query({ ...filter, limit, offset }), this.deps.users.list(), this.deps.devices.list()])
    const users_ = new Map(users.map((user) => [user.id, user]))
    const devices_ = new Map(devices.map((device) => [device.id, device]))
    return {
      total,
      rows: rows.map((row) => ({
        id: row.id, type: row.type, at: row.at.toISOString(), loginId: row.loginId, ip: row.ip, userAgent: row.userAgent, detail: row.detail,
        user: row.userId && users_.has(row.userId) ? { id: row.userId, loginId: users_.get(row.userId)!.loginId, displayName: users_.get(row.userId)!.displayName } : null,
        actor: row.actorId && users_.has(row.actorId) ? { id: row.actorId, loginId: users_.get(row.actorId)!.loginId } : null,
        device: row.deviceId ? { id: row.deviceId, name: devices_.get(row.deviceId)?.name ?? devices_.get(row.deviceId)?.requesterName ?? null } : null,
      })),
    }
  }

  // ---- Helpers ----

  private async requireDevice(deviceId: string) {
    const device = await this.deps.devices.findById(deviceId)
    if (!device) throw new DomainError('not_found', 'Device not found.')
    return device
  }

  private async deviceOut(actor: AuthContext, deviceId: string) {
    return (await this.overview(actor)).devices.find((device) => device.id === deviceId)!
  }

  /** Your own account and business accounts; another Developer's account is for the command line. */
  private async manageable(actor: AuthContext, userId: string): Promise<User> {
    const user = await this.identity.requireUser(userId)
    if (user.hasRole('developer') && user.id !== actor.userId) throw new DomainError('forbidden', DEVELOPER_ON_SERVER)
    return user
  }

  private async setAccountsOn(actor: AuthContext, deviceId: string, accountIds: string[], request: RequestInfo, audit: boolean) {
    const current = (await this.deps.devices.assignments()).filter((link) => link.deviceId === deviceId)
    const wanted = new Set(accountIds)
    await this.applyLinks(actor, {
      add: [...wanted].filter((userId) => !current.some((link) => link.userId === userId)).map((userId) => ({ deviceId, userId })),
      remove: current.filter((link) => !wanted.has(link.userId)).map(({ userId }) => ({ deviceId, userId })),
    }, request, audit)
  }

  /**
   * Checks every account and device, refuses to unlink you from the device you're using (in Enforce), then saves the
   * links in one go and ends the sessions of removed pairs.
   */
  private async applyLinks(actor: AuthContext, changes: { add: Link[]; remove: Link[] }, request: RequestInfo, audit = true) {
    if (!changes.add.length && !changes.remove.length) return
    for (const userId of new Set([...changes.add, ...changes.remove].map((link) => link.userId))) await this.manageable(actor, userId)
    for (const deviceId of new Set([...changes.add, ...changes.remove].map((link) => link.deviceId))) await this.requireDevice(deviceId)
    if ((await this.identity.mode()) === 'enforce' && changes.remove.some((link) => link.deviceId === actor.deviceId && link.userId === actor.userId)) {
      throw new DomainError('conflict', 'You are signed in on this device. Removing your account from it would lock you out.')
    }
    const now = this.deps.clock.now()
    await this.deps.devices.changeAssignments(changes, actor.userId, now)
    for (const link of changes.remove) await this.deps.sessions.deleteForDevice(link.deviceId, link.userId)
    if (!audit) return
    const byDevice = new Map<string, { added: string[]; removed: string[] }>()
    for (const [kind, list] of [['added', changes.add], ['removed', changes.remove]] as const) {
      for (const link of list) {
        const entry = byDevice.get(link.deviceId) ?? { added: [], removed: [] }
        entry[kind].push(link.userId)
        byDevice.set(link.deviceId, entry)
      }
    }
    const events: IdentityEvent[] = []
    for (const [deviceId, { added, removed }] of byDevice) {
      events.push({ type: 'DeviceAccountsChanged', loginId: '', at: now, deviceId, detail: { added: await this.loginIds(added), removed: await this.loginIds(removed) } })
    }
    await this.record(events, actor, request)
  }

  private async loginIds(userIds: readonly string[]) {
    const users = await this.deps.users.list()
    return userIds.map((id) => users.find((user) => user.id === id)?.loginId ?? id)
  }

  private record(events: IdentityEvent[], actor: AuthContext, request: RequestInfo) {
    return this.deps.events.record(events, this.identity.context(request, { actor }))
  }
}
