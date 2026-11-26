import { existsSync } from 'node:fs'
import { createDatabase } from '../shared/infrastructure/db/client.js'
import { assertStdModelClearAllowed, clearStdModel, inspectStdModel } from '../modules/workflow/application/clear-std-model.js'
import { readState, withLockedState } from '../modules/workflow/application/state.js'

const args = process.argv.slice(2)
const modelCode = args.find((arg) => /^\d{4}$/.test(arg))
const deleting = args.includes('--delete')
const force = args.includes('--force')
if (!modelCode || args.filter((arg) => arg === modelCode).length !== 1 || args.some((arg) => arg !== modelCode && arg !== '--delete' && arg !== '--force') || (force && !deleting)) {
  console.error('Usage: clear-std-model [--delete [--force]] MODEL_NUMBER (for example, 5070)')
  process.exit(2)
}
if (existsSync('.env')) process.loadEnvFile('.env')
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before clearing STD parts.')

const database = createDatabase(process.env.DATABASE_URL)
const connection = new URL(process.env.DATABASE_URL)
const legacyMail = async (codes: Set<string>, client: { query: (sql: string, values: unknown[]) => Promise<{ rows: { status: string }[] }> }) =>
  (await client.query("select status from workflow_mail_dispatches where kind='STD' and machine_code = any($1::text[])", [[...codes]])).rows

try {
  console.log(`Database: ${connection.hostname}:${connection.port || '5432'}${connection.pathname}`)
  const preview = inspectStdModel((await readState(database.pool)).state, modelCode)
  const previousMail = await legacyMail(preview.codes, database.pool)
  console.log(`STD model ${modelCode}:`)
  for (const order of preview.orders) console.log(`  ${order.code} ${order.name}: ${order.rows} rows${order.imported ? ' (imported)' : ''}`)
  console.log(`Total: ${preview.lines.length} live rows; ${previousMail.length} legacy mail records.`)
  console.log(`Purchasing or mail history: ${preview.purchasingHistory || previousMail.length ? 'yes' : 'no'}; pending mail: ${preview.pendingMail || previousMail.some((record) => ['prepared', 'sending', 'uncertain'].includes(record.status)) ? 'yes' : 'no'}.`)
  if (!deleting) {
    console.log('Preview only. Use --delete to clear these live order sheets after backing up the database.')
  } else {
    const client = await database.pool.connect()
    let result: { orders: number; rows: number }
    try {
      await client.query("set lock_timeout = '10s'")
      result = await withLockedState(database.pool, async (state, _, locked) => {
        const current = inspectStdModel(state, modelCode)
        const mail = await legacyMail(current.codes, locked)
        assertStdModelClearAllowed(current, mail.map((record) => record.status), force)
        return { state: clearStdModel(state, current.codes), result: { orders: current.orders.length, rows: current.lines.length } }
      }, client)
    } finally { client.release() }
    const after = inspectStdModel((await readState(database.pool)).state, modelCode)
    if (after.lines.length || after.orders.some((order) => order.imported)) throw new Error('Verification failed: STD rows or import flags remain.')
    console.log(`Cleared ${result.rows} live STD rows across ${result.orders} orders. Catalog numbers, audit, and mail history remain.`)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await database.pool.end()
}
