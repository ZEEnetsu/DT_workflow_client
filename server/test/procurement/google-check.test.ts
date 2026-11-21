import { describe, expect, it } from 'vitest'
import { checkGoogleMail, checkMailAccounts, describeMailCheck, senderLookup, type GoogleProbe } from '../../src/modules/procurement/infrastructure/google-check.js'
import { loadConfig } from '../../src/config.js'
import { GOOGLE_SCOPES } from '../../src/modules/procurement/infrastructure/google.js'
import { FakeDrive, FakeMailer, testApp } from '../support/harness.js'

const google = { clientId: 'id', clientSecret: 'secret', refreshToken: 'token' }
const mail = (extra: object = {}) => ({ mode: 'google' as const, fromName: 'Denso Tech PPC', requiresAuth: true, outboxDir: 'outbox', google, ...extra })
const probe = (overrides: Partial<GoogleProbe> = {}): GoogleProbe => ({
  accessToken: async () => 'access', scopes: async () => [...GOOGLE_SCOPES], account: async () => 'gmdensotech@gmail.com', folderExists: async () => true, ...overrides,
})

describe('Gmail credential check', () => {
  it('passes for a working token and reports the real sending account', async () => {
    const result = await checkGoogleMail(mail({ fromAddress: 'gmdensotech@gmail.com' }), probe())
    expect(result).toEqual({ ok: true, account: 'gmdensotech@gmail.com', problems: [], warnings: [] })
    expect(describeMailCheck(mail(), result)).toContain('Test redirect: off (emails go to each vendor)')
  })

  it('warns when the token belongs to a different account than MAIL_FROM_ADDRESS, and about test mode', async () => {
    const result = await checkGoogleMail(mail({ fromAddress: 'gmdensotech@gmail.com', redirectTo: 'it.densotech@gmail.com' }), probe({ account: async () => 'it.densotech@gmail.com' }))
    expect(result.ok).toBe(true)
    expect(result.warnings.join(' ')).toContain('Gmail sends as it.densotech@gmail.com')
    expect(result.warnings.join(' ')).toContain('Test mode: every email and drawing share goes to it.densotech@gmail.com')
  })

  it('fails for a revoked token, missing permissions or an unusable Drive folder', async () => {
    const revoked = await checkGoogleMail(mail(), probe({ accessToken: async () => { throw new Error('invalid_grant') } }))
    expect(revoked.ok).toBe(false)
    expect(revoked.problems[0]).toContain('pnpm google:auth')
    const scopes = await checkGoogleMail(mail(), probe({ scopes: async () => [GOOGLE_SCOPES[0]] }))
    expect(scopes.problems[0]).toContain('drive.file')
    const folder = await checkGoogleMail(mail({ google: { ...google, folderId: 'hand-made' } }), probe({ folderExists: async () => false }))
    expect(folder.problems[0]).toContain('GOOGLE_DRIVE_FOLDER_ID')
  })

  it('reports nothing delivered outside Google mode', async () => {
    expect((await checkGoogleMail({ ...mail(), mode: 'preview' })).warnings[0]).toContain('nothing is delivered')
  })

  it('caches the sending account for the status endpoint', async () => {
    let calls = 0
    const lookup = senderLookup(google, probe({ account: async () => { calls++; return 'gmdensotech@gmail.com' } }))
    expect(await lookup()).toBe('gmdensotech@gmail.com')
    expect(await lookup()).toBe('gmdensotech@gmail.com')
    expect(calls).toBe(1)
  })

  it('shows the sending account, From address and test redirect in the mail status', async () => {
    const { app } = await testApp({ mail: { mode: 'google', mailer: new FakeMailer(), drive: new FakeDrive(), redirectTo: 'it.densotech@gmail.com', fromAddress: 'gmdensotech@gmail.com', sender: async () => 'gmdensotech@gmail.com' } })
    expect((await app.inject({ method: 'GET', url: '/api/mail/status' })).json()).toMatchObject({ account: 'gmdensotech@gmail.com', fromAddress: 'gmdensotech@gmail.com', redirectTo: 'it.densotech@gmail.com' })
  })
  it('passes only when both tokens identify their configured, distinct accounts', async () => {
    const config = loadConfig({ MAIL_MODE: 'google', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'ppc-token', MAIL_FROM_ADDRESS: 'ppc@example.test', PURCHASE_GOOGLE_REFRESH_TOKEN: 'purchase-token', PURCHASE_MAIL_FROM_ADDRESS: 'purchase@example.test' })
    const ppc = probe({ account: async () => 'ppc@example.test' })
    const purchase = probe({ account: async () => 'purchase@example.test' })
    expect((await checkMailAccounts(config, { ppc, purchase })).ok).toBe(true)
    const duplicate = await checkMailAccounts(config, { ppc, purchase: probe({ account: async () => 'ppc@example.test' }) })
    expect(duplicate.ok).toBe(false)
    expect(duplicate.purchase.problems.join(' ')).toContain('both send as')
    const unknown = await checkMailAccounts(config, { ppc, purchase: probe({ account: async () => undefined }) })
    expect(unknown.ok).toBe(false)
    expect(unknown.purchase.problems.join(' ')).toContain('could not be confirmed')
  })
})
