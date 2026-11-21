/**
 * Runs against a real PostgreSQL server when TEST_DATABASE_URL is set; it uses its own database
 * (the test database name with `_notify` inserted before `_test`) and recreates its schema.
 */
import { existsSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import { loadConfig } from '../../src/config.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import {
  DrizzleAuthEventLog, DrizzleDeviceRepository, DrizzlePasswordHistory, DrizzleSessionRepository, DrizzleSettingsRepository, DrizzleUserRepository,
} from '../../src/modules/identity/infrastructure/drizzle-repositories.js'
import { plainTextHasher } from '../../src/modules/identity/infrastructure/memory-repositories.js'
import { runNotificationJobs } from '../../src/modules/notifications/application/jobs.js'
import { notify } from '../../src/modules/notifications/application/notify.js'
import { handoffs } from '../../src/modules/notifications/domain/handoffs.js'
import { systemClock } from '../../src/shared/application/clock.js'
import { createDatabase } from '../../src/shared/infrastructure/db/client.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { APP_ORIGIN, DEV_PASSWORD, FakeDrive, FakeMailer } from '../support/harness.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const base = process.env.TEST_DATABASE_URL
const safe = !!base && new URL(base).pathname.replace(/^\//, '').endsWith('_test')
const url = (() => {
  if (!safe) return 'postgres://unused/unused_test'
  const parsed = new URL(base!)
  parsed.pathname = parsed.pathname.replace(/_test$/, '_notify_test')
  return parsed.toString()
})()

// 12 Oct 2026, 10:00 in India: after the 09:00 digest hour.
const NOW = new Date('2026-10-12T04:30:00Z')
const part: PartRecord = {
  id: 'p1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 1, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf', name: 'a.pdf', type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' },
  ppc: { route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], rfqSubject: '', rfqBody: '', rfqSentTo: { 'VEN-001': '2026-10-05T05:00:00Z' }, quotes: [], orderDate: '', deliveryStatus: 'Not ordered' } },
}
const state: WorkflowState = {
  ...emptyState(), vendors: [{ code: 'VEN-001', name: 'Apex Precision' }], parts: [part], importedFiles: { '5069': { MFG: 'mfg.xlsx' } },
  machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active', publishedAt: '2026-10-01T05:00:00Z', expectedDeliveryDate: '2026-10-10' },
    { code: '5070', name: 'Rotary Station', status: 'Active', publishedAt: '2026-10-01T05:00:00Z' },
  ],
}

describe.skipIf(!safe)('notifications on PostgreSQL', () => {
  let database: ReturnType<typeof createDatabase>
  let identity: IdentityService
  let app: Awaited<ReturnType<typeof buildApp>>
  const mailer = new FakeMailer()
  const config = { digestHour: 9, publicUrl: 'https://workflow.test' }

  beforeAll(async () => {
    const maintenance = new URL(url)
    maintenance.pathname = '/postgres'
    const admin = new pg.Client({ connectionString: maintenance.toString() })
    await admin.connect()
    const name = new URL(url).pathname.slice(1)
    if (!(await admin.query('select 1 from pg_database where datname=$1', [name])).rowCount) await admin.query(`create database "${name}"`)
    await admin.end()
    database = createDatabase(url)
    await database.db.execute(sql`drop schema if exists public cascade`)
    await database.db.execute(sql`drop schema if exists drizzle cascade`)
    await database.db.execute(sql`create schema public`)
    await migrate(database.db, { migrationsFolder: 'drizzle' })
    identity = new IdentityService({
      users: new DrizzleUserRepository(database.db), sessions: new DrizzleSessionRepository(database.db), events: new DrizzleAuthEventLog(database.db),
      devices: new DrizzleDeviceRepository(database.db), settings: new DrizzleSettingsRepository(database.db), passwordHistory: new DrizzlePasswordHistory(database.db),
      hasher: plainTextHasher, clock: systemClock, sessionTtlHours: 12, defaultPassword: DEV_PASSWORD,
    })
    for (const [loginId, roles, email] of [['developer', ['developer'], 'developer@denso.test'], ['director', ['director'], 'Director@Denso.test'], ['designer', ['designer'], 'designer@denso.test'], ['ppc', ['ppc'], 'ppc@denso.test'], ['ppc2', ['ppc'], undefined]] as const) {
      await identity.createUser({ loginId, displayName: `${loginId} user`, roles: [...roles], email }, {}, { cli: true })
    }
    await database.pool.query('insert into workflow_state(id, data, version, updated_at) values(1, $1, 1, now())', [state])
    await database.pool.query(`insert into workflow_mail_dispatches(id, machine_code, kind, vendor_code, status, po_number, data) values('00000000-0000-4000-8000-0000000000d1', '5069', 'ORDER', 'VEN-001', 'failed', 'PO-26-00001', $1)`, [JSON.stringify({ recipient: { name: 'Apex Precision' }, lines: [{}, {}] })])
    app = await buildApp({ config: loadConfig({ DEFAULT_USER_PASSWORD: DEV_PASSWORD }, 'test-root'), mail: { mode: 'google', mailer, drive: new FakeDrive() }, purchaseMail: { mode: 'google', mailer }, identity, pool: database.pool })
  })
  afterAll(async () => { await app?.close(); await database?.pool.end() })

  const signIn = async (loginId: string) => {
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId, password: DEV_PASSWORD } })
    return { cookie: `dt_session=${response.cookies.find((item) => item.name === 'dt_session')!.value}`, origin: APP_ORIGIN }
  }
  const bell = async (headers: Record<string, string>) => (await app.inject({ url: '/api/notifications', headers })).json()

  it('opens each reminder once, sends one digest per person per day, and resolves what was cleared', async () => {
    await notify(database.pool, handoffs.projectPublished({ code: '5070', name: 'Rotary Station' }, 'director user'))
    const first = await runNotificationJobs(database.pool, mailer, config, NOW)
    expect(first).toMatchObject({ skipped: false, opened: 4, resolved: 0, digests: { sent: 3, failed: 0 } })
    const open = (await database.pool.query("select role, dedupe_key from notifications where kind='reminder' and resolved_at is null order by dedupe_key")).rows
    expect(open).toEqual([
      { role: 'designer', dedupe_key: 'import-pending:5070' },
      { role: 'ppc', dedupe_key: 'mail:00000000-0000-4000-8000-0000000000d1' },
      { role: 'director', dedupe_key: 'project-overdue:5069' },
      { role: 'ppc', dedupe_key: 'rfq-no-quote:5069:VEN-001' },
    ])
    // The Developer and the PPC account without an email get nothing; addresses are stored lower-case.
    expect(mailer.sent.map((mail) => mail.to).sort()).toEqual(['designer@denso.test', 'director@denso.test', 'ppc@denso.test'])
    const designerMail = mailer.sent.find((mail) => mail.to === 'designer@denso.test')!
    expect(designerMail.subject).toBe('Workflow summary · 12 Oct: 1 needs attention, 1 update')
    expect(designerMail.html).toContain('https://workflow.test/designer')
    expect(designerMail.images?.map((image) => image.cid)).toEqual(['logo@densotech'])

    // Same day again: nothing new opens and nobody gets a second email.
    expect(await runNotificationJobs(database.pool, mailer, config, new Date(NOW.getTime() + 15 * 60_000))).toMatchObject({ opened: 0, resolved: 0, digests: { sent: 0 } })
    expect(mailer.sent).toHaveLength(3)

    // A quote arrives and the order goes out: both reminders close; the next day's digest omits them.
    const quoted = { ...state, parts: [{ ...part, ppc: { ...part.ppc, vendor: { ...(part.ppc.vendor as object), quotes: [{ vendorCode: 'VEN-001', price: '120', expectedDate: '2026-10-30' }] } } }] }
    await database.pool.query('update workflow_state set data=$1 where id=1', [quoted])
    await database.pool.query("update workflow_mail_dispatches set status='sent'")
    expect(await runNotificationJobs(database.pool, mailer, config, new Date(NOW.getTime() + 30 * 60_000))).toMatchObject({ opened: 0, resolved: 2 })
    expect(await runNotificationJobs(database.pool, mailer, config, new Date(NOW.getTime() + 86_400_000))).toMatchObject({ digests: { sent: 2 } })
    expect(mailer.sent.slice(3).map((mail) => mail.to).sort()).toEqual(['designer@denso.test', 'director@denso.test'])
  })

  it('shows each person their roles\' notices with their own read state', async () => {
    const ppc = await signIn('ppc'), ppc2 = await signIn('ppc2'), designer = await signIn('designer'), admin = await signIn('developer')
    await notify(database.pool, handoffs.drawingsReady({ code: '5069', name: 'Bolt Press' }, 2, '2026-10-12'), { refresh: true })
    const list = await bell(ppc)
    expect(list.items.map((item: { type: string }) => item.type)).toEqual(['drawings-ready'])
    expect(list.unread).toBe(1)
    expect((await bell(designer)).items.map((item: { type: string }) => item.type).sort()).toEqual(['import-pending', 'project-published'])
    expect(await bell(admin)).toEqual({ unread: 0, items: [] })

    // Reading a designer notice by ID as PPC has no effect; PPC's own read leaves the other PPC account unread.
    const designerItem = (await bell(designer)).items[0].id
    expect((await app.inject({ method: 'POST', url: '/api/notifications/read', headers: ppc, payload: { ids: [designerItem, list.items[0].id] } })).statusCode).toBe(200)
    expect((await bell(ppc)).unread).toBe(0)
    expect((await bell(ppc2)).unread).toBe(1)
    expect((await bell(designer)).unread).toBe(2)

    // A later upload the same day refreshes the same notice and makes it unread again.
    await notify(database.pool, handoffs.drawingsReady({ code: '5069', name: 'Bolt Press' }, 3, '2026-10-12'), { refresh: true })
    const refreshed = await bell(ppc)
    expect(refreshed.items).toHaveLength(1)
    expect(refreshed.items[0]).toMatchObject({ read: false, body: '3 parts received a PDF drawing today and can be planned.' })

    await app.inject({ method: 'POST', url: '/api/notifications/read-all', headers: designer })
    expect((await bell(designer)).unread).toBe(0)
  })

  it('answers 304 while a person\'s list is unchanged and never lets it be cached', async () => {
    const ppc = await signIn('ppc'), ppc2 = await signIn('ppc2'), admin = await signIn('developer')
    const first = await app.inject({ url: '/api/notifications', headers: ppc })
    expect(first.statusCode).toBe(200)
    expect(first.headers['cache-control']).toBe('private, no-store')
    expect(first.headers.vary).toBe('Cookie')
    const etag = String(first.headers.etag)
    expect(etag).toMatch(/^W\/"[\w-]{27}"$/)

    const again = await app.inject({ url: '/api/notifications', headers: { ...ppc, 'if-none-match': etag } })
    expect(again.statusCode).toBe(304)
    expect(again.body).toBe('')
    expect(again.headers['cache-control']).toBe('private, no-store')
    // A strong or listed form of the same tag matches too; a stale tag gets the full list.
    expect((await app.inject({ url: '/api/notifications', headers: { ...ppc, 'if-none-match': `"stale", ${etag.slice(2)}` } })).statusCode).toBe(304)
    expect((await app.inject({ url: '/api/notifications', headers: { ...ppc, 'if-none-match': 'W/"stale"' } })).statusCode).toBe(200)

    // Reading a notice changes this person's list (and tag), but not the other PPC account's.
    const other = String((await app.inject({ url: '/api/notifications', headers: ppc2 })).headers.etag)
    const notice = first.json().items[0]
    await notify(database.pool, handoffs.drawingsReady({ code: '5069', name: 'Bolt Press' }, 4, '2026-10-12'), { refresh: true })
    const raised = await app.inject({ url: '/api/notifications', headers: { ...ppc, 'if-none-match': etag } })
    expect(raised.statusCode).toBe(200)
    await app.inject({ method: 'POST', url: '/api/notifications/read', headers: ppc, payload: { ids: [notice.id] } })
    const read = await app.inject({ url: '/api/notifications', headers: { ...ppc, 'if-none-match': String(raised.headers.etag) } })
    expect(read.statusCode).toBe(200)
    expect(read.headers.etag).not.toBe(raised.headers.etag)
    expect((await app.inject({ url: '/api/notifications', headers: { ...ppc2, 'if-none-match': String(read.headers.etag) } })).statusCode).toBe(200)
    expect(other).not.toBe(read.headers.etag)

    // Roles without a bell get the same empty list and the same caching rules.
    const empty = await app.inject({ url: '/api/notifications', headers: admin })
    expect(empty.json()).toEqual({ unread: 0, items: [] })
    expect(empty.headers['cache-control']).toBe('private, no-store')
  })

  it('lets a person set and clear their own reminder email', async () => {
    const ppc2 = await signIn('ppc2')
    expect((await app.inject({ method: 'PUT', url: '/api/auth/me/email', headers: ppc2, payload: { email: 'not-an-email' } })).statusCode).toBe(400)
    const trimmed = await app.inject({ method: 'PUT', url: '/api/auth/me/email', headers: ppc2, payload: { email: 'Meena@Denso.test' } })
    expect(trimmed.json().user.email).toBe('meena@denso.test')
    expect((await app.inject({ url: '/api/auth/me', headers: ppc2 })).json().user.email).toBe('meena@denso.test')
    expect((await app.inject({ method: 'PUT', url: '/api/auth/me/email', headers: ppc2, payload: { email: '' } })).json().user.email).toBeNull()
  })
})
