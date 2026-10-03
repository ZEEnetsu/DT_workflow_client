import { existsSync } from 'node:fs'
import { loadConfig } from '../../../config.js'
import { createDatabase } from '../../../shared/infrastructure/db/client.js'
import { createIdentityService } from '../infrastructure/create-identity.js'

/** Identity service for command-line tools, wired to the database in server/.env. */
export function cliIdentity() {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const config = loadConfig()
  if (!config.identity.databaseUrl) {
    console.error('Set DATABASE_URL in server/.env first (see .env.example).')
    process.exit(1)
  }
  const { db, pool } = createDatabase(config.identity.databaseUrl)
  return { identity: createIdentityService(db, config.identity), close: () => pool.end(), config }
}
