import { existsSync } from 'node:fs'
import { createDatabase } from '../shared/infrastructure/db/client.js'
import { assertOperationPlanClearAllowed, clearOperationPlan, inspectOperationPlan, operationHistoryRows, purgeOperationHistoryRows, startsAfterClear, type OperationPlanInspection } from '../modules/workflow/application/clear-operation-plan.js'
import { readState, withLockedState } from '../modules/workflow/application/state.js'

const FLAGS = ['--apply', '--with-history']
const args = process.argv.slice(2)
const orderCode = args.find((arg) => /^\d{4}(-\d+)?$/.test(arg))
if (!orderCode || args.filter((arg) => arg === orderCode).length !== 1 || args.some((arg) => arg !== orderCode && !FLAGS.includes(arg)) || new Set(args).size !== args.length) {
  console.error('Usage: clear-operation-plan ORDER_CODE [--with-history] [--apply] (for example, 5069 or 5069-2)')
  process.exit(2)
}
const apply = args.includes('--apply')
const scope = args.includes('--with-history') ? 'history' : 'planning'
if (existsSync('.env')) process.loadEnvFile('.env')
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before clearing operation planning.')

const database = createDatabase(process.env.DATABASE_URL)
const connection = new URL(process.env.DATABASE_URL)
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
type Starts = Awaited<ReturnType<typeof startsAfterClear>>
const startsLine = ({ shiftOpen, jobs }: Starts) => !shiftOpen ? 'The shift is closed: machines this clear frees start their next ready jobs when it opens.'
  : jobs.length ? `Next jobs that start by themselves on the freed machines, as after a finish: ${jobs.map((job) => `${job.partNo} OP${job.op} on ${job.machine} (${job.orderCode})`).join(', ')}.` : ''
const entries = (count: number, what: string) => `${count} ${what} ${count === 1 ? 'entry' : 'entries'}`

function describe({ order, parts }: OperationPlanInspection, table: number) {
  console.log(`Order ${order.code} · ${order.name} · ${order.status}${scope === 'history' ? ' · with history of received parts' : ''}`)
  for (const item of parts) {
    const facts = [`${item.steps.length} OP${item.steps.length === 1 ? '' : 's'}`, item.machines.length ? `machines ${item.machines.join(', ')}` : 'no machine',
      scope === 'history' ? item.received ? 'raw material received' : 'raw material not received' : '',
      item.running ? `${item.running} running${item.wipe ? ' (removed too)' : ''}` : '', item.active - item.running ? `${item.active - item.running} paused` : '',
      item.worked ? `${item.worked} with recorded work` : '', item.inQuality ? 'pieces with Quality (kept)' : '',
      item.workLog ? entries(item.workLog, 'work log') : '', item.history ? entries(item.history, 'history') : ''].filter(Boolean)
    console.log(`  ${item.part.partNo} ${item.part.partName}: ${facts.join(' · ')}`)
  }
  const steps = parts.reduce((total, item) => total + item.steps.length, 0)
  console.log(`Total: ${parts.length} parts, ${steps} operations, ${parts.reduce((total, item) => total + item.jobs, 0)} machine jobs.`)
  if (scope === 'history') console.log(`History table: ${table} entries with operation lines on received parts.`)
}

try {
  console.log(`Database: ${connection.hostname}:${connection.port || '5432'}${connection.pathname}`)
  const stored = await readState(database.pool)
  const preview = inspectOperationPlan(stored.state, orderCode, scope)
  const table = (await operationHistoryRows(database.pool, preview.wipeIds)).length
  describe(preview, table)
  if (!preview.parts.length && !table) console.log('Nothing to clear.')
  else if (!apply) {
    // The same check --apply makes, so the preview already says whether it would go ahead.
    try {
      assertOperationPlanClearAllowed(preview)
      const starts = startsLine(await startsAfterClear(stored.state, stored.version, preview))
      if (starts) console.log(starts)
      console.log(scope === 'history'
        ? 'Preview only. --apply removes this planning; for received parts also their machine jobs, work log, operation history and the machine time it counted. It cannot be undone.'
        : 'Preview only. Use --apply to clear this order\'s operation planning.')
    } catch (blocked) { console.log(`Cannot be cleared: ${blocked instanceof Error ? blocked.message : String(blocked)}`) }
  }
  else {
    const client = await database.pool.connect()
    let outcome: { parts: number; deleted: number; shortened: number; starts: Starts }
    try {
      await client.query("set lock_timeout = '10s'")
      outcome = await withLockedState(database.pool, async (state, version, locked) => {
        const current = inspectOperationPlan(state, orderCode, scope)
        assertOperationPlanClearAllowed(current)
        const starts = await startsAfterClear(state, version, current)
        // In the same transaction as the state: both change, or neither does.
        const rows = await purgeOperationHistoryRows(locked, current.wipeIds)
        return { state: clearOperationPlan(state, current, 'Production server script', 'Operation planning cleared by server script'), result: { parts: current.parts.length, ...rows, starts } }
      }, client)
    } finally { client.release() }
    const after = inspectOperationPlan((await readState(database.pool)).state, orderCode, scope)
    if (after.parts.length || (await operationHistoryRows(database.pool, after.wipeIds)).length) throw new Error('Verification failed: operation planning or its history remains on this order.')
    console.log(scope === 'history'
      ? `Cleared ${plural(outcome.parts, 'part')} on ${orderCode}. Received parts lost their machine jobs, work log, operation history and machine time; history table: ${outcome.deleted} entries removed, ${outcome.shortened} shortened. Quality lots, receiving and the parts stay.`
      : `Cleared operation planning of ${plural(outcome.parts, 'part')} on ${orderCode}. Parts stay In-house; machine time totals, work log and history remain.`)
    const starts = startsLine(outcome.starts)
    if (starts) console.log(starts.replace('Next jobs that start by themselves', 'Next jobs started by themselves'))
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await database.pool.end()
}
