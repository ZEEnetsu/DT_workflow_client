import { systemClock } from '../../../shared/application/clock.js'
import type { Database } from '../../../shared/infrastructure/db/client.js'
import type { Config } from '../../../config.js'
import { IdentityService } from '../application/identity-service.js'
import { argon2Hasher } from './argon2-hasher.js'
import { DrizzleAuthEventLog, DrizzleSessionRepository, DrizzleUserRepository } from './drizzle-repositories.js'

/** Identity service backed by PostgreSQL and argon2. */
export function createIdentityService(db: Database, identity: Config['identity']) {
  return new IdentityService({
    users: new DrizzleUserRepository(db),
    sessions: new DrizzleSessionRepository(db),
    events: new DrizzleAuthEventLog(db),
    hasher: argon2Hasher,
    clock: systemClock,
    sessionTtlHours: identity.sessionTtlHours,
    defaultPassword: identity.defaultPassword,
  })
}
