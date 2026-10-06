import { existsSync } from 'node:fs'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDatabase } from '../src/shared/infrastructure/db/client.js'

if (existsSync('.env')) process.loadEnvFile('.env')
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in server/.env before applying migrations.')
const database = createDatabase(process.env.DATABASE_URL)
try {
  await migrate(database.db, { migrationsFolder: 'drizzle' })
  console.log('Database migrations applied.')
} finally { await database.pool.end() }
