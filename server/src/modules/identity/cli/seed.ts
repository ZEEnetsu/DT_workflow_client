/**
 * Creates one development account per role, all with DEFAULT_USER_PASSWORD from server/.env.
 * Safe to run again: existing login IDs are left as they are.
 */
import { DomainError } from '../../../shared/domain/errors.js'
import type { Role } from '../domain/access.js'
import { cliIdentity } from './context.js'

const SEED_USERS: { loginId: string; displayName: string; roles: Role[] }[] = [
  { loginId: 'developer', displayName: 'Developer', roles: ['developer'] },
  { loginId: 'director', displayName: 'Director', roles: ['director'] },
  { loginId: 'designer', displayName: 'Priya Nair', roles: ['designer'] },
  { loginId: 'ppc', displayName: 'Rahul Mehta', roles: ['ppc'] },
  { loginId: 'mechanist', displayName: 'Sanjay Kumar', roles: ['mechanist'] },
  { loginId: 'quality', displayName: 'Quality Lead', roles: ['quality'] },
  { loginId: 'assembly', displayName: 'Assembly Lead', roles: ['assembly'] },
  { loginId: 'electrical', displayName: 'Electrical Lead', roles: ['electrical'] },
  { loginId: 'purchase', displayName: 'Purchase Major', roles: ['purchase'] },
  { loginId: 'purchase-minor', displayName: 'Purchase Minor', roles: ['purchase_minor'] },
  { loginId: 'job-floor', displayName: 'Job floor', roles: ['shopfloor'] },
]

const { identity, close, config } = cliIdentity()
if (config.appEnv === 'production') {
  console.error('Shared-password demo accounts cannot be seeded in production.')
  await close()
  process.exit(1)
}
if (!config.identity.defaultPassword) {
  console.error('Set DEFAULT_USER_PASSWORD in server/.env first (at least 8 characters); every seeded account uses it.')
  await close()
  process.exit(1)
}

try {
  for (const user of SEED_USERS) {
    try {
      await identity.createUser(user, { ip: 'seed' }, { cli: true })
      console.log(`created  ${user.loginId.padEnd(11)} ${user.displayName} (${user.roles.join(', ')})`)
    } catch (error) {
      if (error instanceof DomainError && error.code === 'conflict') console.log(`exists   ${user.loginId}`)
      else throw error
    }
  }
  console.log('\nAll seeded accounts use DEFAULT_USER_PASSWORD from server/.env.')
} catch (error) {
  console.error(`Seeding failed: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
} finally {
  await close()
}
