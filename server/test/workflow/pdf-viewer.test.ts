import { afterEach, describe, expect, it, vi } from 'vitest'
import { PNG } from 'pngjs'
import { createPdfPages, MAX_VIEW_PDF_BYTES } from '../../src/modules/workflow/infrastructure/pdf-pages.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'
import { withoutPdfDownloads } from '../../src/modules/workflow/application/pdf-access.js'

const source = pdfFixture()
const readPrivate = vi.hoisted(() => vi.fn())
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ getPrivate: readPrivate }))
const previewRead = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', async (actual) => ({ ...await actual<object>(), readFile: previewRead }))
const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); vi.clearAllMocks() })
const previewId = 'preview-00000000-0000-4000-8000-000000000001'
const drawingId = '00000000-0000-4000-8000-000000000001.pdf'
const record: PartRecord = { id: 'part', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Designer', revision: 1, drawing: { id: drawingId, name: 'drawing.pdf', type: 'PDF', attachedAt: '', driveFileId: previewId }, step: { id: 'step', name: 'model.step', type: 'STEP', attachedAt: '' }, ppc: { route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], quotes: [], orderDate: '', deliveryStatus: 'Not ordered' } } }
async function setup(parts = [record]) {
  readPrivate.mockResolvedValue(source); previewRead.mockResolvedValue(source)
  const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts })
  const test = await testApp({ pool: database.pool }); apps.push(test.app)
  return { ...test, database }
}

describe('server-only PDF views', () => {
  it('renders real pages as PNG with correct colors, caches immutable pages and rejects invalid input', async () => {
    const renderer = createPdfPages(), load = vi.fn(async () => source)
    expect(await renderer.manifest('pdf', load)).toEqual({ pageCount: 2 })
    const first = await renderer.page('pdf', 1, load), second = await renderer.page('pdf', 2, load)
    const decoded = PNG.sync.read(first)
    expect(decoded.width).toBe(900); expect(decoded.height).toBe(600)
    const red = (450 * decoded.width + 150) * 4
    expect([...decoded.data.subarray(red, red + 4)]).toEqual([255, 0, 0, 255])
    expect(first.equals(second)).toBe(false)
    expect((await renderer.page('pdf', 1, load)).equals(first)).toBe(true)
    expect(load).toHaveBeenCalledTimes(3)
    await expect(renderer.page('pdf', 3, load)).rejects.toMatchObject({ code: 'not_found' })
    await expect(renderer.page('pdf', 0, load)).rejects.toMatchObject({ code: 'invalid' })
    await expect(renderer.manifest('broken', async () => Buffer.from('%PDF-1.4 broken'))).rejects.toMatchObject({ code: 'invalid' })
    await expect(renderer.manifest('huge', async () => Buffer.alloc(MAX_VIEW_PDF_BYTES + 1))).rejects.toMatchObject({ code: 'invalid' })
    await expect(renderer.manifest('many', async () => pdfFixture(41))).rejects.toMatchObject({ code: 'invalid' })
  }, 30_000)

  it('blocks original PDF GET/HEAD/range/query requests and legacy mail copies before reading storage', async () => {
    const { app } = await setup(), ppc = await signIn(app, 'ppc')
    for (const method of ['GET', 'HEAD'] as const) {
      for (const suffix of ['', '?download=true', '?format=png']) {
        const response = await app.inject({ method, url: `/api/attachments/${drawingId}${suffix}`, headers: { ...ppc, range: 'bytes=0-999' } })
        expect(response.statusCode).toBe(403)
      }
    }
    expect((await app.inject({ method: 'GET', url: `/api/preview-files/${previewId}/drawing.pdf`, headers: ppc })).statusCode).toBe(403)
    expect(readPrivate).not.toHaveBeenCalled(); expect(previewRead).not.toHaveBeenCalled()
    const designer = await signIn(app, 'designer')
    const original = await app.inject({ method: 'GET', url: `/api/attachments/${drawingId}`, headers: designer })
    expect(original.statusCode).toBe(200); expect(original.rawPayload.equals(source)).toBe(true)
    expect((await app.inject({ method: 'GET', url: `/api/preview-files/${previewId}/drawing.pdf`, headers: designer })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/attachments/step', headers: ppc })).statusCode).toBe(200)
  })

  it('requires permission on manifests and pages for all roles and rechecks revoked sessions on cache hits', async () => {
    const { app } = await setup()
    const urls = [`/api/attachments/${drawingId}/pages`, `/api/attachments/${drawingId}/pages/1`]
    const blocked = await Promise.all(['developer', 'electrical'].map((role) => signIn(app, role)))
    for (const url of urls) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
      for (const headers of blocked) expect((await app.inject({ method: 'GET', url, headers })).statusCode).toBe(403)
    }
    // Quality, Assembly and the Director view drawing pages but never download the original PDF.
    for (const role of ['quality', 'assembly', 'director', 'mechanist']) {
      const headers = await signIn(app, role)
      expect((await app.inject({ method: 'GET', url: urls[0], headers })).json()).toEqual({ pageCount: 2 })
      const viewed = await app.inject({ method: 'GET', url: urls[1], headers })
      expect(viewed.statusCode).toBe(200); expect(viewed.headers['content-type']).toBe('image/png')
      for (const method of ['GET', 'HEAD'] as const) expect((await app.inject({ method, url: `/api/attachments/${drawingId}`, headers })).statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url: `/api/preview-files/${previewId}/drawing.pdf`, headers })).statusCode).toBe(403)
    }
    const ppc = await signIn(app, 'ppc')
    expect((await app.inject({ method: 'GET', url: urls[0], headers: ppc })).json()).toEqual({ pageCount: 2 })
    const page = await app.inject({ method: 'GET', url: urls[1], headers: ppc })
    expect(page.statusCode).toBe(200); expect(page.headers['content-type']).toBe('image/png')
    expect(page.headers['cache-control']).toBe('private, no-store')
    expect(page.headers['cross-origin-resource-policy']).toBe('same-origin')
    expect(page.rawPayload.subarray(1, 4).toString()).toBe('PNG')
    expect(page.body).not.toContain('%PDF-')
    const reads = readPrivate.mock.calls.length
    expect((await app.inject({ method: 'GET', url: urls[1], headers: ppc })).statusCode).toBe(200)
    expect(readPrivate.mock.calls.length).toBe(reads)
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: ppc })
    for (const url of urls) expect((await app.inject({ method: 'GET', url, headers: ppc })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: urls[1], headers: await signIn(app, 'designer') })).statusCode).toBe(200)
  }, 20_000)

  it('does not fall back to a PDF for bad drawings, forged IDs, STEP files, removed drawings or drafts', async () => {
    const { app, database } = await setup(), ppc = await signIn(app, 'ppc')
    for (const id of ['unknown.pdf', 'step', '../imports/file.xlsx']) expect((await app.inject({ method: 'GET', url: `/api/attachments/${encodeURIComponent(id)}/pages`, headers: ppc })).statusCode).toBe(404)
    for (const number of ['0', '-1', '1.5', '001', '999', '3']) expect((await app.inject({ method: 'GET', url: `/api/attachments/${drawingId}/pages/${number}`, headers: ppc })).statusCode).toBeGreaterThanOrEqual(400)
    readPrivate.mockResolvedValue(Buffer.from('%PDF-invalid'))
    const response = await app.inject({ method: 'GET', url: `/api/attachments/${drawingId}/pages/1`, headers: ppc })
    expect(response.statusCode).toBe(400); expect(response.headers['content-type']).toContain('application/json')
    expect(response.body).not.toContain('%PDF-')
    database.setState({ ...database.getState(), machines: [{ code: '5069', name: 'Draft', status: 'Draft' }] })
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${drawingId}/pages`, headers: ppc })).statusCode).toBe(403)
    database.setState({ ...database.getState(), parts: [] })
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${drawingId}/pages`, headers: ppc })).statusCode).toBe(404)
  }, 20_000)

  it('withholds original URLs/IDs in workspace, mail results and saved edits; vendor mail stays complete', async () => {
    const { app, database, mailer, drive } = await setup(), ppc = await signIn(app, 'ppc')
    const sent = await app.inject({ method: 'POST', url: '/api/mail/rfq', headers: ppc, payload: { partId: 'part' } })
    expect(sent.statusCode).toBe(200)
    expect(sent.body).not.toContain('https://drive.test/'); expect(sent.body).not.toContain(previewId)
    expect(sent.json().results).toMatchObject([{ ok: true, status: 'sent' }])
    // The vendor gets the drawing and the STEP file as attachments, never a Drive link.
    expect(mailer.sent[0].text).not.toContain('https://drive.test/')
    expect(mailer.sent[0].attachments?.map((file) => file.content)).toEqual([source, source])
    expect(drive.linkShares).toEqual([])
    expect(JSON.stringify(database.getState().emails)).not.toContain('https://drive.test/')
    const state = await app.inject({ method: 'GET', url: '/api/workspace', headers: ppc })
    expect(state.body).not.toContain('driveFileId'); expect(state.body).not.toContain('https://drive.test/'); expect(state.json().emails[0].links).toEqual([])
    const part = state.json().parts[0]; part.ppc.route = 'Unassigned'
    const saved = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', parts: [part], reason: 'Change route for test' } })
    expect(saved.statusCode).toBe(200); expect(saved.body).not.toContain('driveFileId')
    // Drive copies belong to the order's part; the Designer's model part never carries them.
    const designer = await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'designer') })
    expect(designer.body).not.toContain(previewId)
    expect(database.getState().parts[0].drawing?.driveFileId).toBe(previewId)
  })

  it('retains original metadata and custom wording on public round-trips but rejects altered protected fields', async () => {
    const original = structuredClone(record)
    const wording = `Please quote. https://drive.test/${previewId}`
    original.ppc.vendor = { ...original.ppc.vendor as object, rfqBody: wording, rfqSubject: 'Custom subject' }
    const { app, database } = await setup([original]), ppc = await signIn(app, 'ppc')
    const publicPart = (await app.inject({ method: 'GET', url: '/api/workspace', headers: ppc })).json().parts[0]
    expect(publicPart.ppc.vendor.rfqBody).not.toContain('https:')
    publicPart.ppc.vendor.selectedVendorCodes.push('VEN-002')
    const payload = { sheet: 'Quotation', parts: [publicPart], reason: 'Request a second quotation' }
    expect((await app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload })).statusCode).toBe(200)
    const stored = database.getState().parts[0]
    expect(stored.drawing?.driveFileId).toBe(previewId)
    expect((stored.ppc.vendor as { rfqBody: string }).rfqBody).toBe(wording)
    publicPart.revision = stored.revision; publicPart.drawing.id = 'another.pdf'
    expect((await app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload })).statusCode).toBe(403)
    const projection = withoutPdfDownloads({ before: JSON.stringify({ drawing: original.drawing, links: [{ url: 'https://drive.test/source' }] }), html: '<a href="https://drive.test/source">PDF</a>' }, { permissions: ['drawings:read'] } as never)
    expect(JSON.stringify(projection)).not.toContain('driveFileId'); expect(JSON.stringify(projection)).not.toContain(previewId); expect(JSON.stringify(projection)).not.toContain('https://')
  })
})
