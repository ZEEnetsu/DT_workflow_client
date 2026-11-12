import { afterEach, describe, expect, it, vi } from 'vitest'
import * as XLSX from 'xlsx'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { encodePng, samplePreview } from '../../src/modules/workflow/application/sample-previews.js'
import { buildSheetWorkbook, type SheetExport } from '../../src/modules/workflow/application/sheet-export.js'
import { downloadName } from '../../src/modules/workflow/http/export.routes.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const readPrivate = vi.hoisted(() => vi.fn())
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ getPrivate: readPrivate }))
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); vi.clearAllMocks() })

const png = samplePreview('Base plate')
// The smallest valid JPEG header pictureSize reads: SOI, then a baseline frame of 40 × 30.
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x1e, 0x00, 0x28, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9])

const files = (workbook: Buffer) => {
  const zip = XLSX.CFB.read(workbook, { type: 'buffer' })
  return { paths: zip.FullPaths.map((path) => path.replace(/^Root Entry\//, '')), text: (path: string) => Buffer.from(XLSX.CFB.find(zip, `/${path}`)!.content).toString('utf8') }
}

const sheet: SheetExport = {
  name: 'PPC production planning 1-BPM5069',
  columns: ['Part no.', 'Preview', 'Part name', 'Qty', 'Status'],
  rows: [
    { group: '5069-001 · Main frame · 2 parts' },
    { cells: ['5069-001-001', { picture: 'p1' }, 'Base plate', 4, '=HYPERLINK("x")'] },
    { cells: ['5069-001-002', { picture: 'p2' }, 'Pin', 12, null] },
    { cells: ['5069-001-003', null, 'Rib', 1, 'Ordered'] },
  ],
}

describe('sheet workbook', () => {
  it('writes titles with filter buttons, merged group rows, numbers as numbers and formula-looking text as text', () => {
    const workbook = XLSX.read(buildSheetWorkbook(sheet, new Map()), { type: 'buffer', cellFormula: true })
    expect(workbook.SheetNames).toEqual(['PPC production planning 1-BPM50'])
    const cells = workbook.Sheets[workbook.SheetNames[0]]
    expect(XLSX.utils.sheet_to_json(cells, { header: 1, defval: null })).toEqual([
      ['Part no.', 'Preview', 'Part name', 'Qty', 'Status'],
      ['5069-001 · Main frame · 2 parts', null, null, null, null],
      ['5069-001-001', null, 'Base plate', 4, '=HYPERLINK("x")'],
      ['5069-001-002', null, 'Pin', 12, null],
      ['5069-001-003', null, 'Rib', 1, 'Ordered'],
    ])
    expect(cells.D3).toMatchObject({ t: 'n', v: 4 })
    expect(cells.E3).toMatchObject({ t: 's' })
    expect(cells.E3.f).toBeUndefined()
    expect(cells['!merges']).toEqual([{ s: { r: 1, c: 0 }, e: { r: 1, c: 4 } }])
    expect(cells['!autofilter']).toEqual({ ref: 'A1:E5' })
  })

  it('places PNG and JPEG previews in their cells and leaves unreadable ones blank', () => {
    const big = encodePng(400, 300, new Uint8Array(400 * 300 * 3))
    const workbook = buildSheetWorkbook({ ...sheet, rows: [...sheet.rows, { cells: ['5069-001-004', { picture: 'p3' }, 'Big', 1, null] }, { cells: ['5069-001-005', { picture: 'gone' }, 'Lost', 1, null] }] }, new Map([['p1', png], ['p2', jpeg], ['p3', big]]))
    const { paths, text } = files(workbook)
    expect(paths.filter((path) => path.startsWith('xl/media/')).sort()).toEqual(['xl/media/image1.png', 'xl/media/image2.jpg', 'xl/media/image3.png'])
    const drawing = text('xl/drawings/drawing1.xml')
    expect([...drawing.matchAll(/<xdr:row>(\d+)<\/xdr:row>/g)].map((match) => Number(match[1]))).toEqual([2, 3, 5])
    // 400 × 300 scales down into the 72 × 54 box.
    expect(drawing).toContain(`cx="${72 * 9525}" cy="${54 * 9525}"`)
    expect(text('[Content_Types].xml')).toContain('Extension="jpg"')
  })
})

describe('POST /api/exports/sheet', () => {
  const part = (id: string, kind: 'MFG' | 'STD', drawing: boolean): PartRecord => ({
    id, machineCode: '5069', kind, partNo: `5069-001-00${id.slice(-1)}`, partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '',
    preview: { id: `pic-${id}.png`, name: 'p.png', type: 'IMAGE', attachedAt: '2026-11-01T00:00:00.000Z' },
    ...(drawing ? { drawing: { id: `pdf-${id}.pdf`, name: 'd.pdf', type: 'PDF', attachedAt: '2026-11-01T00:00:00.000Z' } } : {}),
    ppc: { route: 'Unassigned' }, revision: 1,
  })
  async function setup() {
    readPrivate.mockResolvedValue(png)
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part('part1', 'MFG', true), part('part2', 'STD', false)] })
    const test = await testApp({ pool: database.pool }); apps.push(test.app)
    return test.app
  }
  const body = (cells: unknown[]) => ({ name: 'Quality sheet: 5069/1', columns: ['Part no.', 'Preview'], rows: [{ cells }] })

  it('returns the workbook as a dated attachment for any signed-in account', async () => {
    const app = await setup()
    const response = await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: await signIn(app, 'quality'), payload: body(['5069-001-001', { picture: 'pic-part1.png' }]) })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(response.headers['content-disposition']).toMatch(/^attachment; filename="Quality sheet 5069 1 \d{4}-\d{2}-\d{2} \d{4}\.xlsx"; filename\*=UTF-8''/)
    expect(files(response.rawPayload).paths).toContain('xl/media/image1.png')
    expect(readPrivate).toHaveBeenCalledWith('attachments/pic-part1.png')
  })

  it('refuses signed-out requests, oversized sheets, and previews the account may not see', async () => {
    const app = await setup()
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', payload: body(['x', null]) })).statusCode).toBe(401)
    const quality = await signIn(app, 'quality')
    const tooMany = await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: quality, payload: { name: 'Big', columns: ['A'], rows: Array.from({ length: 20_001 }, () => ({ cells: [1] })) } })
    expect(tooMany.statusCode).toBe(400)
    expect(tooMany.json().error).toMatch(/at most 20,000 rows/)
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: quality, payload: body(['x', { picture: '../attachments/x.png' }]) })).statusCode).toBe(400)
    // A STD part's preview is the Designer's; a drawing is never embedded; a developer has no drawings:read.
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: quality, payload: body(['x', { picture: 'pic-part2.png' }]) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: quality, payload: body(['x', { picture: 'pdf-part1.pdf' }]) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: await signIn(app, 'developer'), payload: body(['x', { picture: 'pic-part1.png' }]) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/exports/sheet', headers: await signIn(app, 'designer'), payload: body(['x', { picture: 'pic-part2.png' }]) })).statusCode).toBe(200)
  })

  it('names the file after the sheet and the IST minute it was downloaded', () => {
    expect(downloadName('PPC: planning / 5069*', new Date('2026-11-12T08:35:00Z'))).toBe('PPC planning 5069 2026-11-12 1405.xlsx')
    expect(downloadName('...', new Date('2026-11-12T08:35:00Z'))).toBe('Sheet 2026-11-12 1405.xlsx')
  })
})
