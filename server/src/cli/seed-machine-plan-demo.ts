/** Populate the local demo database with isolated machine-planning jobs; safe to repeat. */
import { existsSync } from 'node:fs'
import pg from 'pg'
import { loadConfig } from '../config.js'
import { addMachinePlanningDemo, DEMO_OPERATORS, linkMachinePlanningDemoAccounts, MACHINE_DEMO_MODEL } from '../modules/workflow/application/machine-plan-demo.js'
import { machinePlan } from '../modules/workflow/application/machine-plan.js'
import { readState, withLockedState } from '../modules/workflow/application/state.js'
import { cliIdentity } from '../modules/identity/cli/context.js'

if (existsSync('.env')) process.loadEnvFile('.env')
const config = loadConfig()
if (config.appEnv !== 'demo' || !config.identity.databaseUrl) throw new Error('Machine-planning demo data requires APP_ENV=demo and DATABASE_URL.')
const pool = new pg.Pool({ connectionString: config.identity.databaseUrl })
try {
  const host = (await pool.query<{ host: string }>('select host(inet_server_addr()) as host')).rows[0]?.host
  if (!['127.0.0.1', '::1'].includes(host)) throw new Error('Machine-planning demo data requires a local PostgreSQL server.')
  const before = await readState(pool)
  const preview = addMachinePlanningDemo(before.state)
  const linkedPreview = linkMachinePlanningDemoAccounts(preview)
  const accountState = await Promise.all(DEMO_OPERATORS.map(async (operator) => {
    const result = await pool.query<{ display_name: string; status: string; mechanist: boolean }>(
      "select u.display_name,u.status,exists(select 1 from user_roles r where r.user_id=u.id and r.role='mechanist') as mechanist from users u where lower(u.login_id)=lower($1)", [operator.loginId])
    const found = result.rows[0]
    if (found && (found.display_name !== operator.name || found.status !== 'active' || !found.mechanist))
      throw new Error(`${operator.loginId} already belongs to another account or is unavailable. No credentials were changed.`)
    return { operator, exists: !!found }
  }))
  const newAccounts = accountState.filter((item) => !item.exists)
  const newLinks = (linkedPreview.machinists ?? []).filter((person, index) => person !== (preview.machinists ?? [])[index]).length
  if (process.argv.includes('--dry-run')) {
    const view = machinePlan(preview)
    if (view.issue) throw new Error(view.issue)
    console.log(`Dry run: ${preview === before.state ? 'demo orders already present' : `would add two demo orders and ${view.jobs.filter((job) => job.modelNo === MACHINE_DEMO_MODEL).length} operations`}; would create ${newAccounts.length} matching Mechanist accounts and link ${newLinks} demo operators. No data changed.`)
  } else {
    if (newAccounts.length && !config.identity.defaultPassword) throw new Error('Set DEFAULT_USER_PASSWORD before creating demo operator accounts.')
    if (preview !== before.state) {
    await withLockedState(pool, async (state, version) => {
      const next = addMachinePlanningDemo(state)
      const view = machinePlan(next, version + 1)
      if (view.issue) throw new Error(view.issue)
      return { state: next, result: undefined }
    })
    }
    if (newAccounts.length) {
      const { identity, close } = cliIdentity()
      try {
        for (const { operator } of newAccounts) await identity.createUser({ loginId: operator.loginId, displayName: operator.name, roles: ['mechanist'] }, { ip: 'seed' }, { cli: true })
      } finally { await close() }
    }
    const current = await readState(pool)
    if (linkMachinePlanningDemoAccounts(current.state) !== current.state) {
      await withLockedState(pool, async (state) => ({ state: linkMachinePlanningDemoAccounts(state), result: undefined }))
    }
    const after = await readState(pool)
    const view = machinePlan(after.state, after.version)
    const demoJobs = view.jobs.filter((job) => job.modelNo === MACHINE_DEMO_MODEL)
    console.log(`Demo orders ${MACHINE_DEMO_MODEL} and ${MACHINE_DEMO_MODEL}-2: ${demoJobs.length} operations across ${new Set(demoJobs.map((job) => job.machineId)).size} physical machines.`)
    console.log(`Created ${newAccounts.length} demo accounts and linked all four sample operators. Other accounts and staff were preserved.`)
    console.log(`Demo logins: ${DEMO_OPERATORS.map((item) => item.loginId).join(', ')}. Newly created accounts use DEFAULT_USER_PASSWORD from server/.env.`)
  }
} finally { await pool.end() }
