/**
 * Runs against a real PostgreSQL database when TEST_DATABASE_URL is set (in server/.env or the shell).
 * The database name must end in `_test`: the suite drops and recreates its schema.
 */
import { existsSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from '../../src/shared/infrastructure/db/client.js'
import { systemClock } from '../../src/shared/application/clock.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import { argon2Hasher } from '../../src/modules/identity/infrastructure/argon2-hasher.js'
import { DrizzleAuthEventLog, DrizzleSessionRepository, DrizzleUserRepository } from '../../src/modules/identity/infrastructure/drizzle-repositories.js'
import { authEvents } from '../../src/modules/identity/infrastructure/schema.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const url = process.env.TEST_DATABASE_URL
const safe = !!url && new URL(url).pathname.replace(/^\//, '').endsWith('_test')

describe.skipIf(!safe)('identity on PostgreSQL', () => {
  const database = createDatabase(url ?? 'postgres://unused/unused_test')
  const users = new DrizzleUserRepository(database.db)
  const sessions = new DrizzleSessionRepository(database.db)
  const identity = new IdentityService({
    users, sessions, events: new DrizzleAuthEventLog(database.db), hasher: argon2Hasher, clock: systemClock, sessionTtlHours: 12, defaultPassword: 'denso-dev-2026',
  })

  beforeAll(async () => {
    await database.db.execute(sql`drop schema if exists public cascade`)
    await database.db.execute(sql`drop schema if exists drizzle cascade`)
    await database.db.execute(sql`create schema public`)
    await migrate(database.db, { migrationsFolder: 'drizzle' })
  })
  afterAll(() => database.pool.end())

  it('applies the migration and round-trips users, roles, sessions and audit events', async () => {
    const admin = await identity.createUser({ loginId: 'admin', displayName: 'System Admin', roles: ['admin'] })
    await identity.createUser({ loginId: 'ppc', displayName: 'Rahul Mehta', roles: ['ppc', 'designer'] })
    expect(await users.countActiveAdmins()).toBe(1)
    expect((await users.findByLoginId('ppc'))?.roles).toEqual(expect.arrayContaining(['ppc', 'designer']))

    const { token, auth } = await identity.login('PPC', 'denso-dev-2026', { ip: '127.0.0.1', userAgent: 'vitest' })
    expect(auth.permissions).toEqual(expect.arrayContaining(['rfq:send', 'parts.design:write']))
    expect((await identity.authenticate(token))?.auth.loginId).toBe('ppc')

    const ppc = await users.findByLoginId('ppc')
    await identity.setRoles(ppc!.id, ['ppc'])
    expect((await users.findByLoginId('ppc'))?.roles).toEqual(['ppc'])
    await identity.resetPassword(ppc!.id, undefined)
    expect(await identity.authenticate(token)).toBeNull()

    await expect(identity.setStatus(admin.id, 'disabled')).rejects.toThrow(/last active Admin/)
    const events = await database.db.select().from(authEvents)
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['UserCreated', 'LoginSucceeded', 'UserRolesChanged', 'PasswordChanged']))
  })
})
