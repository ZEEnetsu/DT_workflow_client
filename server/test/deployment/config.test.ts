import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'

const production = {
  APP_ENV: 'production', DATABASE_URL: 'postgresql://app:example@localhost/workflow',
  STORAGE_PROVIDER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'private-workflow', CLOUDINARY_API_KEY: 'test-key', CLOUDINARY_API_SECRET: 'test-secret',
  COOKIE_SECURE: 'true', PUBLIC_URL: 'https://workflow.densotech.in',
  ALLOWED_ORIGINS: 'https://workflow.densotech.in', MAIL_MODE: 'preview', TRUST_PROXY: '127.0.0.1,::1',
}
describe('deployment configuration', () => {
  it('accepts private storage with HTTPS and explicit proxy addresses', () => {
    expect(loadConfig(production)).toMatchObject({ host: '127.0.0.1', apiDocsEnabled: false, trustProxy: ['127.0.0.1', '::1'] })
  })
  it.each(['true', '*', '0.0.0.0/0', '::/0', '127.0.0.1/33', 'proxy.example.test'])('rejects unsafe/invalid proxy trust %s', (TRUST_PROXY) => {
    expect(() => loadConfig({ ...production, TRUST_PROXY })).toThrow('TRUST_PROXY')
  })
  it('allows any localhost port only for local development', () => {
    expect(loadConfig({}).identity).toMatchObject({ allowedOrigins: ['http://localhost:5173'], allowLoopbackOrigins: true })
    expect(loadConfig({ ALLOWED_ORIGINS: 'https://staging.example.test' }).identity.allowLoopbackOrigins).toBe(false)
    expect(loadConfig(production).identity.allowLoopbackOrigins).toBe(false)
  })
  it('rejects an origin mismatch and insecure public URLs', () => {
    expect(() => loadConfig({ ...production, PUBLIC_URL: 'https://other.example.test' })).toThrow('PUBLIC_URL')
    expect(() => loadConfig({ ...production, PUBLIC_URL: 'http://workflow.densotech.in' })).toThrow('PUBLIC_URL')
    expect(() => loadConfig({ ...production, ALLOWED_ORIGINS: 'https://workflow.densotech.in/path' })).toThrow('origins')
  })
  it('rejects missing Cloudinary credentials, local production storage, and shared production passwords', () => {
    expect(() => loadConfig({ ...production, CLOUDINARY_API_SECRET: '' })).toThrow('CLOUDINARY_API_SECRET')
    expect(() => loadConfig({ ...production, STORAGE_PROVIDER: 'local' })).toThrow('STORAGE_PROVIDER')
    expect(() => loadConfig({ ...production, DEFAULT_USER_PASSWORD: 'demo-password' })).toThrow('individual')
    expect(() => loadConfig({ ...production, MAIL_REQUIRES_AUTH: 'false' })).toThrow('MAIL_REQUIRES_AUTH')
  })
  it('allows local testing and rejects unsupported providers or unsafe Cloudinary names', () => {
    expect(loadConfig({}).storage.provider).toBe('local')
    expect(() => loadConfig({ STORAGE_PROVIDER: 'unknown' })).toThrow('STORAGE_PROVIDER')
    expect(() => loadConfig({ ...production, CLOUDINARY_PREFIX: '../outside' })).toThrow('CLOUDINARY_PREFIX')
    expect(() => loadConfig({ ...production, CLOUDINARY_CLOUD_NAME: 'cloud/elsewhere' })).toThrow('CLOUDINARY_CLOUD_NAME')
  })
  it('rejects malformed public URLs rather than creating invalid attachment links', () => {
    expect(() => loadConfig({ PUBLIC_URL: 'https://user:password@example.test/api' })).toThrow('PUBLIC_URL')
  })
  it('requires a distinct Purchase address and token in Google mode', () => {
    const google = { ...production, MAIL_MODE: 'google', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'ppc-token', MAIL_FROM_ADDRESS: 'ppc@example.test' }
    expect(() => loadConfig(google)).toThrow('PURCHASE_MAIL_FROM_ADDRESS')
    expect(() => loadConfig({ ...google, PURCHASE_MAIL_FROM_ADDRESS: 'purchase@example.test' })).toThrow('PURCHASE_GOOGLE_REFRESH_TOKEN')
    expect(() => loadConfig({ ...google, PURCHASE_MAIL_FROM_ADDRESS: 'PPC@example.test', PURCHASE_GOOGLE_REFRESH_TOKEN: 'purchase-token' })).toThrow('different accounts')
    expect(loadConfig({ ...google, PURCHASE_MAIL_FROM_ADDRESS: 'purchase@example.test', PURCHASE_GOOGLE_REFRESH_TOKEN: 'purchase-token' })).toMatchObject({
      mail: { google: { refreshToken: 'ppc-token' } }, purchaseMail: { fromAddress: 'purchase@example.test', google: { refreshToken: 'purchase-token' } },
    })
  })
})
