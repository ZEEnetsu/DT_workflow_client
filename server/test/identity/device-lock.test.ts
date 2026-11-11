import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { AuthContext } from '../../src/modules/identity/application/identity-service.js'
import { MailSecurityAlerts } from '../../src/modules/identity/application/security-alerts.js'
import { describeHours, ipAllowed, normalizeAllowedIps, withinHours } from '../../src/modules/identity/domain/account-rules.js'
import { fingerprintDiff, fingerprintHash, withInfoFrom } from '../../src/modules/identity/domain/device.js'
import { normalizeSecuritySettings, passwordProblem, type SecurityMode } from '../../src/modules/identity/domain/security-settings.js'
import { normalizeRequestCode } from '../../src/shared/domain/device-proof.js'
import type { DomainError } from '../../src/shared/domain/errors.js'
import { OFFICE_PC, TestBrowser } from '../support/device.js'
import { DEV_PASSWORD, FakeMailer, memoryIdentity, seedRoles, signIn, TestClock, testApp } from '../support/harness.js'

const codeOf = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: DomainError) => error.code)
const messageOf = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: DomainError) => error.message)
const OFFICE = { ip: '203.0.113.7', userAgent: 'Chrome' }

async function setup(mode: SecurityMode) {
  const accounts = memoryIdentity(new TestClock(), { mode })
  await seedRoles(accounts.identity)
  const user = async (loginId: string) => (await accounts.users.findByLoginId(loginId))!
  const developer = await user('developer')
  const actor: AuthContext = { userId: developer.id, loginId: 'developer', displayName: 'Developer', roles: ['developer'], permissions: [], sessionId: 'panel', deviceId: null }
  /** Request screen, then the Developer approves it for these accounts. */
  const approved = async (browser: TestBrowser, loginIds: string[], name = 'Office PC') => {
    const state = await accounts.identity.devices.request(await browser.proof(accounts.identity, 'request'), { name: 'Front desk' }, OFFICE)
    const device = (await accounts.devices.findByRequestCode(normalizeRequestCode(state.code!)))!
    const accountIds = await Promise.all(loginIds.map(async (loginId) => (await user(loginId)).id))
    await accounts.identity.developer.approve(actor, device.id, { name, accountIds }, OFFICE)
    return device.id
  }
  const setMode = (next: SecurityMode) => {
    accounts.settings.value.mode = next
    accounts.identity.forgetSettings()
  }
  return { ...accounts, user, actor, approved, setMode }
}

describe('device lock rules', () => {
  it('is the same proof file the client signs with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/device-proof.ts')).toBe(read('../../src/shared/domain/device-proof.ts'))
  })

  it('hashes only the locking parts of a fingerprint', () => {
    const docked = { ...OFFICE_PC, screen: '2560x1440', browser: 'Chrome 142' }
    expect(fingerprintHash(docked)).toBe(fingerprintHash(OFFICE_PC))
    expect(fingerprintHash({ ...OFFICE_PC, cores: '16' })).not.toBe(fingerprintHash(OFFICE_PC))
    expect(fingerprintDiff(OFFICE_PC, { ...docked, cores: '16' })).toEqual([
      { key: 'cores', label: 'CPU cores', from: '8', to: '16', locking: true },
      { key: 'screen', label: 'Screen', from: '1920x1080', to: '2560x1440', locking: false },
      { key: 'browser', label: 'Browser', from: 'Chrome 141', to: 'Chrome 142', locking: false },
    ])
    expect(withInfoFrom(OFFICE_PC, { ...docked, cores: '16' })).toEqual({ ...docked, cores: '8' })
  })

  it('matches networks by address or range, including IPv4 seen through IPv6', () => {
    const list = normalizeAllowedIps([' 203.0.113.0/24 ', '2001:db8::/32', '198.51.100.9', '198.51.100.9'])
    expect(list).toEqual(['203.0.113.0/24', '2001:db8::/32', '198.51.100.9'])
    expect([ipAllowed('203.0.113.200', list), ipAllowed('::ffff:203.0.113.4', list), ipAllowed('2001:db8::1', list), ipAllowed('198.51.100.9', list)]).toEqual([true, true, true, true])
    expect([ipAllowed('203.0.114.1', list), ipAllowed(null, list), ipAllowed('10.0.0.1', [])]).toEqual([false, false, true])
    expect(() => normalizeAllowedIps(['office'])).toThrow(/not an IP address/)
    expect(() => normalizeAllowedIps(['10.0.0.0/4'])).toThrow(/range size/)
  })

  it('checks IST hours, with a night window belonging to the day it starts', () => {
    const day = { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '20:00' }
    // 2026-10-01 is a Thursday; 09:00 UTC is 14:30 IST.
    expect(withinHours(day, new Date('2026-10-01T09:00:00Z'))).toBe(true)
    expect(withinHours(day, new Date('2026-10-01T14:30:00Z'))).toBe(false) // 20:00 IST
    expect(withinHours(day, new Date('2026-10-04T09:00:00Z'))).toBe(false) // Sunday
    const night = { days: [5], from: '22:00', to: '06:00' }
    expect(withinHours(night, new Date('2026-10-02T17:00:00Z'))).toBe(true) // Fri 22:30 IST
    expect(withinHours(night, new Date('2026-10-02T23:00:00Z'))).toBe(true) // Sat 04:30 IST
    expect(withinHours(night, new Date('2026-10-03T17:00:00Z'))).toBe(false) // Sat 22:30 IST
    expect(describeHours(day)).toBe('Mon–Sat, 08:00–20:00 IST')
    expect(describeHours({ days: [1, 3, 5, 6, 7], from: '09:00', to: '17:30' })).toBe('Mon, Wed, Fri–Sun, 09:00–17:30 IST')
  })

  it('validates settings and password rules in plain words', () => {
    const base = { mode: 'enforce', password: { minLength: 12, requireLetterAndNumber: true, expiryDays: 90, historyCount: 5 }, lockout: { maxFailedAttempts: 3, windowMinutes: 15, lockMinutes: 30 } }
    expect(normalizeSecuritySettings(base)).toEqual(base)
    expect(() => normalizeSecuritySettings({ ...base, mode: 'strict' })).toThrow(/Mode/)
    expect(() => normalizeSecuritySettings({ ...base, lockout: { ...base.lockout, maxFailedAttempts: 1 } })).toThrow(/from 3 to 20/)
    expect(passwordProblem('short1', base.password)).toBe('Password must be 12–128 characters.')
    expect(passwordProblem('onlyletterslong', base.password)).toBe('Password must contain letters and numbers.')
    expect(passwordProblem('letters-and-1234', base.password)).toBeNull()
  })
})

describe('device proofs', () => {
  it('refuses replayed nonces, borrowed keys, edited fingerprints and expired nonces', async () => {
    const { identity, clock } = await setup('enforce')
    const pc = await TestBrowser.create()
    const other = await TestBrowser.create()
    const proof = await pc.proof(identity, 'hello')
    expect(await identity.devices.hello(proof, OFFICE)).toEqual({ state: 'unknown', mode: 'enforce' })
    expect(await codeOf(identity.devices.hello(proof, OFFICE))).toBe('device_proof_required')
    expect(await codeOf(identity.devices.hello({ ...(await pc.proof(identity, 'hello')), publicKey: other.publicKey }, OFFICE))).toBe('device_proof_required')
    const edited = await pc.proof(identity, 'hello')
    expect(await codeOf(identity.devices.hello({ ...edited, fingerprint: { ...edited.fingerprint, cores: '2' } }, OFFICE))).toBe('device_proof_required')
    // A proof signed for one purpose can't be spent on another.
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'hello')))).toBe('device_proof_required')
    const late = await pc.proof(identity, 'hello')
    clock.advanceMinutes(3)
    expect(await codeOf(identity.devices.hello(late, OFFICE))).toBe('device_proof_required')
  })
})

describe('Enforce mode', () => {
  it('refuses an unapproved device before the password, and alerts the Developers', async () => {
    const { identity, events, alerts } = await setup('enforce')
    const pc = await TestBrowser.create()
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login')))).toBe('device_not_approved')
    expect(await codeOf(identity.login('ppc', 'not-even-the-password', OFFICE))).toBe('device_not_approved')
    expect(events.events.filter((event) => event.type === 'LoginBlocked').map((event) => event.detail?.reason)).toEqual(['unapproved device', 'unapproved device'])
    expect(events.events.some((event) => event.type === 'LoginFailed')).toBe(false)
    expect(alerts.alerts.map((alert) => alert.type)).toEqual(['blocked_sign_in', 'blocked_sign_in'])
  })

  it('signs in only the accounts assigned to an approved device, any role on any device', async () => {
    const { identity, alerts, approved } = await setup('enforce')
    const pc = await TestBrowser.create()
    const state = await identity.devices.request(await pc.proof(identity, 'request'), { name: 'Ravi', note: 'PPC desk 2' }, OFFICE)
    expect(state).toMatchObject({ state: 'pending', mode: 'enforce', code: expect.stringMatching(/^[0-9A-Z]{3}-[0-9A-Z]{3}$/) })
    expect(alerts.alerts[0]).toMatchObject({ type: 'device_request', title: `New device request ${state.code}`, details: expect.arrayContaining(['From: Ravi — PPC desk 2']) })
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)).toMatchObject({ state: 'pending', code: state.code })

    const shared = await TestBrowser.create({ gpuRenderer: 'ANGLE (NVIDIA)' })
    const deviceId = await approved(shared, ['ppc', 'quality'], 'Shop floor PC')
    for (const loginId of ['ppc', 'quality']) {
      const { auth } = await identity.login(loginId, DEV_PASSWORD, OFFICE, await shared.proof(identity, 'login'))
      expect(auth.deviceId).toBe(deviceId)
    }
    expect(await messageOf(identity.login('director', DEV_PASSWORD, OFFICE, await shared.proof(identity, 'login')))).toBe('This account isn\'t allowed on this device. Ask the Developer to assign it.')
    // The pending PC still can't sign anyone in.
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login')))).toBe('device_not_approved')
  })

  it('makes a session prove its device every 20 minutes and ends it when the cookie shows up elsewhere', async () => {
    const { identity, clock, approved } = await setup('enforce')
    const pc = await TestBrowser.create()
    await approved(pc, ['ppc'])
    const { token, auth } = await identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login'))
    clock.advanceMinutes(21)
    expect(await identity.authenticate(token, { request: OFFICE })).toEqual({ proofRequired: true })
    expect(await identity.authenticate(token, { request: OFFICE, allowStaleProof: true })).toMatchObject({ auth: { loginId: 'ppc' } })
    expect(await identity.devices.prove(auth, await pc.proof(identity, 'prove'), OFFICE)).toEqual({ state: 'approved', mode: 'enforce' })
    expect(await identity.authenticate(token, { request: OFFICE })).toMatchObject({ auth: { loginId: 'ppc' } })

    const thief = await TestBrowser.create({ platform: 'Linux' })
    expect(await codeOf(identity.devices.prove(auth, await thief.proof(identity, 'prove'), { ip: '198.51.100.66' }))).toBe('unauthenticated')
    expect(await identity.authenticate(token, { request: OFFICE })).toBeNull()
  })

  it('ends sessions the moment a device is revoked or an account is taken off it', async () => {
    const { identity, actor, user, approved } = await setup('enforce')
    const pc = await TestBrowser.create()
    const deviceId = await approved(pc, ['ppc', 'quality'])
    const ppc = await identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login'))
    const quality = await identity.login('quality', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login'))
    await identity.developer.setDeviceAccounts(actor, deviceId, [(await user('quality')).id], OFFICE)
    expect(await identity.authenticate(ppc.token, { request: OFFICE })).toBeNull()
    expect(await identity.authenticate(quality.token, { request: OFFICE })).not.toBeNull()
    await identity.developer.revoke(actor, deviceId, OFFICE)
    expect(await identity.authenticate(quality.token, { request: OFFICE })).toBeNull()
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)).toEqual({ state: 'revoked', mode: 'enforce' })
    expect(await codeOf(identity.devices.request(await pc.proof(identity, 'request'), { name: 'Again' }, OFFICE))).toBe('device_not_approved')
  })

  it('sends a changed device back for re-approval with a diff, but not for a docked screen', async () => {
    const { identity, actor, alerts, user, approved } = await setup('enforce')
    const pc = await TestBrowser.create()
    const deviceId = await approved(pc, ['ppc'])
    pc.fingerprint.screen = '2560x1440'
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)).toEqual({ state: 'approved', mode: 'enforce' })

    pc.fingerprint.cores = '16'
    const changed = await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)
    expect(changed).toMatchObject({ state: 'changed', code: expect.any(String) })
    expect(alerts.alerts.at(-1)).toMatchObject({ type: 'fingerprint_changed', details: expect.arrayContaining(['CPU cores: 8 → 16']) })
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login')))).toBe('device_not_approved')
    // Back to what was approved: nothing to re-approve.
    pc.fingerprint.cores = '8'
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)).toEqual({ state: 'approved', mode: 'enforce' })

    pc.fingerprint.cores = '16'
    await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)
    const view = (await identity.developer.overview(actor)).devices.find((device) => device.id === deviceId)!
    expect(view).toMatchObject({ status: 'changed', accountIds: [(await user('ppc')).id] })
    expect(view.changes.filter((change) => change.locking)).toEqual([{ key: 'cores', label: 'CPU cores', from: '8', to: '16', locking: true }])
    await identity.developer.approve(actor, deviceId, { name: 'Office PC', accountIds: view.accountIds }, OFFICE)
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login')))).toBe('ok')
  })

  it("keeps a Developer's approval that lands while the browser's own check is running", async () => {
    const { identity, devices, actor, user } = await setup('enforce')
    const pc = await TestBrowser.create()
    const state = await identity.devices.request(await pc.proof(identity, 'request'), { name: 'Ravi' }, OFFICE)
    const device = (await devices.findByRequestCode(normalizeRequestCode(state.code!)))!
    const read = devices.findByThumbprint.bind(devices)
    devices.findByThumbprint = async (thumbprint) => {
      const found = await read(thumbprint)
      // The Developer approves between the browser's read and its write.
      await identity.developer.approve(actor, device.id, { name: 'PPC desk', accountIds: [(await user('ppc')).id] }, OFFICE)
      return found
    }
    expect(await identity.devices.hello(await pc.proof(identity, 'hello'), OFFICE)).toEqual({ state: 'approved', mode: 'enforce' })
    devices.findByThumbprint = read
    expect((await devices.findById(device.id))).toMatchObject({ status: 'approved', name: 'PPC desk', requestCode: null })
  })

  it("won't let the Developer lock themselves out", async () => {
    const { identity, actor, approved, user } = await setup('watch')
    const settings = (await identity.developer.settingsView(actor)).settings
    expect(await messageOf(identity.developer.saveSettings(actor, { ...settings, mode: 'enforce' }, OFFICE))).toMatch(/Approve this device for your own account first/)
    const laptop = await TestBrowser.create()
    const deviceId = await approved(laptop, ['developer'], 'Developer laptop')
    const { auth } = await identity.login('developer', DEV_PASSWORD, OFFICE, await laptop.proof(identity, 'login'))
    const view = await identity.developer.saveSettings(auth, { ...settings, mode: 'enforce' }, OFFICE)
    expect(view.settings.mode).toBe('enforce')
    expect(view.accountsWithoutDevice.map((account) => account.loginId)).toEqual(['assembly', 'designer', 'director', 'electrical', 'mechanist', 'ppc', 'quality'])
    expect(await codeOf(identity.developer.revoke(auth, deviceId, OFFICE))).toBe('conflict')
    expect(await codeOf(identity.developer.setUserDevices(auth, (await user('developer')).id, [], OFFICE))).toBe('conflict')
    expect(await codeOf(identity.developer.setRules(auth, auth.userId, { allowedIps: ['10.0.0.0/8'], allowedHours: null }, OFFICE))).toBe('conflict')
  })
})

describe('Watch mode', () => {
  it('lets everyone in, logs what Enforce would refuse, and approves devices as seen', async () => {
    const { identity, events, actor, user } = await setup('watch')
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, OFFICE))).toBe('ok')
    expect(events.events.filter((event) => event.type === 'WouldBlock').map((event) => event.detail?.reason)).toEqual(['no approved device'])
    const pc = await TestBrowser.create()
    await identity.login('ppc', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login'))
    await identity.login('designer', DEV_PASSWORD, OFFICE, await pc.proof(identity, 'login'))
    const [seen] = (await identity.developer.overview(actor)).devices
    expect(seen).toMatchObject({ status: 'seen', seenAccountIds: [(await user('ppc')).id, (await user('designer')).id], accountIds: [] })
    await identity.developer.approveSeen(actor, [{ deviceId: seen!.id, name: 'Design office', accountIds: seen!.seenAccountIds }], OFFICE)
    expect((await identity.developer.overview(actor)).devices[0]).toMatchObject({ status: 'approved', name: 'Design office', accountIds: seen!.seenAccountIds })
  })
})

describe('account rules', () => {
  it('limits an account to its networks and IST hours in every mode, ending the session when the window closes', async () => {
    const { identity, actor, user, clock, events } = await setup('off')
    const ppc = await user('ppc')
    await identity.developer.setRules(actor, ppc.id, { allowedIps: ['203.0.113.0/24'], allowedHours: { days: [1, 2, 3, 4, 5, 6], from: '08:00', to: '20:00' } }, OFFICE)
    expect(await messageOf(identity.login('ppc', DEV_PASSWORD, { ip: '198.51.100.1' }))).toBe('This account can\'t sign in from this network (IP 198.51.100.1). Ask the Developer.')
    const { token } = await identity.login('ppc', DEV_PASSWORD, OFFICE)
    expect(await identity.authenticate(token, { request: OFFICE })).not.toBeNull()
    clock.advanceMinutes(5 * 60 + 35) // 20:05 IST
    expect(await identity.authenticate(token, { request: OFFICE })).toBeNull()
    expect(events.events.filter((event) => event.type === 'SessionEnded').map((event) => event.detail?.reason)).toEqual(['outside allowed hours'])
    expect(await messageOf(identity.login('ppc', DEV_PASSWORD, OFFICE))).toBe('This account can sign in only Mon–Sat, 08:00–20:00 IST.')
    // Recovery on the server: the rules are gone and the change is audited.
    await identity.developer.clearRulesFromServer('ppc')
    expect(await codeOf(identity.login('ppc', DEV_PASSWORD, { ip: '198.51.100.1' }))).toBe('ok')
    expect(events.events.filter((event) => event.type === 'AccountRulesChanged').at(-1)).toMatchObject({ ip: 'cli', detail: { to: { allowedIps: [], allowedHours: null } } })
  })
})

describe('password and lockout settings', () => {
  it('makes a password that no longer meets the rules, or has expired, change at sign-in', async () => {
    const { identity, actor, clock } = await setup('off')
    const settings = (await identity.developer.settingsView(actor)).settings
    await identity.developer.saveSettings(actor, { ...settings, password: { minLength: 16, requireLetterAndNumber: true, expiryDays: 30, historyCount: 3 } }, OFFICE)
    const first = await identity.login('ppc', DEV_PASSWORD, OFFICE)
    expect(identity.profile(first.auth)).toMatchObject({ mustChangePassword: true, workspaces: [] })
    expect(await messageOf(identity.changePassword(first.auth, DEV_PASSWORD, 'too-short-1'))).toBe('Password must be 16–128 characters.')
    await identity.changePassword(first.auth, DEV_PASSWORD, 'planning-office-0001')
    const second = await identity.login('ppc', 'planning-office-0001', OFFICE)
    expect(second.auth.restricted).toBe(false)
    await identity.changePassword(second.auth, 'planning-office-0001', 'planning-office-0002')
    const third = await identity.login('ppc', 'planning-office-0002', OFFICE)
    expect(await messageOf(identity.changePassword(third.auth, 'planning-office-0002', 'planning-office-0001'))).toBe('Choose a password you haven\'t used in your last 3.')
    clock.advanceMinutes(31 * 24 * 60)
    expect((await identity.login('ppc', 'planning-office-0002', OFFICE)).auth.restricted).toBe(true)
  })

  it('locks after the Developer\'s number of wrong passwords and alerts', async () => {
    const { identity, actor, alerts } = await setup('off')
    const settings = (await identity.developer.settingsView(actor)).settings
    await identity.developer.saveSettings(actor, { ...settings, lockout: { maxFailedAttempts: 3, windowMinutes: 10, lockMinutes: 60 } }, OFFICE)
    expect([await codeOf(identity.login('ppc', 'wrong', OFFICE)), await codeOf(identity.login('ppc', 'wrong', OFFICE)), await codeOf(identity.login('ppc', 'wrong', OFFICE))]).toEqual(['unauthenticated', 'unauthenticated', 'locked'])
    expect(await messageOf(identity.login('ppc', DEV_PASSWORD, OFFICE))).toBe('Too many failed sign-ins. Try again in 60 minutes.')
    expect(alerts.alerts.map((alert) => alert.title)).toEqual(['Account locked: ppc'])
  })
})

describe('device requests', () => {
  it('limits open requests per network and drops unclaimed ones after 24 hours', async () => {
    const { identity, devices, clock } = await setup('enforce')
    for (let index = 0; index < 5; index++) await identity.devices.request(await (await TestBrowser.create()).proof(identity, 'request'), { name: `PC ${index}` }, OFFICE)
    expect(await messageOf(identity.devices.request(await (await TestBrowser.create()).proof(identity, 'request'), { name: 'PC 6' }, OFFICE))).toMatch(/Too many devices are waiting/)
    expect(await codeOf(identity.devices.request(await (await TestBrowser.create()).proof(identity, 'request'), { name: 'Other site' }, { ip: '198.51.100.1' }))).toBe('ok')
    expect(await codeOf(identity.devices.request(await (await TestBrowser.create()).proof(identity, 'request'), { name: ' ' }, { ip: '198.51.100.2' }))).toBe('invalid')
    clock.advanceMinutes(24 * 60 + 1)
    await identity.purgeExpiredSessions()
    expect(devices.rows.size).toBe(0)
  })
})

describe('security alert emails', () => {
  it('sends the first alert at once and groups the rest of the window into one email', async () => {
    const clock = new TestClock()
    const mailer = new FakeMailer()
    const sink = new MailSecurityAlerts({ mailer, clock, publicUrl: 'https://workflow.test', recipients: async () => ['dev@denso.test'] })
    const alert = (n: number) => ({ type: 'blocked_sign_in' as const, at: clock.now(), title: `Blocked sign-in: user${n}`, details: ['IP 198.51.100.1'], link: '/developer/log' })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    sink.raise(alert(1))
    await settle()
    sink.raise(alert(2))
    sink.raise(alert(3))
    await settle()
    expect(mailer.sent.map((mail) => mail.subject)).toEqual(['Security alert · Blocked sign-in: user1'])
    await sink.flush()
    expect(mailer.sent).toHaveLength(1)
    clock.advanceMinutes(15)
    await sink.flush()
    expect(mailer.sent.map((mail) => [mail.to, mail.subject])).toEqual([['dev@denso.test', 'Security alert · Blocked sign-in: user1'], ['dev@denso.test', 'Security alert · 2 blocked sign-ins']])
    expect(mailer.sent[1]!.text).toContain('https://workflow.test/developer/log')
  })
})

describe('device lock over HTTP', () => {
  it('runs request → server approval → sign-in → re-proof, with the request screen\'s endpoints', async () => {
    const { app, accounts } = await testApp({ mode: 'enforce' })
    const pc = await TestBrowser.create()
    const proof = async (purpose: 'hello' | 'request' | 'login' | 'prove') => pc.sign(purpose, (await app.inject({ url: '/api/device/challenge' })).json().nonce)
    const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'developer', password: DEV_PASSWORD } })
    expect([blocked.statusCode, blocked.json().code]).toEqual([403, 'device_not_approved'])
    expect((await app.inject({ method: 'POST', url: '/api/device/hello', payload: await proof('hello') })).json()).toEqual({ state: 'unknown', mode: 'enforce' })
    const requested = await app.inject({ method: 'POST', url: '/api/device/request', payload: { device: await proof('request'), name: 'Zee', note: 'Developer laptop' } })
    expect(requested.json()).toMatchObject({ state: 'pending' })
    // The first Developer device is approved on the server (pnpm security device:approve).
    await accounts!.identity.developer.approveFromServer(normalizeRequestCode(requested.json().code), ['developer'], 'Zee laptop')
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'developer', password: DEV_PASSWORD, device: await proof('login') } })
    expect(login.statusCode).toBe(200)
    const headers = { cookie: `dt_session=${login.cookies.find((cookie) => cookie.name === 'dt_session')!.value}`, origin: 'http://localhost:5173' }
    const overview = (await app.inject({ url: '/api/developer/devices', headers })).json()
    expect(overview).toMatchObject({ mode: 'enforce', devices: [{ name: 'Zee laptop', status: 'approved' }] })
    expect(overview.currentDeviceId).toBe(overview.devices[0].id)

    accounts!.clock.advanceMinutes(21)
    const stale = await app.inject({ url: '/api/auth/me', headers })
    expect([stale.statusCode, stale.json().code]).toEqual([401, 'device_proof_required'])
    expect((await app.inject({ method: 'POST', url: '/api/device/prove', headers, payload: await proof('prove') })).json()).toEqual({ state: 'approved', mode: 'enforce' })
    expect((await app.inject({ url: '/api/auth/me', headers })).statusCode).toBe(200)
    const log = (await app.inject({ url: '/api/developer/log?type=DeviceApproved&type=LoginBlocked', headers })).json()
    expect(log.rows.map((row: { type: string }) => row.type)).toEqual(['DeviceApproved', 'LoginBlocked'])
  })

  it('saves account × device ticks from the matrix together', async () => {
    const { app, accounts } = await testApp()
    const developer = await signIn(app, 'developer')
    const pc = await TestBrowser.create()
    const proof = async (purpose: 'request') => pc.sign(purpose, (await app.inject({ url: '/api/device/challenge' })).json().nonce)
    const { code } = (await app.inject({ method: 'POST', url: '/api/device/request', payload: { device: await proof('request'), name: 'Ravi' } })).json()
    const device = (await accounts!.devices.findByRequestCode(normalizeRequestCode(code)))!
    const ppc = (await accounts!.users.findByLoginId('ppc'))!
    const quality = (await accounts!.users.findByLoginId('quality'))!
    const approved = await app.inject({ method: 'POST', url: `/api/developer/devices/${device.id}/approve`, headers: developer, payload: { name: 'PPC desk', accountIds: [ppc.id] } })
    expect(approved.json()).toMatchObject({ status: 'approved', accountIds: [ppc.id] })
    const saved = await app.inject({ method: 'PUT', url: '/api/developer/matrix', headers: developer, payload: { changes: [{ deviceId: device.id, userId: ppc.id, assigned: false }, { deviceId: device.id, userId: quality.id, assigned: true }] } })
    expect(saved.json().devices[0].accountIds).toEqual([quality.id])
    const users = (await app.inject({ url: '/api/developer/users', headers: developer })).json()
    expect(users.find((user: { loginId: string }) => user.loginId === 'quality').deviceIds).toEqual([device.id])
    expect((await app.inject({ url: '/api/developer/devices', headers: await signIn(app, 'director') })).statusCode).toBe(403)
  })
})
