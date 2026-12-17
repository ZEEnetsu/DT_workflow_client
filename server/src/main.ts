import { existsSync } from 'node:fs'
import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createDatabase } from './shared/infrastructure/db/client.js'
import { createIdentityService } from './modules/identity/infrastructure/create-identity.js'
import { createMailDeps, createPurchaseMailDeps } from './modules/procurement/infrastructure/mail-deps.js'
import { runNotificationJobs } from './modules/notifications/application/jobs.js'
import { runShiftEndHold } from './modules/workflow/application/shop-floor.js'
import { runAutoMachineWork } from './modules/workflow/application/auto-machine-work-runner.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
const mail = createMailDeps(config.mail, config.publicUrl)
const purchaseMail = createPurchaseMailDeps(config.purchaseMail)

// Demo mode may expose the API while local PostgreSQL is being configured.
const database = config.identity.databaseUrl ? createDatabase(config.identity.databaseUrl) : null
// Security alerts go to the active Developers through the same mailer as the digests.
const identity = database ? createIdentityService(database.db, config.identity, { mailer: purchaseMail.mailer, publicUrl: config.publicUrl, redirectTo: config.purchaseMail.redirectTo }) : null
let accounts = 'off (set DATABASE_URL in server/.env)'
if (database) {
  try {
    const { rows } = await database.pool.query<{ ready: string | null }>(`select to_regclass('public.users') as ready`)
    accounts = rows[0]?.ready ? 'on' : 'database reachable but not migrated: run pnpm db:migrate and pnpm db:seed'
  } catch (error) {
    accounts = `database unreachable (${error instanceof Error ? error.message : error}): check DATABASE_URL, or run pnpm db:create`
  }
}
if (config.appEnv === 'production' && accounts !== 'on') {
  await database?.pool.end()
  throw new Error(`Production startup stopped: ${accounts}`)
}

const app = await buildApp({ config, mail, purchaseMail, identity, pool: database?.pool, logger: { level: 'warn' } })
await app.listen({ port: config.port, host: config.host })
console.log(`API on http://${config.host}:${config.port}${config.apiDocsEnabled ? ' · docs at /api/docs' : ''}`)
console.log(`Accounts: ${accounts}`)
console.log(`Private file storage: ${config.storage.provider}`)
console.log(`Mail: ${config.mail.mode}${config.mail.redirectTo ? ` · test redirect to ${config.mail.redirectTo}` : ''} · sign-in required`)
if (config.mail.mode === 'simulated') console.log('Simulated vendor messages are saved locally; no external emails are sent.');
if (config.mail.mode === 'preview') console.log(`Preview emails are written to ${config.mail.outboxDir}; nothing is delivered.`)

// Expired sessions, device requests and nonces are already refused; this just keeps the tables small.
const sweep = identity ? setInterval(() => identity.purgeExpiredSessions().catch(() => undefined), 60 * 60_000) : undefined
sweep?.unref()
// Alerts held back by the 15-minute window go out once it passes.
const alertFlush = identity ? setInterval(() => identity.flushAlerts().catch(() => undefined), 60_000) : undefined
alertFlush?.unref()

// Reminders open and resolve every 15 minutes; the same run sends each day's digests from the configured hour.
const notifyJobs = () => runNotificationJobs(database!.pool, purchaseMail.mailer, { digestHour: config.notifications.digestHour, publicUrl: config.publicUrl, redirectTo: config.purchaseMail.redirectTo, vendorMail: mail })
  .catch((error) => console.error(`Notification job failed: ${error instanceof Error ? error.message : error}`))
const reminders = database && accounts === 'on' && config.notifications.enabled ? setInterval(notifyJobs, 15 * 60_000) : undefined
reminders?.unref()
if (reminders) void notifyJobs()
console.log(`Notifications: ${reminders ? `on · digest from ${String(config.notifications.digestHour).padStart(2, '0')}:00 IST` : 'off'}`)

// Work still running when the shift ends goes on hold, its time counted up to the end of the shift.
const shiftEnd = database && accounts === 'on' ? setInterval(() => void runShiftEndHold(database.pool).catch((error) => console.error(`Shift-end hold failed: ${error instanceof Error ? error.message : error}`)), 60_000) : undefined
shiftEnd?.unref()
const autoWork = database && accounts === 'on' ? setInterval(() => void runAutoMachineWork(database.pool).catch((error) => console.error(`Automatic machine start failed: ${error instanceof Error ? error.message : error}`)), 60_000) : undefined
autoWork?.unref()

const shutdown = async () => {
  clearInterval(sweep)
  clearInterval(alertFlush)
  clearInterval(reminders)
  clearInterval(shiftEnd)
  clearInterval(autoWork)
  await app.close()
  await database?.pool.end()
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
