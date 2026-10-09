import { buildApp } from '../../src/app.js'
import { loadConfig } from '../../src/config.js'
import { IdentityService } from '../../src/modules/identity/application/identity-service.js'
import { MemoryAuthEventLog, MemorySessionRepository, MemoryUserRepository, plainTextHasher } from '../../src/modules/identity/infrastructure/memory-repositories.js'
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

export function memoryIdentity(clock = new TestClock()) {
  const users = new MemoryUserRepository()
  const sessions = new MemorySessionRepository()
  const events = new MemoryAuthEventLog()
  let next = 0
  const identity = new IdentityService({
    users, sessions, events, clock, hasher: plainTextHasher, sessionTtlHours: 12, defaultPassword: DEV_PASSWORD,
    newId: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  })
  return { identity, users, sessions, events, clock }
}

/** Seeds one account per role (same as `pnpm db:seed`) into an in-memory identity. */
export async function seedRoles(identity: IdentityService) {
  const roles = ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
  for (const role of roles) await identity.createUser({ loginId: role, displayName: `${role} user`, roles: [role] })
}

export async function testApp(options: { env?: Record<string, string>; redirectTo?: string; withIdentity?: boolean; pool?: pg.Pool; mail?: MailDeps; pdfPages?: PdfPages } = {}) {
  const config = loadConfig({ DEFAULT_USER_PASSWORD: DEV_PASSWORD, MAIL_REQUIRES_AUTH: 'false', ...options.env }, 'test-root')
  const mailer = new FakeMailer()
  const drive = new FakeDrive()
  const mail: MailDeps = options.mail ?? { mode: 'google', mailer, drive, redirectTo: options.redirectTo }
  const accounts = options.withIdentity === false ? null : memoryIdentity()
  if (accounts) await seedRoles(accounts.identity)
  const app = await buildApp({ config, mail, identity: accounts?.identity ?? null, pool: options.pool, pdfPages: options.pdfPages })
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
