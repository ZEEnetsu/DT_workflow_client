import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type pg from 'pg'
import { emptyState, WORKFLOW_LOCK } from './state.js'

const tables = ['workflow_state', 'workflow_events', 'workflow_imports', 'workflow_mail_batches', 'workflow_mail_dispatches'] as const
export function safeChild(root: string, relative: string) {
  const target = path.resolve(root, relative)
  const base = path.resolve(root)
  if (!target.startsWith(base + path.sep)) throw new Error('Reset path is outside the server directory.')
  return target
}
async function exists(directory: string) { try { await readdir(directory); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error } }
async function assertNoLinks(directory: string) {
  const stat = await lstat(directory)
  if (stat.isSymbolicLink()) throw new Error('Reset refuses symbolic links or junctions in generated-file directories.')
  if (stat.isDirectory()) for (const entry of await readdir(directory)) await assertNoLinks(path.join(directory, entry))
}

/** Maintenance CLI only; never exposed through an HTTP endpoint. */
export async function resetWorkflow(pool: pg.Pool, options: { appEnv: string; root: string; execute: boolean; storageProvider?: string }) {
  if (!['demo', 'staging'].includes(options.appEnv)) throw new Error('Workflow reset is restricted to demo/staging.')
  if (options.storageProvider && options.storageProvider !== 'local') throw new Error('This reset handles local private files only. Remote storage requires a separate verified file backup/reset procedure.')
  const client = await pool.connect()
  const snapshot: Record<string, unknown[]> = {}
  let backup: string | undefined
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [WORKFLOW_LOCK])
    // Block writes to import previews as well as workspace and authentication sessions during reset.
    await client.query('lock table workflow_state, workflow_events, workflow_imports, workflow_mail_batches, workflow_mail_dispatches, sessions in access exclusive mode')
    for (const table of tables) snapshot[table] = (await client.query(`select * from ${table}`)).rows
    const stored = snapshot.workflow_state[0] as { data?: ReturnType<typeof emptyState>; version?: number } | undefined
    const vendors = stored?.data?.vendors ?? emptyState().vendors
    const machinists = stored?.data?.machinists ?? []
    const employees = stored?.data?.employees ?? []
    const accounts = (await client.query('select count(*)::int as count from users')).rows[0].count as number
    const summary = { projects: stored?.data?.machines.length ?? 0, parts: stored?.data?.parts.length ?? 0, imports: snapshot.workflow_imports.length, events: snapshot.workflow_events.length, dispatches: snapshot.workflow_mail_dispatches.length, emails: stored?.data?.emails.length ?? 0, accountsRetained: accounts, vendorsRetained: vendors.length }
    if (!options.execute) { await client.query('rollback'); return { executed: false, summary } }
    backup = safeChild(options.root, `.data/backups/workflow-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`)
    await mkdir(backup, { recursive: true, mode: 0o700 })
    const objects = safeChild(options.root, '.data/objects')
    const outbox = safeChild(options.root, 'outbox')
    const files = []
    for (const [source, name] of [[objects, 'objects'], [outbox, 'outbox']] as const) if (await exists(source)) { await assertNoLinks(source); await cp(source, path.join(backup, name), { recursive: true, dereference: false, errorOnExist: true }); files.push(name) }
    await writeFile(path.join(backup, 'workflow.json'), JSON.stringify({ version: 1, capturedAt: new Date().toISOString(), summary, tables: snapshot, files }, null, 2), { mode: 0o600, flag: 'wx' })
    // Delete generated directories only after the database transaction succeeds; the backup keeps originals.
    for (const table of ['workflow_events', 'workflow_imports', 'workflow_mail_batches', 'workflow_mail_dispatches'] as const) await client.query(`delete from ${table}`)
    const state = { ...emptyState(), vendors, machinists, employees }
    await client.query('delete from workflow_state')
    await client.query('insert into workflow_state(id,data,version,updated_at) values(1,$1,$2,now())', [JSON.stringify(state), (stored?.version ?? 0) + 1])
    await client.query('delete from sessions')
    await client.query('commit')
    const fileErrors: string[] = []
    for (const directory of [objects, outbox]) { try { await rm(directory, { recursive: true, force: true }) } catch { fileErrors.push(directory) } }
    return { executed: true, summary, backup, fileErrors }
  } catch (error) { await client.query('rollback'); throw error }
  finally { client.release() }
}
