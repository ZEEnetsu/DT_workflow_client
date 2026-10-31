import { describe, expect, it } from 'vitest'
import { DomainError } from '../../src/shared/domain/errors.js'
import { DEV_PASSWORD, memoryIdentity, seedRoles } from '../support/harness.js'

async function setup() {
  const accounts = memoryIdentity()
  await seedRoles(accounts.identity)
  return accounts
}
const codeOf = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: DomainError) => error.code)

describe('sign-in and sessions', () => {
  it('signs in with the shared development password and resolves the session token', async () => {
    const { identity, sessions } = await setup()
    const { token, auth } = await identity.login('PPC', DEV_PASSWORD, { ip: '10.0.0.5' })
    expect(auth.permissions).toContain('rfq:send')
    expect([...sessions.rows.keys()][0]).not.toBe(token)
    expect((await identity.authenticate(token))?.auth.loginId).toBe('ppc')
    expect(await identity.authenticate('not-a-token')).toBeNull()
  })

  it('gives the same answer for an unknown user and a wrong password, and audits both', async () => {
    const { identity, events } = await setup()
    const messageOf = (attempt: Promise<unknown>) => attempt.then(() => 'signed in', (error: DomainError) => error.message)
    const unknown = await messageOf(identity.login('nobody', DEV_PASSWORD))
    const wrong = await messageOf(identity.login('ppc', 'wrong-password'))
    expect([unknown, wrong]).toEqual(['Login ID or password is incorrect.', 'Login ID or password is incorrect.'])
    expect(events.events.filter((event) => event.type === 'LoginFailed').map((event) => event.loginId)).toEqual(['nobody', 'ppc'])
  })

  it('locks the account after five wrong passwords, even for the right password', async () => {
    const { identity } = await setup()
    for (let attempt = 0; attempt < 4; attempt++) expect(await codeOf(identity.login('ppc', 'wrong'))).toBe('unauthenticated')
    expect(await codeOf(identity.login('ppc', 'wrong'))).toBe('locked')
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD))).toBe('locked')
  })

  it('expires sessions and slides them forward when used in the second half of their life', async () => {
    const { identity, clock } = await setup()
    const { token } = await identity.login('designer', DEV_PASSWORD)
    clock.advanceMinutes(7 * 60)
    const renewed = await identity.authenticate(token)
    expect(renewed?.renewedUntil?.toISOString()).toBe('2026-10-02T04:00:00.000Z')
    clock.advanceMinutes(13 * 60)
    expect(await identity.authenticate(token)).toBeNull()
  })

  it('lets background polling read without keeping the session alive', async () => {
    const { identity, clock, sessions } = await setup()
    const { token } = await identity.login('ppc', DEV_PASSWORD)
    const [id] = [...sessions.rows.keys()]
    const before = { ...sessions.rows.get(id)! }
    clock.advanceMinutes(7 * 60)
    const background = await identity.authenticate(token, { renew: false })
    expect(background?.auth.loginId).toBe('ppc')
    expect(background?.renewedUntil).toBeUndefined()
    expect(sessions.rows.get(id)).toMatchObject({ expiresAt: before.expiresAt, lastUsedAt: before.lastUsedAt })
    // Still ends at the original 12 hours, however often a hidden tab polls.
    clock.advanceMinutes(5 * 60)
    expect(await identity.authenticate(token, { renew: false })).toBeNull()
  })

  it('refuses a disabled account and signs it out', async () => {
    const { identity, users } = await setup()
    const { token } = await identity.login('quality', DEV_PASSWORD)
    const quality = await users.findByLoginId('quality')
    await identity.setStatus(quality!.id, 'disabled')
    expect(await identity.authenticate(token)).toBeNull()
    expect(await codeOf(identity.login('quality', DEV_PASSWORD))).toBe('unauthenticated')
  })

  it('changes your password and signs out your other sessions only', async () => {
    const { identity } = await setup()
    const here = await identity.login('ppc', DEV_PASSWORD)
    const elsewhere = await identity.login('ppc', DEV_PASSWORD)
    expect(await codeOf(identity.changePassword(here.auth, 'wrong', 'new-password-1'))).toBe('invalid')
    expect(await codeOf(identity.changePassword(here.auth, DEV_PASSWORD, 'short'))).toBe('invalid')
    await identity.changePassword(here.auth, DEV_PASSWORD, 'new-password-1')
    expect(await identity.authenticate(here.token)).not.toBeNull()
    expect(await identity.authenticate(elsewhere.token)).toBeNull()
    expect(await codeOf(identity.login('ppc', 'new-password-1'))).toBe('ok')
  })
})

describe('account management', () => {
  it('creates users with the shared default password and rejects duplicate login IDs', async () => {
    const { identity } = await setup()
    const user = await identity.createUser({ loginId: 'Neha.Joshi', displayName: 'Neha Joshi', roles: ['mechanist'] })
    expect(user).toMatchObject({ loginId: 'neha.joshi', roles: ['mechanist'], status: 'active', mustChangePassword: true })
    expect(await codeOf(identity.login('neha.joshi', DEV_PASSWORD))).toBe('ok')
    expect(await codeOf(identity.createUser({ loginId: 'neha.joshi', displayName: 'Another', roles: ['quality'] }))).toBe('conflict')
  })

  it('changes Developer accounts only from the command line and protects the last one', async () => {
    const { identity, users } = await setup()
    const developer = await users.findByLoginId('developer')
    expect(await codeOf(identity.setStatus(developer!.id, 'disabled'))).toBe('forbidden')
    expect(await codeOf(identity.setStatus(developer!.id, 'disabled', {}, { cli: true }))).toBe('conflict')
    expect(await codeOf(identity.setRoles(developer!.id, ['ppc'], {}, { cli: true }))).toBe('conflict')
    expect(await codeOf(identity.createUser({ loginId: 'dev2', displayName: 'Second Developer', roles: ['developer', 'ppc'] }, {}, { cli: true }))).toBe('invalid')
    await identity.createUser({ loginId: 'dev2', displayName: 'Second Developer', roles: ['developer'] }, {}, { cli: true })
    expect(await codeOf(identity.setStatus(developer!.id, 'disabled', {}, { cli: true }))).toBe('ok')
  })

  it('resets a password to the default, unlocks the account, signs it out and asks for a new one', async () => {
    const { identity, users } = await setup()
    const { token } = await identity.login('designer', DEV_PASSWORD)
    for (let attempt = 0; attempt < 5; attempt++) await identity.login('designer', 'wrong').catch(() => undefined)
    const designer = await users.findByLoginId('designer')
    const reset = await identity.resetPassword(designer!.id, undefined)
    expect(reset).toMatchObject({ lockedUntil: null, mustChangePassword: true })
    expect(await identity.authenticate(token)).toBeNull()
    const again = await identity.login('designer', DEV_PASSWORD)
    expect(again.auth.restricted).toBe(true)
    expect(await codeOf(identity.changePassword(again.auth, DEV_PASSWORD, DEV_PASSWORD))).toBe('invalid')
    await identity.changePassword(again.auth, DEV_PASSWORD, 'designer-own-1')
    expect(await identity.authenticate(again.token)).toMatchObject({ auth: { restricted: false } })
  })
})
