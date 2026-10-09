import { existsSync } from 'node:fs'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createDatabase } from '../shared/infrastructure/db/client.js'
import type pg from 'pg'

if (existsSync('.env')) process.loadEnvFile('.env')
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before applying migrations.')
const database = createDatabase(process.env.DATABASE_URL)
let connection: pg.PoolClient | undefined
try {
  connection = await database.pool.connect()
  // Two deployments must not apply the same schema migration concurrently.
  await connection.query('select pg_advisory_lock(72481002)')
  await migrate(database.db, { migrationsFolder: 'drizzle' })
  console.log('Database migrations applied.')
} finally {
  if (connection) {
    await connection.query('select pg_advisory_unlock(72481002)').catch(() => undefined)
    connection.release()
  }
  await database.pool.end()
}
