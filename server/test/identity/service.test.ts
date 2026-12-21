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
  it('switches only a Director session between business roles without changing the actor', async () => {
    const { identity, events } = await setup()
    const director = await identity.login('director', DEV_PASSWORD)
    const otherSession = await identity.login('director', DEV_PASSWORD)
    expect(identity.profile(director.auth).activeRole).toBe('director')
    expect(await codeOf(identity.switchRole((await identity.authenticate((await identity.login('ppc', DEV_PASSWORD)).token))!.auth, 'designer'))).toBe('forbidden')
    expect(await codeOf(identity.switchRole(director.auth, 'developer'))).toBe('invalid')
    const designer = await identity.switchRole(director.auth, 'designer')
    expect(designer).toMatchObject({ user: { id: director.auth.userId, displayName: director.auth.displayName, roles: ['director'] }, activeRole: 'designer', workspaces: [{ key: 'designer' }] })
    expect(designer.permissions).toContain('parts.design:write')
    expect(designer.permissions).not.toContain('projects:write')
    expect((await identity.authenticate(director.token))?.auth).toMatchObject({ userId: director.auth.userId, displayName: director.auth.displayName, activeRole: 'designer' })
    expect((await identity.authenticate(otherSession.token))?.auth.activeRole).toBeNull()
    const current = (await identity.authenticate(director.token))!.auth
    expect((await identity.switchRole(current, 'director')).permissions).toContain('projects:write')
    expect(events.events.filter((event) => event.type === 'RoleSwitched').map((event) => event.detail)).toEqual([{ from: 'director', to: 'designer' }, { from: 'designer', to: 'director' }])
  })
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
    expect([unknown, wrong]).toEqual(['Employee ID or password is incorrect.', 'Employee ID or password is incorrect.'])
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
  it('renames an account and signs it out when the login ID changes', async () => {
    const { identity, users, events } = await setup()
    const { token } = await identity.login('quality', DEV_PASSWORD)
    const elsewhere = await identity.login('quality', DEV_PASSWORD)
    const quality = (await users.findByLoginId('quality'))!
    expect(await codeOf(identity.setProfile(quality.id, { loginId: 'PPC', displayName: 'Q' }))).toBe('conflict')
    const named = await identity.setProfile(quality.id, { loginId: 'quality', displayName: '  Asha   Rao ' })
    expect(named).toMatchObject({ loginId: 'quality', displayName: 'Asha Rao' })
    expect(await identity.authenticate(token)).not.toBeNull()
    await identity.setProfile(quality.id, { loginId: 'Asha.Rao', displayName: 'Asha Rao' })
    expect(await identity.authenticate(token)).toBeNull()
    expect(await identity.authenticate(elsewhere.token)).toBeNull()
    expect(await codeOf(identity.login('quality', DEV_PASSWORD))).toBe('unauthenticated')
    expect(await codeOf(identity.login('asha.rao', DEV_PASSWORD))).toBe('ok')
    const renamed = events.events.filter((event) => event.type === 'UserProfileChanged')
    expect(renamed.map((event) => [event.loginId, event.detail])).toEqual([
      ['quality', { from: { loginId: 'quality', displayName: 'quality user' }, to: { loginId: 'quality', displayName: 'Asha Rao' } }],
      ['quality', { from: { loginId: 'quality', displayName: 'Asha Rao' }, to: { loginId: 'asha.rao', displayName: 'Asha Rao' } }],
    ])
    const developer = (await users.findByLoginId('developer'))!
    expect(await codeOf(identity.setProfile(developer.id, { loginId: 'developer', displayName: 'Dev' }))).toBe('forbidden')
    expect(await codeOf(identity.setProfile(developer.id, { loginId: 'developer', displayName: 'Dev' }, {}, { cli: true }))).toBe('ok')
  })

  it('deletes only disabled business accounts, keeps an audit record and frees the login ID', async () => {
    const { identity, users, events, devices, passwordHistory, sessions } = await setup()
    const designer = (await users.findByLoginId('designer'))!
    const developer = (await users.findByLoginId('developer'))!
    await devices.changeAssignments({ add: [{ deviceId: 'device-1', userId: designer.id }], remove: [] }, null, new Date())
    await devices.recordSighting('device-1', designer.id, new Date())
    await identity.resetPassword(designer.id, undefined)
    const actor = { userId: developer.id, deviceId: null } as never
    expect(await codeOf(identity.deleteUser(designer.id, {}, { actor }))).toBe('conflict')
    await identity.setStatus(designer.id, 'disabled')
    // A stale session must also be removed by the repository cascade itself.
    await sessions.create({ id: 'stale', userId: designer.id, createdAt: new Date(), expiresAt: new Date(), lastUsedAt: new Date(), ip: null, userAgent: null, deviceId: null, deviceProvedAt: null, restricted: false })
    expect(await codeOf(identity.deleteUser(developer.id, {}, { actor }))).toBe('forbidden')
    await identity.deleteUser(designer.id, { ip: '10.0.0.9' }, { actor })
    expect(await users.findById(designer.id)).toBeNull()
    expect([...devices.links.values()].some((link) => link.userId === designer.id)).toBe(false)
    expect([...devices.seen.values()].some((sighting) => sighting.userId === designer.id)).toBe(false)
    expect([...sessions.rows.values()].some((session) => session.userId === designer.id)).toBe(false)
    expect(passwordHistory.rows.some((row) => row.userId === designer.id)).toBe(false)
    expect(events.events.find((event) => event.type === 'UserDeleted')).toMatchObject({
      loginId: 'designer', actorId: developer.id, ip: '10.0.0.9', detail: { displayName: 'designer user', roles: ['designer'], email: null },
    })
    expect(events.events.some((event) => event.userId === designer.id)).toBe(false)
    expect(await codeOf(identity.deleteUser(designer.id))).toBe('not_found')
    expect(await codeOf(identity.createUser({ loginId: 'designer', displayName: 'New Designer', roles: ['designer'] }))).toBe('ok')
  })

  it('lets the Developer set a password that need not be changed', async () => {
    const { identity, users, passwordHistory } = await setup()
    const created = await identity.createUser({ loginId: 'ravi', displayName: 'Ravi', roles: ['assembly'], password: 'ravi-start-2026', mustChangePassword: false })
    expect(created.mustChangePassword).toBe(false)
    expect((await identity.login('ravi', 'ravi-start-2026')).auth.restricted).toBe(false)
    const ppc = (await users.findByLoginId('ppc'))!
    const { token } = await identity.login('ppc', DEV_PASSWORD)
    for (let attempt = 0; attempt < 5; attempt++) await identity.login('ppc', 'wrong').catch(() => undefined)
    expect(await codeOf(identity.resetPassword(ppc.id, 'short', {}, {}, false))).toBe('invalid')
    const kept = await identity.resetPassword(ppc.id, 'ppc-fixed-2026', {}, {}, false)
    expect(kept).toMatchObject({ mustChangePassword: false, lockedUntil: null })
    expect(await identity.authenticate(token)).toBeNull()
    expect(await passwordHistory.recent(ppc.id, 3)).toContain(ppc.passwordHash)
    expect((await identity.login('ppc', 'ppc-fixed-2026')).auth.restricted).toBe(false)
  })

  it('permits deleting a disabled Developer only through the CLI and clears actor references', async () => {
    const { identity, users, events, devices } = await setup()
    const developer = (await users.findByLoginId('developer'))!
    const second = await identity.createUser({ loginId: 'dev.second', displayName: 'Second Developer', roles: ['developer'] }, {}, { cli: true })
    await identity.setStatus(second.id, 'disabled', {}, { cli: true })
    await devices.changeAssignments({ add: [{ deviceId: 'device-1', userId: developer.id }], remove: [] }, second.id, new Date())
    await events.record([{ type: 'EmailChanged', userId: developer.id, loginId: 'developer', at: new Date() }], { actorId: second.id })
    expect(await codeOf(identity.deleteUser(second.id))).toBe('forbidden')
    await identity.deleteUser(second.id, {}, { cli: true })
    expect(await users.findById(second.id)).toBeNull()
    expect(events.events.find((event) => event.type === 'UserDeleted')).toMatchObject({ loginId: 'dev.second', detail: { roles: ['developer'] } })
    expect(events.events.some((event) => event.actorId === second.id)).toBe(false)
    expect((await devices.assignments())[0]?.assignedBy).toBeNull()
  })
})
