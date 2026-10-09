import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as identitySchema from '../../../modules/identity/infrastructure/schema.js'
import * as workflowSchema from '../../../modules/workflow/infrastructure/schema.js'

/** Every module's tables, so one Drizzle client serves the whole monolith. */
export const schema = { ...identitySchema, ...workflowSchema }
export type Database = NodePgDatabase<typeof schema>

export function createDatabase(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000 })
  return { db: drizzle(pool, { schema }), pool }
}
