import { buildApp } from '../../src/app.js'
import { loadConfig } from '../../src/config.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import type { SecurityAlertSink } from '../../src/modules/identity/application/security-alerts.js'
import type { SecurityAlert } from '../../src/modules/identity/domain/security-alert-email.js'
import type { SecurityMode } from '../../src/modules/identity/domain/security-settings.js'
import {
  MemoryAuthEventLog, MemoryDeviceRepository, MemoryPasswordHistory, MemorySessionRepository, MemorySettingsRepository, MemoryUserRepository, plainTextHasher,
} from '../../src/modules/identity/infrastructure/memory-repositories.js'
import type { MailDeps } from '../../src/modules/procurement/application/send-mail.js'
import type { DriveStore, FileInput, Mailer, OutgoingMail } from '../../src/modules/procurement/application/ports.js'
import type pg from 'pg'
import type { PdfPages } from '../../src/modules/workflow/infrastructure/pdf-pages.js'

export const DEV_PASSWORD = 'denso-dev-2026'
export const APP_ORIGIN = 'http://localhost:5173'

/** A clock tests can move forward. */
export class TestClock {
  constructor(public current = new Date('2026-10-01T09:00:00.000Z')) {}
  now = () => new Date(this.current)
  advanceMinutes(minutes: number) { this.current = new Date(this.current.getTime() + minutes * 60_000) }
}

export class FakeMailer implements Mailer {
  sent: OutgoingMail[] = []
  failFor = new Set<string>()
  async send(mail: OutgoingMail) {
    if (this.failFor.has(mail.to)) throw new Error('Mailbox unavailable')
    this.sent.push(mail)
    return { messageId: `msg-${this.sent.length}` }
  }
}

export class FakeDrive implements DriveStore {
  files: FileInput[] = []
  shares: { fileId: string; email: string }[] = []
  async ensureFile(file: FileInput) {
    if (file.fileId) return { fileId: file.fileId, url: `https://drive.test/${file.fileId}` }
    this.files.push(file)
    return { fileId: `file-${this.files.length}`, url: `https://drive.test/file-${this.files.length}` }
  }
  async shareWith(fileId: string, email: string) {
    this.shares.push({ fileId, email })
    return { invited: email.endsWith('.noaccount') }
  }
}

/** Keeps every alert raised, as the mail sink would before its 15-minute window. */
export class RecordingAlerts implements SecurityAlertSink {
  alerts: SecurityAlert[] = []
  raise(alert: SecurityAlert) { this.alerts.push(alert) }
  async flush() {}
}

export function memoryIdentity(clock = new TestClock(), { mode = 'watch' }: { mode?: SecurityMode } = {}) {
  const sessions = new MemorySessionRepository()
  const events = new MemoryAuthEventLog()
  const devices = new MemoryDeviceRepository()
  const settings = new MemorySettingsRepository()
  settings.value.mode = mode
  const passwordHistory = new MemoryPasswordHistory()
  // What the foreign keys do in Postgres when an account is deleted.
  const users = new MemoryUserRepository(async (userId) => {
    await sessions.deleteForUser(userId)
    devices.deleteForUser(userId)
    passwordHistory.deleteForUser(userId)
    events.clearUserReferences(userId)
  })
  const alerts = new RecordingAlerts()
  let next = 0
  const identity = new IdentityService({
    users, sessions, events, devices, settings, passwordHistory, alerts, clock, hasher: plainTextHasher, sessionTtlHours: 12, defaultPassword: DEV_PASSWORD,
    newId: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  })
  return { identity, users, sessions, events, devices, settings, passwordHistory, alerts, clock }
}

export const SEEDED_ROLES = ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const

/** Seeds one account per role (same as `pnpm db:seed`) into an in-memory identity. */
export async function seedRoles(identity: IdentityService) {
  for (const role of SEEDED_ROLES) await identity.createUser({ loginId: role, displayName: `${role} user`, roles: [role] }, {}, { cli: true })
}

export async function testApp(options: { env?: Record<string, string>; redirectTo?: string; withIdentity?: boolean; pool?: pg.Pool; mail?: MailDeps; purchaseMail?: Omit<MailDeps, 'drive'>; pdfPages?: PdfPages; mode?: SecurityMode } = {}) {
  const config = loadConfig({ DEFAULT_USER_PASSWORD: DEV_PASSWORD, MAIL_REQUIRES_AUTH: 'false', ...options.env }, 'test-root')
  const mailer = new FakeMailer()
  const drive = new FakeDrive()
  const mail: MailDeps = options.mail ?? { mode: 'google', mailer, drive, redirectTo: options.redirectTo }
  const purchaseMail = options.purchaseMail ?? { mode: mail.mode, mailer, redirectTo: options.redirectTo }
  const accounts = options.withIdentity === false ? null : memoryIdentity(undefined, { mode: options.mode })
  if (accounts) await seedRoles(accounts.identity)
  const app = await buildApp({ config, mail, purchaseMail, identity: accounts?.identity ?? null, pool: options.pool, pdfPages: options.pdfPages })
  return { app, mailer, drive, accounts }
}

/** Signs in and returns the session cookie header for later requests. */
export async function signIn(app: Awaited<ReturnType<typeof testApp>>['app'], loginId: string, password = DEV_PASSWORD) {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId, password } })
  const cookie = response.cookies.find((item) => item.name === 'dt_session')
  if (response.statusCode !== 200 || !cookie) throw new Error(`Sign-in as ${loginId} failed: ${response.statusCode} ${response.body}`)
  return { cookie: `dt_session=${cookie.value}`, origin: APP_ORIGIN }
}

/** Encodes a multipart form the way a browser's FormData would. */
export async function multipart(fields: Record<string, string>, files: { field: string; name: string; content: Buffer }[] = []) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  for (const file of files) form.append(file.field, new Blob([new Uint8Array(file.content)]), file.name)
  const encoded = new Response(form)
  return { payload: Buffer.from(await encoded.arrayBuffer()), headers: { 'content-type': encoded.headers.get('content-type')! } }
}
