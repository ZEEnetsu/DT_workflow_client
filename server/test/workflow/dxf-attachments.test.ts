import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { binaryDxfFixture, dxfFixture } from '../support/dxf-fixture.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const files = vi.hoisted(() => new Map<string, Buffer>())
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({
  putPrivate: async (buffer: Buffer, group: string, extension: string) => {
    const key = `${group}/${randomUUID()}.${extension}`
    files.set(key, buffer)
    return key
  },
  getPrivate: async (key: string) => files.get(key),
}))

const at = '2026-10-01T00:00:00Z'
const old = { id: 'old.dxf', name: 'old.dxf', type: 'DXF' as const, attachedAt: at }
const part = (id: string, machineCode: string): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 1,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 1, ppc: { route: 'Unassigned' },
  drawing: { id: 'drawing.pdf', name: 'drawing.pdf', type: 'PDF', attachedAt: at },
  step: { id: 'model.stp', name: 'model.stp', type: 'STEP', attachedAt: at }, dxf: old,
})

describe('optional DXF attachments', () => {
  it.each([['ASCII', dxfFixture()], ['binary', binaryDxfFixture()], ['legacy binary', binaryDxfFixture(true)]] as const)('preserves %s DXF bytes and fans replacements out only to open orders', async (_format, source) => {
    const database = workflowPool({ ...emptyState(), machines: [
      { code: '5069', name: 'Press', status: 'Active' }, { code: '5069-2', name: 'Press', status: 'Draft' }, { code: '5069-3', name: 'Press', status: 'Completed' },
    ], parts: [part('live', '5069'), part('draft', '5069-2'), part('done', '5069-3')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const designer = await signIn(app, 'designer')
      const upload = await multipart({}, [{ field: 'file', name: 'precision.DXF', content: source }])
      const send = (query: string) => app.inject({ method: 'POST', url: `/api/parts/live/attachments?type=DXF&revision=1${query}`, ...upload, headers: { ...designer, ...upload.headers } })
      expect((await send('')).json().error).toBe('Enter a reason before replacing this file.')
      const response = await send('&reason=Updated%20profile')
      expect(response.statusCode, response.body).toBe(200)
      const attachment = response.json().attachment
      expect(files.get(`attachments/${attachment.id}`)).toEqual(source)
      const copies = database.getState().parts
      expect(copies.filter((copy) => copy.machineCode !== '5069-3').map((copy) => copy.dxf?.id)).toEqual([attachment.id, attachment.id])
      expect(copies.find((copy) => copy.id === 'done')?.dxf).toEqual(old)
      for (const copy of copies) expect([copy.drawing?.id, copy.step?.id]).toEqual(['drawing.pdf', 'model.stp'])
      expect(database.getState().audit[0]).toMatchObject({ reason: 'Updated profile', changes: [{ field: 'dxf', before: 'old.dxf', after: 'precision.DXF' }] })
      const ppc = await signIn(app, 'ppc')
      const url = `/api/attachments/${attachment.id}`
      const downloaded = await app.inject({ url, headers: ppc })
      expect(downloaded.statusCode).toBe(200)
      expect(downloaded.rawPayload).toEqual(source)
      expect(downloaded.headers['content-disposition']).toContain('precision.DXF')
      expect((await app.inject({ url, headers: await signIn(app, 'mechanist') })).statusCode).toBe(403)
      await app.inject({ method: 'POST', url: '/api/auth/logout', headers: ppc })
      expect((await app.inject({ url, headers: ppc })).statusCode).toBe(401)
    } finally { await app.close() }
  })

  it('refuses malformed DXF and STEP content without changing the saved attachments', async () => {
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' }], parts: [part('live', '5069')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'designer')
      for (const [type, name, content] of [['DXF', 'plate.dxf', Buffer.from('0\nSECTION\n2\nENTITIES\n')], ['STEP', 'plate.stp', Buffer.from('ISO-10303-21;')]] as const) {
        const form = await multipart({}, [{ field: 'file', name, content }])
        const result = await app.inject({ method: 'POST', url: `/api/parts/live/attachments?type=${type}&revision=1&reason=New%20revision`, ...form, headers: { ...headers, ...form.headers } })
        expect(result.statusCode).toBe(400)
      }
      expect(database.getState().parts[0].dxf).toEqual(old)
      expect(database.getState().audit).toEqual([])
    } finally { await app.close() }
  })

  it('imports optional DXF alongside PDF/STEP, retains PDF size metadata and commits all three', async () => {
    const database = workflowPool(emptyState())
    let batch: Record<string, unknown> | undefined
    const originalQuery = database.pool.query.bind(database.pool), originalConnect = database.pool.connect.bind(database.pool)
    const capture = async (sql: string, values: unknown[], fallback: () => Promise<unknown>) => {
      if (sql.startsWith('insert into workflow_imports')) {
        batch = { id: values[0], actor_id: values[3], rows: JSON.parse(String(values[7])), state_version: values[9], status: values[10], expires_at: values[12] }
        return { rows: [] }
      }
      if (sql.startsWith('select * from workflow_imports')) return { rows: batch ? [batch] : [] }
      if (sql.startsWith('update workflow_imports')) { batch!.status = values[1]; return { rows: [] } }
      return fallback()
    }
    database.pool.query = ((sql: string, values: unknown[] = []) => capture(sql, values, () => originalQuery(sql, values))) as typeof database.pool.query
    database.pool.connect = (async () => {
      const client = await originalConnect(), query = client.query.bind(client)
      client.query = ((sql: string, values: unknown[] = []) => capture(sql, values, () => query(sql, values))) as typeof client.query
      return client
    }) as typeof database.pool.connect
    const { app } = await testApp({ pool: database.pool as pg.Pool })
    try {
      const admin = await signIn(app, 'admin'), selected = { ...part('legacy', '5069'), dxf: old }
      const payload = JSON.stringify({ parts: [selected], machines: [{ code: '5069', name: 'Press', status: 'Active' }], vendors: [], audit: [] })
      const form = await multipart({ payload }, [
        { field: 'file:legacy:PDF', name: 'drawing.pdf', content: pdfFixture(1) },
        { field: 'file:legacy:STEP', name: 'model.STP', content: Buffer.from('ISO-10303-21;\nEND-ISO-10303-21;\n') },
        { field: 'file:legacy:DXF', name: 'profile.DXF', content: dxfFixture() },
      ])
      const preview = await app.inject({ method: 'POST', url: '/api/setup/migration/preview', ...form, headers: { ...admin, ...form.headers } })
      expect(preview.statusCode, preview.body).toBe(200)
      expect(preview.json().issues).toEqual([])
      expect(preview.json().summary.files).toBe(3)
      const committed = await app.inject({ method: 'POST', url: `/api/setup/migration/${preview.json().id}/commit`, headers: admin, payload: { reason: 'Import verified local drawings' } })
      expect(committed.statusCode, committed.body).toBe(200)
      expect(database.getState().parts[0]).toMatchObject({
        drawing: { type: 'PDF', name: 'drawing.pdf', originalBytes: pdfFixture(1).length, storedBytes: pdfFixture(1).length },
        step: { type: 'STEP', name: 'model.STP' }, dxf: { type: 'DXF', name: 'profile.DXF' },
      })
    } finally { await app.close() }
  })
})
