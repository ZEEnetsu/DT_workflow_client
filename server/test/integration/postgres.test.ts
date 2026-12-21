/**
 * Runs against a real PostgreSQL database when TEST_DATABASE_URL is set (in server/.env or the shell).
 * The database name must end in `_test`: the suite drops and recreates its schema.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from '../../src/shared/infrastructure/db/client.js'
import { systemClock } from '../../src/shared/application/clock.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import { argon2Hasher } from '../../src/modules/identity/infrastructure/argon2-hasher.js'
import {
  DrizzleAuthEventLog, DrizzleDeviceRepository, DrizzlePasswordHistory, DrizzleSessionRepository, DrizzleSettingsRepository, DrizzleUserRepository,
} from '../../src/modules/identity/infrastructure/drizzle-repositories.js'
import { authEvents, devices as deviceRows } from '../../src/modules/identity/infrastructure/schema.js'
import { notificationDigests, notificationReads, notifications } from '../../src/modules/notifications/infrastructure/schema.js'
import { normalizeRequestCode } from '../../src/shared/domain/device-proof.js'
import { TestBrowser } from '../support/device.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const url = process.env.TEST_DATABASE_URL
const safe = !!url && new URL(url).pathname.replace(/^\//, '').endsWith('_test')

/** The migrations folder as it was before the Developer role (0000–0004). */
function migrationsBefore(tag: string) {
  const folder = mkdtempSync(path.join(tmpdir(), 'dt-migrations-'))
  cpSync('drizzle', folder, { recursive: true })
  const journalPath = path.join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.slice(0, journal.entries.findIndex((entry) => entry.tag === tag))
  writeFileSync(journalPath, JSON.stringify(journal))
  return folder
}

describe.skipIf(!safe)('identity on PostgreSQL', () => {
  const database = createDatabase(url ?? 'postgres://unused/unused_test')
  const users = new DrizzleUserRepository(database.db)
  const sessions = new DrizzleSessionRepository(database.db)
  const devices = new DrizzleDeviceRepository(database.db)
  const identity = new IdentityService({
    users, sessions, devices, events: new DrizzleAuthEventLog(database.db), settings: new DrizzleSettingsRepository(database.db), passwordHistory: new DrizzlePasswordHistory(database.db),
    hasher: argon2Hasher, clock: systemClock, sessionTtlHours: 12, defaultPassword: 'denso-dev-2026',
  })

  beforeAll(async () => {
    await database.db.execute(sql`drop schema if exists public cascade`)
    await database.db.execute(sql`drop schema if exists drizzle cascade`)
    await database.db.execute(sql`create schema public`)
    // Accounts from before the Developer role: an Admin, and an Admin who was also PPC.
    const before = migrationsBefore('0005_developer_device_lock')
    try { await migrate(database.db, { migrationsFolder: before }) } finally { rmSync(before, { recursive: true, force: true }) }
    await database.db.execute(sql`insert into users (id, login_id, display_name, password_hash, password_changed_at, created_at, updated_at) values
      ('00000000-0000-4000-8000-000000000001', 'admin', 'System Admin', 'x', now(), now(), now()),
      ('00000000-0000-4000-8000-000000000002', 'mixed', 'Admin and PPC', 'x', now(), now(), now())`)
    await database.db.execute(sql`insert into user_roles (user_id, role) values
      ('00000000-0000-4000-8000-000000000001', 'admin'), ('00000000-0000-4000-8000-000000000002', 'admin'), ('00000000-0000-4000-8000-000000000002', 'ppc')`)
    await migrate(database.db, { migrationsFolder: 'drizzle' })
  })
  afterAll(() => database.pool.end())

  it('turns Admins into Developers, drops Developer from mixed accounts, and starts in Watch mode', async () => {
    expect((await users.findByLoginId('admin'))?.roles).toEqual(['developer'])
    expect((await users.findByLoginId('mixed'))?.roles).toEqual(['ppc'])
    expect((await identity.settings()).mode).toBe('watch')
  })

  it('round-trips users, roles, sessions, devices and audit events', async () => {
    const ppcUser = await identity.createUser({ loginId: 'ppc', displayName: 'Rahul Mehta', roles: ['ppc', 'designer'] }, {}, { cli: true })
    expect(await users.countActiveDevelopers()).toBe(1)
    expect((await users.findByLoginId('ppc'))?.roles).toEqual(expect.arrayContaining(['ppc', 'designer']))

    const pc = await TestBrowser.create()
    const { token, auth } = await identity.login('PPC', 'denso-dev-2026', { ip: '127.0.0.1', userAgent: 'vitest' }, await pc.proof(identity, 'login'))
    expect(auth.permissions).toEqual(expect.arrayContaining(['rfq:send', 'parts.design:write']))
    expect((await identity.authenticate(token))).toMatchObject({ auth: { loginId: 'ppc', deviceId: auth.deviceId } })
    const [seen] = await devices.list()
    expect(seen).toMatchObject({ status: 'seen', fingerprint: pc.fingerprint })
    expect(await devices.sightings()).toEqual([expect.objectContaining({ deviceId: seen!.id, userId: ppcUser.id, count: 1 })])
    // A later check updates the record only while its status is unchanged.
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), { ip: '127.0.0.2' })).toEqual({ state: 'seen', mode: 'watch' })
    expect((await devices.findById(seen!.id))?.lastIp).toBe('127.0.0.2')
    expect(await devices.updateIfStatus(seen!.id, 'approved', { name: 'never' })).toBe(false)

    const requested = await identity.devices.request(await (await TestBrowser.create()).proof(identity, 'request'), { name: 'Desk 2' }, { ip: '127.0.0.1' })
    expect((await devices.findByRequestCode(normalizeRequestCode(requested.code!)))?.status).toBe('pending')
    await devices.changeAssignments({ add: [{ deviceId: seen!.id, userId: ppcUser.id }], remove: [] }, null, new Date())
    expect(await devices.isAssigned(seen!.id, ppcUser.id)).toBe(true)

    // Roles of a business login change only on the server (CLI) since logins follow employee records.
    await identity.setRoles(ppcUser.id, ['ppc'], {}, { cli: true })
    expect((await users.findByLoginId('ppc'))?.roles).toEqual(['ppc'])
    await identity.resetPassword(ppcUser.id, undefined)
    expect(await identity.authenticate(token)).toBeNull()
    expect((await users.findByLoginId('ppc'))?.mustChangePassword).toBe(true)

    const developer = (await users.findByLoginId('admin'))!
    await expect(identity.setStatus(developer.id, 'disabled', {}, { cli: true })).rejects.toThrow(/last active Developer/)
    const events = await database.db.select().from(authEvents)
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['UserCreated', 'LoginSucceeded', 'DeviceSeen', 'DeviceRequested', 'UserRolesChanged', 'PasswordChanged']))
  })

  it('stores the employee a login belongs to, finds it by that record, and allows one login per employee', async () => {
    const now = new Date()
    const { User } = await import('../../src/modules/identity/domain/user.js')
    const make = (id: string, loginId: string) => User.create({ id, loginId, displayName: 'Ravi Kumar', roles: ['ppc'], employeeId: 'emp-record-1', passwordHash: 'x', now })
    await users.save(make('00000000-0000-4000-8000-0000000000e1', 'DT/2026_07'))
    expect((await users.findByEmployeeId('emp-record-1'))?.loginId).toBe('dt/2026_07')
    expect((await users.findByLoginId('dt/2026_07'))?.employeeId).toBe('emp-record-1')
    await expect(users.save(make('00000000-0000-4000-8000-0000000000e2', 'emp-other'))).rejects.toThrow()
    expect(await users.findByEmployeeId('missing')).toBeNull()
  })

  it('cascades account deletion while preserving audit and notification history', async () => {
    const user = await identity.createUser({ loginId: 'delete.test', displayName: 'Deleted Person', email: 'person@example.test', roles: ['quality'], mustChangePassword: false })
    const pc = await TestBrowser.create()
    const login = await identity.login(user.loginId, 'denso-dev-2026', {}, await pc.proof(identity, 'login'))
    const deviceId = login.auth.deviceId!
    const now = new Date()
    await devices.changeAssignments({ add: [{ deviceId, userId: user.id }], remove: [] }, user.id, now)
    await database.db.update(deviceRows).set({ approvedBy: user.id, revokedBy: user.id }).where(eq(deviceRows.id, deviceId))
    await identity.resetPassword(user.id, 'delete-fixed-2026', {}, {}, false)
    const notificationId = '00000000-0000-4000-8000-000000000099'
    await database.db.insert(notifications).values({ id: notificationId, role: 'quality', kind: 'update', type: 'test', severity: 'info', title: 'Business history', body: 'Still retained', link: '/quality', createdAt: now })
    await database.db.insert(notificationReads).values({ notificationId, userId: user.id, readAt: now })
    await database.db.insert(notificationDigests).values({ userId: user.id, day: '2026-11-13', status: 'sent', sentAt: now })
    await identity.setStatus(user.id, 'disabled')
    // Reproduce a stale session to exercise the deletion cascade, not only disable's sign-out.
    await sessions.create({ id: 'stale-delete-test', userId: user.id, createdAt: now, expiresAt: new Date(now.getTime() + 60_000), lastUsedAt: now, deviceId, deviceProvedAt: now, restricted: false, ip: null, userAgent: null })
    await new DrizzleAuthEventLog(database.db).record([{ type: 'EmailChanged', loginId: 'admin', at: now }], { actorId: user.id })
    await identity.deleteUser(user.id, {}, { cli: true })
    expect(await users.findById(user.id)).toBeNull()
    for (const table of ['user_roles', 'sessions', 'device_accounts', 'device_sightings', 'password_history', 'notification_reads', 'notification_digests']) {
      const { rows } = await database.pool.query(`select count(*)::int as count from ${table} where user_id = $1`, [user.id])
      expect(rows[0].count, table).toBe(0)
    }
    const audit = await database.db.select().from(authEvents).where(eq(authEvents.loginId, 'delete.test'))
    expect(audit.length).toBeGreaterThan(0)
    expect(audit.every((row) => row.userId === null)).toBe(true)
    expect(audit.find((row) => row.type === 'UserDeleted')).toMatchObject({ detail: { displayName: 'Deleted Person', roles: ['quality'], email: 'person@example.test' } })
    expect((await devices.findById(deviceId))).toMatchObject({ approvedBy: null, revokedBy: null })
    expect((await database.db.select().from(authEvents)).some((row) => row.actorUserId === user.id)).toBe(false)
    expect(await database.db.select().from(notifications).where(eq(notifications.id, notificationId))).toHaveLength(1)
    expect((await identity.createUser({ loginId: 'delete.test', displayName: 'Replacement', roles: ['quality'] })).id).not.toBe(user.id)
  })
})
