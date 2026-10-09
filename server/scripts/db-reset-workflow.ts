import { existsSync } from 'node:fs'
import pg from 'pg'
import { loadConfig } from '../src/config.js'
import { resetWorkflow } from '../src/modules/workflow/application/reset-workflow.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
if (!config.identity.databaseUrl) throw new Error('DATABASE_URL is required.')
const unknown = process.argv.slice(2).filter((arg) => arg !== '--execute')
if (unknown.length) throw new Error('Usage: pnpm db:reset-workflow [--execute]. Without --execute this is a dry run.')
const pool = new pg.Pool({ connectionString: config.identity.databaseUrl })
try {
  const result = await resetWorkflow(pool, { appEnv: config.appEnv, root: process.cwd(), execute: process.argv.includes('--execute'), storageProvider: config.storage.provider })
  console.log(JSON.stringify(result, null, 2))
  if (result.fileErrors?.length) process.exitCode = 1
} finally { await pool.end() }
