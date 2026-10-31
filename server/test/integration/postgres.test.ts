/**
 * Runs against a real PostgreSQL database when TEST_DATABASE_URL is set (in server/.env or the shell).
 * The database name must end in `_test`: the suite drops and recreates its schema.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from '../../src/shared/infrastructure/db/client.js'
import { systemClock } from '../../src/shared/application/clock.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import { argon2Hasher } from '../../src/modules/identity/infrastructure/argon2-hasher.js'
import {
  DrizzleAuthEventLog, DrizzleDeviceRepository, DrizzlePasswordHistory, DrizzleSessionRepository, DrizzleSettingsRepository, DrizzleUserRepository,
} from '../../src/modules/identity/infrastructure/drizzle-repositories.js'
import { authEvents } from '../../src/modules/identity/infrastructure/schema.js'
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

    await identity.setRoles(ppcUser.id, ['ppc'])
    expect((await users.findByLoginId('ppc'))?.roles).toEqual(['ppc'])
    await identity.resetPassword(ppcUser.id, undefined)
    expect(await identity.authenticate(token)).toBeNull()
    expect((await users.findByLoginId('ppc'))?.mustChangePassword).toBe(true)

    const developer = (await users.findByLoginId('admin'))!
    await expect(identity.setStatus(developer.id, 'disabled', {}, { cli: true })).rejects.toThrow(/last active Developer/)
    const events = await database.db.select().from(authEvents)
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['UserCreated', 'LoginSucceeded', 'DeviceSeen', 'DeviceRequested', 'UserRolesChanged', 'PasswordChanged']))
  })
})
