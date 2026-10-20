import type pg from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { demoMachines, emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import type { PartQuality } from '../../src/modules/workflow/application/quality.js'
import { sampleWorkbook } from '../../src/modules/workflow/application/sample-workbooks.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import * as XLSX from 'xlsx'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', async () => {
  const { samplePreview } = await import('../../src/modules/workflow/application/sample-previews.js')
  let stored = 0
  return {
    putPrivate: async (_data: Buffer, group: string) => `${group}/00000000-0000-4000-8000-${String(++stored).padStart(12, '0')}`,
    getPrivate: async () => samplePreview('Base plate'),
  }
})

/** Postgres JSONB returns object keys shortest first, then by byte order; the fake database does the same. */
function jsonb<T>(value: T): T {
  if (Array.isArray(value)) return value.map(jsonb) as T
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([key, item]) => [key, jsonb(item)])) as T
}

function importPool() {
  let state: WorkflowState = { ...emptyState(), machines: demoMachines }
  let version = 0
  let batch: Record<string, unknown> | null = null
  const eventChanges: unknown[] = []
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.startsWith('select data, version from workflow_state')) return { rows: [{ data: state, version }] }
      if (sql.startsWith('select * from workflow_imports')) return { rows: batch ? [batch] : [] }
      if (sql.startsWith('insert into workflow_events')) { eventChanges.push(values[6]); return { rows: [] } }
      if (sql.startsWith('update workflow_state')) { state = jsonb(values[0] as WorkflowState); version = values[1] as number }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.startsWith('select data, version from workflow_state')) return { rows: [{ data: state, version }] }
      if (sql.startsWith('insert into workflow_imports')) {
        batch = {
          id: values[0], machine_code: values[1], kind: values[2], actor_id: values[3], filename: values[4],
          rows: JSON.parse(values[7] as string), preview: JSON.parse(values[8] as string),
          state_version: values[9], status: values[10], expires_at: values[12],
        }
        return { rows: [] }
      }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as pg.Pool
  return { pool, getBatch: () => batch, getState: () => state, eventChanges }
}

describe('HTTP workbook preview and commit', () => {
  it.each([['5069', 'MFG'], ['5069', 'STD'], ['5070', 'MFG'], ['5070', 'STD']] as const)('stores and commits %s %s rows as JSONB values', async (machineCode, kind) => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const designer = await signIn(app, 'designer')
    const workbook = sampleWorkbook(machineCode, kind)!
    const upload = await multipart({}, [{ field: 'file', name: `${machineCode}-${kind}.xlsx`, content: workbook }])
    const preview = await app.inject({ method: 'POST', url: `/api/machines/${machineCode}/imports/preview?kind=${kind}`, headers: { ...designer, ...upload.headers }, payload: upload.payload })
    expect(preview.statusCode).toBe(200)
    expect(preview.json().id).toBeTruthy()
    expect(database.getBatch()?.rows).toHaveLength(preview.json().summary.add)
    expect(database.getBatch()?.preview).toHaveLength(preview.json().summary.add)

    expect(preview.json().requiresReason).toBe(false)
    const commit = await app.inject({ method: 'POST', url: `/api/imports/${preview.json().id}/commit`, headers: designer, payload: {} })
    expect(commit.statusCode).toBe(200)
    expect(commit.json().addedOrUpdated).toBe(preview.json().summary.add)
    expect(database.getState().parts).toHaveLength(preview.json().summary.add)
    expect(database.eventChanges).toHaveLength(preview.json().summary.add)
    expect(database.eventChanges.every((value) => typeof value === 'string' && Array.isArray(JSON.parse(value)))).toBe(true)
    expect(database.getState().parts.every((part) => part.preview?.type === 'IMAGE' && part.preview.name === `${part.partNo}.png`)).toBe(true)
  })

  it('requires reasons only for actual import corrections, including same-name files with different data', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'designer')
      const workbook = (name = 'Base plate', hardening = '') => {
        const book = XLSX.utils.book_new()
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
          ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material', 'Hardening', 'Surface treatment', 'Drawn by'],
          ['5069-001-001', name, 'Frame', 'Normal', 2, 'EN8', hardening, '', ''],
        ]), 'MFG')
        return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
      }
      const preview = async (buffer: Buffer, filename = 'parts.xlsx') => {
        const form = await multipart({}, [{ field: 'file', name: filename, content: buffer }])
        const response = await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', headers: { ...headers, ...form.headers }, payload: form.payload })
        expect(response.statusCode).toBe(200)
        return response.json()
      }
      const commit = (id: string, reason = '') => app.inject({ method: 'POST', url: `/api/imports/${id}/commit`, headers, payload: { reason } })
      const first = await preview(workbook())
      expect(first.requiresReason).toBe(false)
      expect((await commit(first.id)).statusCode).toBe(200)
      const fill = await preview(workbook('Base plate', '50 HRC'))
      expect(fill.requiresReason).toBe(false)
      expect((await commit(fill.id)).statusCode).toBe(200)
      const unchanged = await preview(workbook('Base plate', '50 HRC'), 'renamed.xlsx')
      expect(unchanged.requiresReason).toBe(false)
      expect(unchanged.summary.unchanged).toBe(1)
      expect((await commit(unchanged.id)).json().addedOrUpdated).toBe(0)
      expect(database.getState().importedFiles['5069'].MFG).toBe('renamed.xlsx')
      const overwrite = await preview(workbook('Corrected plate', '50 HRC'))
      expect(overwrite.requiresReason).toBe(true)
      expect((await commit(overwrite.id)).statusCode).toBe(400)
      expect(database.getState().parts[0].partName).toBe('Base plate')
      expect((await commit(overwrite.id, 'Match drawing')).statusCode).toBe(200)
      const old = await preview(workbook('Corrected plate', '50 HRC'))
      const newer = await preview(workbook('Corrected plate', '50 HRC'))
      expect((await commit(newer.id)).statusCode).toBe(200)
      expect((await commit(old.id)).statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('settles an Assembly issue Quality already inspected when a re-import lowers the quantity', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'designer')
      const reimport = async (quantity: number, reason = '') => {
        const book = XLSX.utils.book_new()
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
          ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material', 'Hardening', 'Surface treatment', 'Drawn by'],
          ['5069-001-001', 'Base plate', 'Frame', 'Normal', quantity, 'EN8', '', '', ''],
        ]), 'MFG')
        const form = await multipart({}, [{ field: 'file', name: 'parts.xlsx', content: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer }])
        const preview = await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', headers: { ...headers, ...form.headers }, payload: form.payload })
        expect(preview.statusCode).toBe(200)
        expect((await app.inject({ method: 'POST', url: `/api/imports/${preview.json().id}/commit`, headers, payload: { reason } })).statusCode).toBe(200)
      }
      await reimport(3)
      // Assembly sent one of the three approved pieces back; Quality rejected it, so the issue waits for a replacement.
      const verdict = (ok: number, reject: number) => ({ counts: { ok, rework: 0, reject }, findings: reject ? { reject: { defects: ['Damage' as const], remark: 'Cracked', photos: [] } } : {}, at: '2026-10-05T07:00:00Z', by: 'quality user', byId: 'q' })
      const quality: PartQuality = {
        revision: 4, reworks: [],
        lots: [
          { id: 'lot-1', round: 1, source: 'Delivery', qty: 3, deliveredAt: '2026-10-05T05:00:00Z', deliveredBy: 'ppc user', verdict: verdict(3, 0), finalizedAt: '2026-10-05T07:00:00Z', finalizedBy: 'quality user' },
          { id: 'lot-2', round: 2, source: 'Assembly issue', qty: 1, issueId: 'issue-1', deliveredAt: '2026-10-06T05:00:00Z', deliveredBy: 'assembly user', verdict: verdict(0, 1) },
        ],
        issues: [{ id: 'issue-1', pieces: 1, remark: 'Thread damaged', raisedAt: '2026-10-06T05:00:00Z', raisedBy: 'assembly user', lotId: 'lot-2' }],
      }
      database.getState().parts[0].quality = quality
      await reimport(2, 'Only two needed')
      const part = database.getState().parts[0]
      expect(part.quantity).toBe(2)
      expect(part.quality!.issues[0].resolvedAt).toEqual(expect.any(String))
      expect(JSON.parse(String(database.eventChanges.at(-1)))).toEqual([{ field: 'quantity', before: 3, after: 2 }])
    } finally { await app.close() }
  })

  it('links previews on commit, keeps them through re-imports and PPC saves, and serves them as images', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const designer = await signIn(app, 'designer')
    const importSample = async () => {
      const upload = await multipart({}, [{ field: 'file', name: '5069-MFG.xlsx', content: sampleWorkbook('5069', 'MFG')! }])
      const preview = await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', headers: { ...designer, ...upload.headers }, payload: upload.payload })
      expect(preview.statusCode).toBe(200)
      return preview.json()
    }
    const first = await importSample()
    expect(first.summary.previews).toBe(5)
    expect(first.preview.every((row: { picture: boolean }) => row.picture)).toBe(true)
    const committed = await app.inject({ method: 'POST', url: `/api/imports/${first.id}/commit`, headers: designer, payload: { reason: 'Load sample' } })
    expect(committed.statusCode, committed.body).toBe(200)
    const previews = database.getState().parts.map((part) => part.preview!.id)
    expect(new Set(previews).size).toBe(5)

    // The same pictures again are unchanged and reuse the stored copies.
    const again = await importSample()
    expect(again.summary).toMatchObject({ update: 0, unchanged: 5, previews: 5 })
    expect(database.getBatch()?.rows.map((row: { part: { preview: { id: string } } }) => row.part.preview.id)).toEqual(previews)

    const image = await app.inject({ method: 'GET', url: `/api/attachments/${previews[0]}`, headers: designer })
    expect(image.statusCode).toBe(200)
    expect(image.headers['content-type']).toBe('image/png')
    expect(image.headers['content-disposition']).toMatch(/^inline;/)
    expect(image.headers['cache-control']).toContain('immutable')

    // PPC saves send the part back; its preview must survive the planning update.
    const target = database.getState().parts[0]
    target.drawing = { id: 'drawing-1', name: 'plate.pdf', type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' }
    database.getState().designParts!.find((part) => part.id === target.designId)!.drawing = target.drawing
    const ppc = await signIn(app, 'ppc')
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: ppc })).json()
    const sent = workspace.parts.find((part: { id: string }) => part.id === target.id)
    const save = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', reason: 'Plan in house', parts: [{ ...sent, ppc: { route: 'In-house' } }] } })
    expect(save.statusCode, save.body).toBe(200)
    expect(database.getState().parts[0].preview?.id).toBe(previews[0])
    expect(database.getState().parts[0].ppc.route).toBe('In-house')
  })
})
