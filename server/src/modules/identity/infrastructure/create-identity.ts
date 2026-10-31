import { systemClock } from '../../../shared/application/clock.js'
import type { Database } from '../../../shared/infrastructure/db/client.js'
import type { Config } from '../../../config.js'
import type { Mailer } from '../../procurement/application/ports.js'
import { logoImage } from '../../procurement/infrastructure/email-images.js'
import { IdentityService } from '../application/identity-service.js'
import { MailSecurityAlerts } from '../application/security-alerts.js'
import { argon2Hasher } from './argon2-hasher.js'
import {
  DrizzleAuthEventLog, DrizzleDeviceRepository, DrizzlePasswordHistory, DrizzleSessionRepository, DrizzleSettingsRepository, DrizzleUserRepository,
} from './drizzle-repositories.js'

export interface AlertMail { mailer: Mailer; publicUrl: string; redirectTo?: string }

/** Identity service backed by PostgreSQL and argon2. With `alertMail`, security alerts email the active Developers. */
export function createIdentityService(db: Database, identity: Config['identity'], alertMail?: AlertMail) {
  const users = new DrizzleUserRepository(db)
  const alerts = alertMail ? new MailSecurityAlerts({
    mailer: alertMail.mailer, publicUrl: alertMail.publicUrl, redirectTo: alertMail.redirectTo, clock: systemClock,
    recipients: async () => (await users.list()).filter((user) => user.status === 'active' && user.hasRole('developer') && user.email).map((user) => user.email!),
    images: () => [logoImage()],
  }) : undefined
  return new IdentityService({
    users,
    sessions: new DrizzleSessionRepository(db),
    events: new DrizzleAuthEventLog(db),
    devices: new DrizzleDeviceRepository(db),
    settings: new DrizzleSettingsRepository(db),
    passwordHistory: new DrizzlePasswordHistory(db),
    hasher: argon2Hasher,
    clock: systemClock,
    alerts,
    sessionTtlHours: identity.sessionTtlHours,
    defaultPassword: identity.defaultPassword,
  })
}
