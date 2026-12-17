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
  it('routes named STD approvals from the workbook and audits a later approver change', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const electrical = await signIn(app, 'electrical')
    const upload = async (name: string) => {
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['ASSY NAME', 'REMARKS', 'MECH/ELEC/PNEU', 'PART NO.', 'SHORT FORM', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK', 'APPROVED BY'],
        ['Cabinet', '', 'ELEC', database.getState().stdCatalog?.[0]?.partNo ?? '', 'L1', 'Relay', 'R1', 'Maker', 3, 1, name],
      ]), 'STD')
      const form = await multipart({}, [{ field: 'file', name: 'STD-BOP.xlsx', content: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer }])
      return app.inject({ method: 'POST', url: '/api/std/orders/5069/imports/preview', headers: { ...electrical, ...form.headers }, payload: form.payload })
    }
    const first = await upload('Designer One')
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json().rows[0].approvalPreview).toBe('Designer One')
    expect((await app.inject({ method: 'POST', url: `/api/std/imports/${first.json().id}/commit`, headers: electrical })).statusCode).toBe(200)
    expect(database.getState().stdLines?.[0]).toMatchObject({ approvedBy: 'Designer One', approvalSource: 'workbook' })
    const second = await upload('Designer Two')
    expect(second.statusCode, second.body).toBe(200)
    expect((await app.inject({ method: 'POST', url: `/api/std/imports/${second.json().id}/commit`, headers: electrical })).statusCode).toBe(200)
    expect(database.getState().stdLines?.[0].approvedBy).toBe('Designer Two')
    expect(database.eventChanges.some((value) => JSON.parse(String(value))[0]?.field === 'APPROVED BY' && JSON.parse(String(value))[0]?.after === 'Designer Two')).toBe(true)
    await app.close()
  })
  it('refuses STD uploads without an STD tab and returns every row problem located by cell', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const electrical = await signIn(app, 'electrical')
    const upload = async (tab: string, rows: unknown[][]) => {
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), tab)
      const form = await multipart({}, [{ field: 'file', name: 'STD.xlsx', content: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer }])
      return app.inject({ method: 'POST', url: '/api/std/orders/5069/imports/preview', headers: { ...electrical, ...form.headers }, payload: form.payload })
    }
    const list = ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE', 'INSTOCK QTY', 'ORDER QTY', 'ASSEMBLY NAME', 'CATEGORY', 'APPROVED BY', 'REMARKS']
    const rows = [list, ['5069-901-001', '', 'Relay', 'R1', 1, '', '', '', 'PANEL', 'ELEC', '', ''], ['5069-901-002', '', 'Valve', 'V1', 1, '', '', '', 'PNEU PANEL', 'PHNE', '', '']]
    const wrongTab = await upload('BOP LIST', rows)
    expect(wrongTab.statusCode).toBe(400)
    expect(wrongTab.json().error).toMatch(/No worksheet named STD.*“BOP LIST”/)
    const bad = await upload('STD', rows)
    expect(bad.statusCode, bad.body).toBe(200)
    expect(bad.json()).toMatchObject({ id: null, rows: [], layout: 'Numbered list' })
    expect(bad.json().issues.map((issue: { cell: string; message: string; value: string; description: string }) => [issue.cell, issue.message, issue.value, issue.description])).toEqual([
      ['A3', '901 belongs to PANEL (row 2)', '5069-901-002', 'Valve'],
      ['J3', 'Use MECH, ELEC or PNEU', 'PHNE', 'Valve'],
    ])
    await app.close()
  })
  it('stores a SolidWorks list (number and name in one cell) as separate part number and name', async () => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const designer = await signIn(app, 'designer')
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['DOCUMENT PREVIEW', 'Part Name', 'Assembly Name', 'Priority', 'Quantity', 'MATERIAL', 'Hardening', 'Surface Treatment', 'Drawn by'],
      ['', '5069-001-001 BASE \nPLATE', 'Main frame', 'HIGH', 2, 'EN8', 'N/A', 'N/A', 'MOHIT'],
    ]), 'MFG')
    const upload = await multipart({}, [{ field: 'file', name: '5069 MFG LIST.xlsx', content: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer }])
    const preview = await app.inject({ method: 'POST', url: '/api/models/5069/imports/preview?kind=MFG', headers: { ...designer, ...upload.headers }, payload: upload.payload })
    expect(preview.json()).toMatchObject({ issues: [], preview: [{ row: 2, partNo: '5069-001-001', action: 'add' }] })
    expect((await app.inject({ method: 'POST', url: `/api/imports/${preview.json().id}/commit`, headers: designer, payload: {} })).statusCode).toBe(200)
    expect(database.getState().parts).toEqual([expect.objectContaining({ partNo: '5069-001-001', partName: 'BASE PLATE', priority: 'High', drawnBy: 'MOHIT' })])
  })

  it.each([['5069', 'MFG'], ['5070', 'MFG']] as const)('stores and commits %s %s rows as JSONB values', async (machineCode, kind) => {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const designer = await signIn(app, 'designer')
    const workbook = sampleWorkbook(machineCode, kind)!
    const upload = await multipart({}, [{ field: 'file', name: `${machineCode}-${kind}.xlsx`, content: workbook }])
    const preview = await app.inject({ method: 'POST', url: `/api/machines/${machineCode}/imports/preview?kind=${kind}`, headers: { ...designer, ...upload.headers }, payload: upload.payload })
    expect(preview.statusCode).toBe(200)
    expect(preview.json().id).toBeTruthy()
    expect(database.getBatch()?.rows).toHaveLength(preview.json().summary.add)
    expect(database.getBatch()?.preview).toMatchObject({ rows: expect.any(Array), designRevision: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect((database.getBatch()?.preview as { rows: unknown[] }).rows).toHaveLength(preview.json().summary.add)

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
      // A preview goes stale once this model's parts list changes.
      const old = await preview(workbook('Corrected plate', '50 HRC'))
      const newer = await preview(workbook('Corrected plate', '55 HRC'))
      expect((await commit(newer.id, 'Harder steel for wear')).statusCode).toBe(200)
      const stale = await commit(old.id)
      expect(stale.statusCode).toBe(409)
      expect(stale.json().error).toBe('Parts of this model changed after the preview. Upload the workbook again.')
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

  /** A one-sheet MFG workbook of the given rows. */
  const stdBook = (rows: unknown[][]) => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material', 'Hardening', 'Surface treatment', 'Drawn by'], ...rows]), 'MFG')
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  }
  async function importer() {
    const database = importPool()
    const { app } = await testApp({ pool: database.pool })
    const headers = await signIn(app, 'designer')
    const preview = async (buffer: Buffer) => {
      const form = await multipart({}, [{ field: 'file', name: 'parts.xlsx', content: buffer }])
      return app.inject({ method: 'POST', url: '/api/models/5069/imports/preview?kind=MFG', headers: { ...headers, ...form.headers }, payload: form.payload })
    }
    const commit = (id: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/imports/${id}/commit`, headers, payload })
    return { app, database, headers, preview, commit }
  }

  it('keeps a preview valid through writes that leave this model\'s parts alone', async () => {
    const { app, headers, preview, commit } = await importer()
    try {
      const reviewed = await preview(stdBook([['5069-001-001', 'Bolt', 'Frame', 'High', 4, 'Steel']]))
      expect(reviewed.statusCode, reviewed.body).toBe(200)
      // Another model gains a part meanwhile: the workspace changed, this model's parts list did not.
      const other = await app.inject({ method: 'POST', url: '/api/models/5070/parts', headers, payload: { kind: 'MFG', partNo: '5070-001-001', partName: 'Bolt', assemblyName: 'Frame', priority: 'High', quantity: 4, material: 'Steel', hardening: '', surfaceTreatment: '', drawnBy: '' } })
      expect(other.statusCode, other.body).toBe(200)
      const committed = await commit(reviewed.json().id)
      expect(committed.statusCode, committed.body).toBe(200)
      expect(committed.json().addedOrUpdated).toBe(1)
    } finally { await app.close() }
  })

  it('re-checks the reason and the published order when the preview is committed', async () => {
    const { app, database, preview, commit } = await importer()
    try {
      expect((await commit((await preview(stdBook([['5069-001-001', 'Bolt', 'Frame', 'High', 4, 'Steel']]))).json().id)).statusCode).toBe(200)
      const overwrite = (await preview(stdBook([['5069-001-001', 'Hex bolt', 'Frame', 'High', 4, 'Steel']]))).json()
      expect(overwrite.requiresReason).toBe(true)
      expect((await commit(overwrite.id, { reason: 'x' })).json().error).toBe('Write a short reason in words (at least 4 characters).')
      expect((await commit(overwrite.id, { reason: 'Match the drawing', note: 'extra' })).statusCode).toBe(400)
      // The order went back to Draft after the preview: nothing is imported.
      for (const machine of database.getState().machines) if (machine.code === '5069') machine.status = 'Draft'
      const unpublished = await commit(overwrite.id, { reason: 'Match the drawing' })
      expect(unpublished.statusCode).toBe(404)
      expect(unpublished.json().error).toBe('Publish the project before importing its parts.')
      expect(database.getState().designParts!.find((part) => part.partNo === '5069-001-001')?.partName).toBe('Bolt')
    } finally { await app.close() }
  })

  it('reports assembly names that clash within the workbook or with saved parts, and accepts a whole-assembly rename', async () => {
    const { app, preview, commit } = await importer()
    try {
      expect((await commit((await preview(stdBook([['5069-001-001', 'Bolt', 'Frame', 'High', 4, 'Steel']]))).json().id)).statusCode).toBe(200)
      const clash = (await preview(stdBook([['5069-001-002', 'Pin', 'Base', 'High', 1, 'Steel'], ['5069-002-001', 'Nut', ' frame ', 'High', 1, 'Steel']]))).json()
      expect(clash.id).toBeNull()
      expect(clash.issues).toEqual([
        { row: 2, column: 'Assembly name', message: 'Assembly 001 is "Frame" (5069-001-001). Every part of an assembly takes the same name.' },
        { row: 3, column: 'Part no.', message: '"Frame" already uses assembly number 001 (5069-001-001).' },
      ])
      const renamed = (await preview(stdBook([['5069-001-001', 'Bolt', 'Base frame', 'High', 4, 'Steel'], ['5069-001-002', 'Pin', 'Base frame', 'High', 1, 'Steel']]))).json()
      expect(renamed.issues).toEqual([])
    } finally { await app.close() }
  })

  it('refuses an unreadable workbook with one friendly message, and unknown query keys', async () => {
    const { app, headers, preview } = await importer()
    try {
      const response = await preview(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100, 9)]))
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toBe('This file is not a readable Excel workbook (.xlsx).')
      const form = await multipart({}, [{ field: 'file', name: 'parts.xlsx', content: stdBook([['5069-001-001', 'Bolt', 'Frame', 'High', 4, 'Steel']]) }])
      const extra = await app.inject({ method: 'POST', url: '/api/models/5069/imports/preview?kind=MFG&sheet=2', headers: { ...headers, ...form.headers }, payload: form.payload })
      expect(extra.statusCode).toBe(400)
      expect(extra.json().error).toContain('Unrecognized key')
    } finally { await app.close() }
  })
})
