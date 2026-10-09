import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type pg from 'pg'
import { describe, expect, it } from 'vitest'
import { resetWorkflow, safeChild } from '../../src/modules/workflow/application/reset-workflow.js'
import { emptyState } from '../../src/modules/workflow/application/state.js'

function fixture() {
  const state = { ...emptyState(), machines: [{ code: '5069', name: 'Old', status: 'Active' as const }], emails: [{ id: 'mail' }], audit: [{ id: 'event' }] }
  const tables: Record<string, unknown[]> = { workflow_state: [{ data: state, version: 5 }], workflow_events: [{ id: 'event' }], workflow_imports: [{ id: 'import' }], workflow_mail_batches: [{ id: 'batch' }], workflow_mail_dispatches: [{ id: 'dispatch' }], sessions: [{ id: 'session' }] }
  const queries: string[] = []
  const pool = { connect: async () => ({ release() {}, query: async (sql: string, values: unknown[] = []) => {
    queries.push(sql)
    if (sql === 'select count(*)::int as count from users') return { rows: [{ count: 8 }] }
    if (sql.startsWith('select * from ')) return { rows: tables[sql.slice(14)] }
    if (sql.startsWith('delete from ')) tables[sql.slice(12)] = []
    if (sql.startsWith('insert into workflow_state')) tables.workflow_state = [{ data: JSON.parse(String(values[0])), version: values[1] }]
    return { rows: [] }
  } }) } as unknown as pg.Pool
  return { pool, tables, queries, state }
}
describe('workflow reset', () => {
  it('rejects production, remote storage, and escaping paths before touching records', async () => {
    const f = fixture()
    await expect(resetWorkflow(f.pool, { appEnv: 'production', root: '.', execute: true })).rejects.toThrow('demo/staging')
    await expect(resetWorkflow(f.pool, { appEnv: 'demo', root: '.', execute: true, storageProvider: 'cloudinary' })).rejects.toThrow('Remote storage')
    expect(() => safeChild(process.cwd(), '../outside')).toThrow('outside')
    expect(f.queries).toHaveLength(0)
  })
  it('dry runs without deleting records or creating a backup', async () => {
    const f = fixture(); const result = await resetWorkflow(f.pool, { appEnv: 'demo', root: '.', execute: false })
    expect(result.executed).toBe(false); expect(result.summary.accountsRetained).toBe(8)
    expect(f.queries.some((sql) => sql.startsWith('delete'))).toBe(false)
    expect(f.tables.workflow_state[0]).toMatchObject({ data: { machines: f.state.machines } })
  })
  it('backs up workflow and owned files, preserves vendors/accounts, clears sessions and records', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'denso-reset-test-'))
    try {
      await mkdir(path.join(root, '.data/objects/attachments'), { recursive: true }); await mkdir(path.join(root, 'outbox'))
      await writeFile(path.join(root, '.data/objects/attachments/pdf'), 'private drawing'); await writeFile(path.join(root, 'outbox/email.eml'), 'message'); await writeFile(path.join(root, '.env'), 'do not touch')
      const f = fixture(); const result = await resetWorkflow(f.pool, { appEnv: 'demo', root, execute: true })
      expect(result.executed).toBe(true); expect(result.fileErrors).toEqual([])
      expect(await readFile(path.join(result.backup!, 'objects/attachments/pdf'), 'utf8')).toBe('private drawing')
      expect(JSON.parse(await readFile(path.join(result.backup!, 'workflow.json'), 'utf8')).tables.workflow_imports).toHaveLength(1)
      expect(await readFile(path.join(root, '.env'), 'utf8')).toBe('do not touch')
      await expect(readdir(path.join(root, 'outbox'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(f.tables.sessions).toEqual([]); expect(f.tables.workflow_events).toEqual([])
      expect(f.tables.workflow_state[0]).toMatchObject({ data: { machines: [], parts: [], emails: [], audit: [], vendors: f.state.vendors } })
      expect(f.queries.some((sql) => /delete from (users|user_roles|auth_events)/.test(sql))).toBe(false)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})
