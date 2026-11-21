import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { createMailDeps, createPurchaseMailDeps } from '../../src/modules/procurement/infrastructure/mail-deps.js'
import { sendRfqEmails } from '../../src/modules/procurement/application/send-mail.js'

describe('simulated vendor mail', () => {
  it('keeps PPC and Purchase previews in separate outboxes with separate From identities', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'denso-mail-preview-test-'))
    try {
      const config = loadConfig({ MAIL_MODE: 'preview', MAIL_FROM_ADDRESS: 'ppc@example.test', PURCHASE_MAIL_FROM_ADDRESS: 'purchase@example.test' }, root)
      const ppc = createMailDeps(config.mail, 'http://localhost:4000')
      const purchase = createPurchaseMailDeps(config.purchaseMail)
      const message = { to: 'vendor@example.test', subject: 'Test', html: '<p>Test</p>', text: 'Test' }
      await ppc.mailer.send(message)
      await purchase.mailer.send(message)
      const ppcFile = (await readdir(config.mail.outboxDir)).find((file) => file.endsWith('.eml'))!
      const purchaseFile = (await readdir(config.purchaseMail.outboxDir)).find((file) => file.endsWith('.eml'))!
      expect(await readFile(path.join(config.mail.outboxDir, ppcFile), 'utf8')).toContain('ppc@example.test')
      expect(await readFile(path.join(config.purchaseMail.outboxDir, purchaseFile), 'utf8')).toContain('purchase@example.test')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
  it('uses every dummy vendor address without a redirect or Google adapter', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'denso-simulation-test-'))
    try {
      const config = loadConfig({ APP_ENV: 'demo', MAIL_MODE: 'simulated', MAIL_REDIRECT_TO: 'redirect@example.test', GOOGLE_CLIENT_ID: 'unused', GOOGLE_CLIENT_SECRET: 'unused', GOOGLE_REFRESH_TOKEN: 'unused' }, root)
      const deps = createMailDeps(config.mail, 'http://localhost:4000')
      expect(deps.mode).toBe('simulated'); expect(deps.redirectTo).toBeUndefined(); expect(deps.mailer.constructor.name).toBe('PreviewMailer'); expect(deps.drive.constructor.name).toBe('PreviewDrive')
      const response = await sendRfqEmails(deps, { part: { machineCode: '6100', partNo: '6100-001-001', partName: 'Base plate', assemblyName: 'Base', quantity: 2, material: 'EN8' }, files: { drawing: { name: 'base.pdf' } }, sender: { name: 'PPC', role: 'PPC' }, recipients: [{ vendorCode: 'A', name: 'A', email: 'a@nonexistent.example' }, { vendorCode: 'B', name: 'B', email: 'b@nonexistent.example' }] }, { drawing: Buffer.from('%PDF-1.4') })
      expect(response.results.every((item) => item.ok)).toBe(true)
      expect(response.results.map((item) => item.to)).toEqual(['a@nonexistent.example', 'b@nonexistent.example'])
      expect(response.results[0].messageId).toMatch(/^simulated-/)
      const emails = (await readdir(config.mail.outboxDir)).filter((name) => name.endsWith('.eml'))
      expect(emails).toHaveLength(2)
      expect((await readFile(path.join(config.mail.outboxDir, emails[0]), 'utf8'))).not.toContain('redirect@example.test')
    } finally { await rm(root, { recursive: true, force: true }) }
  })
  it('rejects simulated mode in production', () => { expect(() => loadConfig({ APP_ENV: 'production', MAIL_MODE: 'simulated' })).toThrow('restricted') })
})
