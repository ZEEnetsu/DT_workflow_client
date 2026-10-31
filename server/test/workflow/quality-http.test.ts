import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { istDay } from '../../src/modules/notifications/domain/time.js'
import type { PartQuality } from '../../src/modules/workflow/application/quality.js'
import { emptyState, withLockedState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { DomainError } from '../../src/shared/domain/errors.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const storage = vi.hoisted(() => {
  const files = new Map<string, Buffer>()
  let next = 100
  return {
    files,
    putPrivate: vi.fn(async (data: Buffer, group: string, ext: string) => {
      const key = `${group}/00000000-0000-4000-8000-${String(++next).padStart(12, '0')}.${ext}`
      files.set(key, data)
      return key
    }),
    getPrivate: vi.fn(async (key: string) => {
      const data = files.get(key)
      if (!data) throw new Error(`No stored file ${key}`)
      return data
    }),
    deletePrivate: vi.fn(async (key: string) => { files.delete(key) }),
  }
})
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: storage.putPrivate, getPrivate: storage.getPrivate, deletePrivate: storage.deletePrivate }))

const ROLES = ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)])
const GIF = Buffer.from('GIF89a this is not allowed')
const PREVIEW_ID = '00000000-0000-4000-8000-000000000001.png'
const FORBIDDEN_KEYS = /poNumber|price|quotes|emails|driveFileId|assignedMachinist|winningVendorCode|orderRef/i

const drawing = (n: number) => ({ id: `00000000-0000-4000-8000-0000000010${String(n).padStart(2, '0')}.pdf`, name: `drawing-${n}.pdf`, type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: `preview-00000000-0000-4000-8000-0000000020${String(n).padStart(2, '0')}` })
const flow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', rfqSentAt: '2026-10-01T00:00:00Z',
  rfqSentTo: { V1: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '4321.75', expectedDate: '2026-10-20' }], winningVendorCode: 'V1',
  orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', ...extra,
})
const part = (id: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode: partNo.slice(0, 4), kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: `Assembly ${partNo.split('-')[1]}`, priority: 'High', quantity: 1,
  material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', drawnBy: 'Designer', revision: 1, drawing: drawing(id.charCodeAt(0) % 100), ppc: { route: 'Unassigned' }, ...extra,
})
const archivedQuality: PartQuality = {
  revision: 3, reworks: [], issues: [],
  lots: [{ id: 'old-lot', round: 1, source: 'Delivery', qty: 2, vendorCode: 'V1', poNumber: 'PO-26-00003', orderRef: 'PO-26-00003', deliveredAt: '2026-10-05T05:00:00Z', deliveredBy: 'PPC user', finalizedAt: '2026-10-06T05:00:00Z', finalizedBy: 'PPC user',
    verdict: { counts: { ok: 0, rework: 0, reject: 2 }, findings: { reject: { defects: ['Material'], remark: 'Wrong grade', photos: [] } }, at: '2026-10-05T06:00:00Z', by: 'quality user', byId: 'q' } }],
}
/** The tests' today: return and delivery days may not be in the past when set, so the days below are judged from it. */
const TODAY = new Date('2026-10-15T06:00:00Z')
const YEAR = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(TODAY)
const yy = YEAR.slice(-2)
const initial = (): WorkflowState => ({
  ...emptyState(),
  // Three purchase orders were issued this year, so the next one is ...00004.
  poCounter: { year: Number(YEAR), last: 3 },
  machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5071', name: 'Conveyor', status: 'Completed' }, { code: '5072', name: 'Vision cell', status: 'Draft' }],
  vendors: [
    { code: 'V1', name: 'Apex Precision', email: 'quotes@apex.example', phone: '', gstNumber: '', city: 'Pune', address: '' },
    { code: 'V2', name: 'Blueforge', email: 'orders@blueforge.example', phone: '', gstNumber: '', city: 'Chennai', address: '' },
  ],
  parts: [
    part('a', '5069-001-001', { quantity: 3, ppc: { route: 'Vendor', vendor: flow() }, preview: { id: PREVIEW_ID, name: '5069-001-001.png', type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' } }),
    part('b', '5069-002-001'),
    part('c', '5069-002-002', { ppc: { route: 'In-house', material: { supplier: 'Steel Co', price: '500', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: 'Ravi Kumar' } } }),
    part('d', '5069-003-001', { drawing: undefined }),
    part('e', '5069-004-001', { kind: 'STD', drawing: undefined }),
    // Saved before receiving and before inspection tracking: reads see it as Received.
    part('g', '5069-005-001', { ppc: { route: 'Vendor', vendor: flow({ selectedVendorCodes: ['V2'], rfqSentTo: { V2: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V2', price: '90', expectedDate: '' }], winningVendorCode: 'V2', poNumber: 'PO-26-00002', deliveryStatus: 'Delivered' }) } }),
    part('h', '5069-006-001', { quantity: 2, quality: archivedQuality, ppc: {
      route: 'Vendor',
      vendor: { selectedVendorCodes: [], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', orderQty: 2, reorder: { lotIds: ['old-lot'], startedAt: '2026-10-06T05:00:00Z', startedBy: 'PPC user' } },
      vendorHistory: [{ flow: flow({ poNumber: 'PO-26-00003', deliveryStatus: 'Received' }), archivedAt: '2026-10-06T05:00:00Z', archivedBy: 'PPC user', reason: 'Quality reject' }],
    } }),
    part('f', '5071-001-001', { ppc: { route: 'Vendor', vendor: flow({ deliveryStatus: 'Received' }) } }),
    part('x', '5072-001-001', { ppc: { route: 'Vendor', vendor: flow({ deliveryStatus: 'Received' }) } }),
  ],
})

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true }); vi.setSystemTime(TODAY) })
afterEach(() => { vi.useRealTimers() })
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); storage.putPrivate.mockClear(); storage.getPrivate.mockClear(); storage.deletePrivate.mockClear() })

async function setup() {
  storage.files.clear()
  storage.files.set(`attachments/${PREVIEW_ID}`, PNG)
  const database = workflowPool(initial())
  const test = await testApp({ pool: database.pool }); apps.push(test.app)
  const { mailer, drive } = test
  const headers = Object.fromEntries(await Promise.all(ROLES.map(async (role) => [role, await signIn(test.app, role)] as const))) as Record<(typeof ROLES)[number], { cookie: string; origin: string }>
  const app = test.app
  const board = async (role: (typeof ROLES)[number] = 'quality') => app.inject({ method: 'GET', url: '/api/quality/board', headers: headers[role] })
  const boardPart = async (id: string) => (await board()).json().parts.find((item: { id: string }) => item.id === id)
  /** PPC marks part A Received through the sheet, as the browser does. */
  const deliverA = async () => {
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    const a = workspace.parts.find((item: PartRecord) => item.id === 'a')
    a.ppc.vendor.deliveryStatus = 'Received'
    const saved = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: headers.ppc, payload: { sheet: 'PPC', parts: [a], reason: '' } })
    expect(saved.statusCode).toBe(200)
    return saved
  }
  const verdict = async (partId: string, lotId: string, payload: unknown, files: { field: string; name: string; content: Buffer }[] = [], role: (typeof ROLES)[number] = 'quality') => {
    const form = await multipart({ payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }, files)
    return app.inject({ method: 'POST', url: `/api/quality/parts/${partId}/lots/${lotId}/verdict`, payload: form.payload, headers: { ...form.headers, ...headers[role] } })
  }
  const ppcSave = async (id: string, change: (item: Record<string, any>) => void, reason = '') => {
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    const item = workspace.parts.find((entry: PartRecord) => entry.id === id)
    change(item)
    return app.inject({ method: 'POST', url: '/api/parts/batch', headers: headers.ppc, payload: { sheet: 'PPC', parts: [item], reason } })
  }
  const post = async (url: string, payload: unknown, role: (typeof ROLES)[number] = 'ppc') => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown>, headers: headers[role] })
  return { app, database, headers, mailer, drive, board, boardPart, deliverA, verdict, ppcSave, post }
}

function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, found)
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { found.add(key); keysOf(item, found) }
  return found
}
const okVerdict = (qualityRevision: number, ok: number) => ({ qualityRevision, counts: { ok, rework: 0, reject: 0 }, findings: {} })

describe('Quality HTTP API', () => {
  it('enforces permissions on every quality route for all eight roles', async () => {
    const { app, headers, board, verdict } = await setup()
    expect((await app.inject({ method: 'GET', url: '/api/quality/board' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/quality/photos/00000000-0000-4000-8000-000000000999.png' })).statusCode).toBe(401)
    for (const role of ROLES) {
      expect((await board(role)).statusCode, `board as ${role}`).toBe(role === 'quality' ? 200 : 403)
      if (role !== 'quality') expect((await verdict('a', 'lot', okVerdict(0, 1), [], role)).statusCode, `verdict as ${role}`).toBe(403)
      const photo = await app.inject({ method: 'GET', url: '/api/quality/photos/00000000-0000-4000-8000-000000000999.png', headers: headers[role] })
      expect(photo.statusCode, `photo as ${role}`).toBe(role === 'quality' || role === 'ppc' ? 404 : 403)
    }
    expect(storage.putPrivate).not.toHaveBeenCalled()
  })

  it('hands received parts to Quality and shows only whitelisted fields', async () => {
    const { app, database, headers, board, deliverA } = await setup()
    const saved = await deliverA()
    expect(saved.json().parts[0].quality.ledger).toMatchObject({ required: 3, awaiting: 3, shortfall: 0 })
    expect(database.getNotifications()).toMatchObject([{ role: 'quality', type: 'parts-delivered', link: '/quality', machine_code: '5069', dedupe_key: `parts-delivered:5069:${istDay(new Date())}`, body: '1 part (5069-001-001) received today and ready for inspection.' }])

    const response = await board()
    expect(response.statusCode).toBe(200)
    const data = response.json()
    expect(data.machines).toEqual([{ code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BP5069', serialNames: ['1-BP5069'], machineCount: 1 }])
    expect(data.defects).toEqual(['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'])
    // Active machines only, MFG parts with drawings, sorted by machine, assembly and part number.
    expect(data.parts.map((item: { partNo: string; status: string }) => [item.partNo, item.status])).toEqual([
      ['5069-001-001', 'To inspect'], ['5069-002-001', 'Locked'], ['5069-002-002', 'Locked'], ['5069-005-001', 'To inspect'], ['5069-006-001', 'Re-ordered'],
    ])
    const [a, b, c, g, h] = data.parts
    expect(Object.keys(a).sort()).toEqual(['assemblyCode', 'assemblyName', 'drawing', 'hardening', 'id', 'ledger', 'lots', 'machineCode', 'material', 'partName', 'partNo', 'preview', 'priority', 'quantity', 'qualityRevision', 'status', 'surfaceTreatment', 'units', 'vendorName'].sort())
    expect(a).toMatchObject({ assemblyCode: '001', assemblyName: 'Assembly 001', quantity: 3, material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', vendorName: 'Apex Precision', qualityRevision: 1 })
    expect(a.preview).toEqual({ id: PREVIEW_ID, name: '5069-001-001.png', type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' })
    expect(Object.keys(a.drawing).sort()).toEqual(['attachedAt', 'id', 'name', 'type'])
    expect(Object.keys(a.lots[0]).sort()).toEqual(['deliveredAt', 'id', 'qty', 'round', 'source', 'vendorName'])
    expect(a.lots[0]).toMatchObject({ round: 1, source: 'Delivery', qty: 3, vendorName: 'Apex Precision' })
    expect(b.lock).toEqual({ kind: 'not-ordered', label: 'Not ordered yet' })
    expect(c.lock).toEqual({ kind: 'in-house', label: 'In-house · awaiting machining' })
    // Arrival stage for parts still to come; received parts have none.
    expect([a.incoming, b.incoming, c.incoming, g.incoming, h.incoming]).toEqual([undefined, { stage: 'Not planned' }, { stage: 'In-house' }, undefined, { stage: 'Needs vendor' }])
    expect(c.vendorName).toBeUndefined()
    expect(g).toMatchObject({ vendorName: 'Blueforge', lots: [{ source: 'Delivery', qty: 1 }] })
    expect(h).toMatchObject({ vendorName: 'Apex Precision', ledger: { ok: 0, reordered: 2, shortfall: 0 }, lots: [{ verdict: { counts: { ok: 0, rework: 0, reject: 2 }, findings: { reject: { defects: ['Material'], remark: 'Wrong grade', photos: [] } }, by: 'quality user' }, finalizedAt: '2026-10-06T05:00:00Z' }] })
    expect(h.lots[0].verdict.byId).toBeUndefined()

    // Deep key scan: nothing commercial, no machinist, no Drive IDs.
    expect([...keysOf(data)].filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([])
    for (const secret of ['PO-26-0000', '4321.75', 'Ravi Kumar', 'Steel Co', 'quotes@apex', 'preview-0000', 'byId', 'Quality reject']) expect(response.body).not.toContain(secret)

    // The legacy received part got its lot once, recorded as a System event.
    const backfills = database.getEvents().filter((event) => event[4] === 'System')
    expect(backfills).toHaveLength(1)
    expect(JSON.parse(String(backfills[0][6]))).toEqual([{ field: 'Inspection · Lot 1 (Delivery)', before: '', after: '1 pc received before inspection tracking' }])
    await board()
    expect(database.getEvents().filter((event) => event[4] === 'System')).toHaveLength(1)
    // Quality opens the preview through the existing attachment route, but never the PDF.
    const preview = await app.inject({ method: 'GET', url: `/api/attachments/${PREVIEW_ID}`, headers: headers.quality })
    expect(preview.statusCode).toBe(200); expect(preview.headers['content-type']).toBe('image/png')
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${a.drawing.id}`, headers: headers.quality })).statusCode).toBe(403)
  })

  it('records a verdict with photos, audits it, notifies PPC and Assembly, and serves the photos', async () => {
    const { app, database, headers, boardPart, deliverA, verdict } = await setup()
    await deliverA()
    const a = await boardPart('a')
    const lotId = a.lots[0].id
    const payload = {
      qualityRevision: a.qualityRevision, counts: { ok: 1, rework: 1, reject: 1 },
      findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize' }, reject: { defects: ['Damage', 'Surface finish'], remark: 'Cracked flange' } },
    }
    const response = await verdict('a', lotId, payload, [{ field: 'photo:rework', name: 'bore.png', content: PNG }, { field: 'photo:reject', name: 'blob', content: JPEG }])
    expect(response.statusCode).toBe(200)
    const saved = response.json().part
    expect(saved).toMatchObject({ id: 'a', status: 'Awaiting PPC', qualityRevision: 2, ledger: { ok: 1, reworkToConfirm: 1, rejectToConfirm: 1, shortfall: 0 } })
    const view = saved.lots[0].verdict
    expect(view).toMatchObject({ counts: { ok: 1, rework: 1, reject: 1 }, by: 'quality user', findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize' }, reject: { defects: ['Damage', 'Surface finish'], remark: 'Cracked flange' } } })
    expect(Object.keys(view).sort()).toEqual(['at', 'by', 'counts', 'findings'])
    const [reworkPhoto] = view.findings.rework.photos, [rejectPhoto] = view.findings.reject.photos
    expect(Object.keys(reworkPhoto).sort()).toEqual(['attachedAt', 'id', 'name', 'type'])
    expect(reworkPhoto).toMatchObject({ name: 'bore.png', type: 'IMAGE' })
    expect(rejectPhoto).toMatchObject({ name: 'photo-1.jpg', type: 'IMAGE' })
    expect(storage.putPrivate.mock.calls.map((call) => [call[1], call[2]])).toEqual([['attachments', 'png'], ['attachments', 'jpg']])

    // Audit: the same workflow_events insert, role Quality, readable rows.
    const event = database.getEvents().at(-1)!
    expect(event.slice(1, 6)).toEqual(['a', expect.any(String), 'quality user', 'Quality', ''])
    expect(JSON.parse(String(event[6]))[0]).toEqual({ field: 'Inspection · Lot 1 (Delivery)', before: '', after: 'OK 1 · Rework 1 · Reject 1' })
    expect(database.getState().audit[0]).toMatchObject({ role: 'Quality', partId: 'a', actor: 'quality user' })
    const day = istDay(new Date())
    expect(database.getNotifications().map((notice) => [notice.role, notice.type, notice.link, notice.dedupe_key])).toEqual([
      ['quality', 'parts-delivered', '/quality', `parts-delivered:5069:${day}`],
      ['ppc', 'quality-return', '/ppc/quality-returns', `quality-return:5069:${day}`],
      ['assembly', 'parts-approved', '/assembly', `parts-approved:5069:${day}`],
    ])

    // Photos: inline image, private immutable cache, nosniff; Quality and PPC only.
    for (const role of ['quality', 'ppc'] as const) {
      const photo = await app.inject({ method: 'GET', url: `/api/quality/photos/${reworkPhoto.id}`, headers: headers[role] })
      expect(photo.statusCode).toBe(200)
      expect(photo.headers['content-type']).toBe('image/png')
      expect(photo.headers['cache-control']).toBe('private, max-age=31536000, immutable')
      expect(photo.headers['x-content-type-options']).toBe('nosniff')
      expect(photo.rawPayload.equals(PNG)).toBe(true)
    }
    expect((await app.inject({ method: 'GET', url: `/api/quality/photos/${rejectPhoto.id}`, headers: headers.quality })).headers['content-type']).toBe('image/jpeg')
    for (const role of ['developer', 'director', 'designer', 'mechanist', 'assembly', 'electrical'] as const) {
      expect((await app.inject({ method: 'GET', url: `/api/quality/photos/${reworkPhoto.id}`, headers: headers[role] })).statusCode).toBe(403)
    }
    // Only finding photos are served here; the part preview and malformed ids are not.
    for (const id of [PREVIEW_ID, '..%2Fimports%2Fx.png', 'not-a-photo']) expect((await app.inject({ method: 'GET', url: `/api/quality/photos/${id}`, headers: headers.quality })).statusCode).toBe(404)
    // And a finding photo is not served by the drawing attachment route.
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${reworkPhoto.id}`, headers: headers.ppc })).statusCode).toBe(404)

    // PPC sees the ledger; the Designer never sees quality data.
    const ppc = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    expect(ppc.parts.find((item: PartRecord) => item.id === 'a').quality.ledger).toMatchObject({ ok: 1, reworkToConfirm: 1, rejectToConfirm: 1 })
    const designer = await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.designer })
    expect(designer.json().parts.every((item: PartRecord) => !('quality' in item))).toBe(true)
    expect(designer.json().audit.some((item: { role: string }) => item.role === 'Quality')).toBe(false)

    // Editing: a reason is required, OK never decreases, kept photos stay.
    const edit = { ...payload, qualityRevision: 2, counts: { ok: 2, rework: 0, reject: 1 }, findings: { reject: { ...payload.findings.reject, keepPhotoIds: [rejectPhoto.id] } } }
    expect((await verdict('a', lotId, edit)).statusCode).toBe(400)
    expect((await verdict('a', lotId, { ...edit, counts: { ok: 0, rework: 2, reject: 1 }, findings: { ...edit.findings, rework: payload.findings.rework }, reason: 'Recount' })).statusCode).toBe(409)
    const edited = await verdict('a', lotId, { ...edit, reason: 'Rework fixed on the bench' })
    expect(edited.statusCode).toBe(200)
    expect(edited.json().part.lots[0].verdict).toMatchObject({ counts: { ok: 2, rework: 0, reject: 1 }, findings: { reject: { photos: [{ id: rejectPhoto.id }] } } })
    expect(edited.json().part.lots[0].verdict.findings.rework).toBeUndefined()
    expect(database.getState().audit[0]).toMatchObject({ reason: 'Rework fixed on the bench', changes: [
      { field: 'Inspection · Lot 1 (Delivery)', before: 'OK 1 · Rework 1 · Reject 1', after: 'OK 2 · Rework 0 · Reject 1' },
      { field: 'Lot 1 (Delivery) · Rework finding', before: 'Dimension · Bore 0.2 mm oversize · 1 photo', after: '' },
    ] })
    expect(database.getState().audit[0].changes).toHaveLength(2)
    expect((await verdict('a', lotId, { ...edit, reason: 'Stale' })).statusCode).toBe(409)

    // A clean verdict on the only part of assembly 005 finalizes it and tells Assembly it is ready.
    const g = await boardPart('g')
    const clean = await verdict('g', g.lots[0].id, okVerdict(g.qualityRevision, 1))
    expect(clean.statusCode).toBe(200)
    expect(clean.json().part).toMatchObject({ status: 'Approved', lots: [{ finalizedAt: expect.any(String) }] })
    expect(database.getNotifications().filter((notice) => notice.type === 'assembly-ready')).toMatchObject([{ role: 'assembly', link: '/assembly', dedupe_key: `assembly-ready:5069:005:${day}` }])
    expect((await verdict('g', g.lots[0].id, { ...okVerdict(clean.json().part.qualityRevision, 1), reason: 'Again' })).statusCode).toBe(409)
  })

  it('rejects invalid inspections before storing any photo', async () => {
    const { app, headers, boardPart, deliverA, verdict } = await setup()
    await deliverA()
    const a = await boardPart('a')
    const lotId = a.lots[0].id
    const reject = { qualityRevision: a.qualityRevision, counts: { ok: 2, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked' } } }
    const expectError = async (response: Awaited<ReturnType<typeof verdict>>, status: number, message: RegExp) => {
      expect(response.statusCode).toBe(status)
      expect(response.json().error).toMatch(message)
    }
    await expectError(await verdict('a', lotId, okVerdict(a.qualityRevision, 2)), 400, /add up to the 3 pcs/)
    await expectError(await verdict('a', lotId, { ...reject, findings: {} }), 400, /Reject pieces need/)
    await expectError(await verdict('a', lotId, { ...reject, findings: { reject: { defects: ['Rust'], remark: 'x' } } }), 400, /Invalid inspection/)
    await expectError(await verdict('a', lotId, { ...reject, findings: { reject: { defects: ['Damage', 'Damage'], remark: 'x' } } }), 400, /different defect/)
    await expectError(await verdict('a', lotId, { ...reject, findings: { reject: { defects: ['Damage'], remark: '' } } }), 400, /remark/)
    await expectError(await verdict('a', lotId, { ...reject, approvedBy: 'someone' }), 400, /Invalid inspection/)
    await expectError(await verdict('a', lotId, { ...reject, findings: { reject: { ...reject.findings.reject, photos: [] } } }), 400, /Invalid inspection/)
    await expectError(await verdict('a', lotId, { ...reject, counts: { ok: 2.5, rework: 0, reject: 0.5 } }), 400, /Invalid inspection/)
    await expectError(await verdict('a', lotId, '{not json'), 400, /not valid JSON/)
    await expectError(await verdict('a', lotId, reject, [{ field: 'photo:reject', name: 'defect.gif', content: GIF }]), 400, /PNG or JPEG/)
    await expectError(await verdict('a', lotId, reject, [{ field: 'photo:other', name: 'a.png', content: PNG }]), 400, /photo:rework/)
    await expectError(await verdict('a', lotId, reject, [{ field: 'photo:rework', name: 'a.png', content: PNG }]), 400, /Rework photos need a Rework finding/)
    await expectError(await verdict('a', lotId, reject, Array.from({ length: 7 }, (_, index) => ({ field: 'photo:reject', name: `${index}.png`, content: PNG }))), 400, /at most 6 photos/)
    await expectError(await verdict('a', lotId, { ...reject, qualityRevision: 0 }), 409, /changed after you opened it/)
    await expectError(await verdict('a', 'unknown-lot', reject), 404, /lot not found/)
    await expectError(await verdict('d', lotId, reject), 404, /Part not found/)
    const missing = await multipart({}, [{ field: 'photo:reject', name: 'a.png', content: PNG }])
    await expectError(await app.inject({ method: 'POST', url: `/api/quality/parts/a/lots/${lotId}/verdict`, payload: missing.payload, headers: { ...missing.headers, ...headers.quality } }), 400, /payload is missing/)
    await expectError(await app.inject({ method: 'POST', url: `/api/quality/parts/a/lots/${lotId}/verdict`, payload: reject, headers: headers.quality }), 400, /multipart/)
    expect(storage.putPrivate).not.toHaveBeenCalled()
    expect((await boardPart('a')).lots[0].verdict).toBeUndefined()
  })

  it('keeps quality records safe through PPC sheet saves', async () => {
    const { database, boardPart, deliverA, verdict, ppcSave } = await setup()
    await deliverA()
    // Undoing Received before inspection withdraws the lot; after inspection it is refused.
    const undone = await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Ordered' }, 'Marked by mistake')
    expect(undone.statusCode).toBe(200)
    expect((await boardPart('a'))).toMatchObject({ status: 'Locked', lock: { kind: 'awaiting-delivery' }, lots: [] })
    // Nothing was inspected, so the PPC sheet gets no ledger and shows the part as not inspected yet.
    expect(undone.json().parts[0].quality).toMatchObject({ lots: [{ voidedBy: 'ppc user' }] })
    expect(undone.json().parts[0].quality.ledger).toBeUndefined()
    expect(database.getState().parts.find((item) => item.id === 'a')?.quality?.lots[0]).toMatchObject({ voidedBy: 'ppc user', voidReason: 'Marked by mistake' })
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Received' })).statusCode).toBe(200)
    const a = await boardPart('a')
    expect((await verdict('a', a.lots[0].id, okVerdict(a.qualityRevision, 3))).statusCode).toBe(200)
    const reversed = await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Ordered' }, 'Wrong status')
    expect(reversed.statusCode).toBe(409); expect(reversed.json().error).toMatch(/already inspected these pieces/)
    const rerouted = await ppcSave('a', (item) => { item.ppc = { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } } }, 'Make it in-house')
    expect(rerouted.statusCode).toBe(409); expect(rerouted.json().error).toMatch(/inspection records/)

    // Archived orders survive a PPC save; client copies of server-owned fields are ignored or refused.
    const history = database.getState().parts.find((item) => item.id === 'h')!.ppc.vendorHistory
    const saved = await ppcSave('h', (item) => { item.ppc.vendor.selectedVendorCodes = ['V2']; item.ppc.vendorHistory = [] })
    expect(saved.statusCode).toBe(200)
    const stored = database.getState().parts.find((item) => item.id === 'h')!
    expect(stored.ppc.vendorHistory).toEqual(history)
    expect(stored.ppc.vendor).toMatchObject({ selectedVendorCodes: ['V2'], orderQty: 2, reorder: { lotIds: ['old-lot'] } })
    expect(stored.quality).toEqual(archivedQuality)
    expect(saved.json().parts[0].quality.ledger).toMatchObject({ reordered: 2, shortfall: 0 })
    const forged = await ppcSave('h', (item) => { item.ppc.vendor.orderQty = 5 })
    expect(forged.statusCode).toBe(403); expect(forged.json().error).toMatch(/orderQty is set only by Quality returns/)
    const dropped = await ppcSave('h', (item) => { delete item.ppc.vendor.reorder })
    expect(dropped.statusCode).toBe(403)
  })

  it('updates the parts-delivered notice when PPC withdraws a delivery, and closes it with the last one', async () => {
    const { board, database, deliverA, ppcSave } = await setup()
    await deliverA()
    // Part G was received before inspection tracking; the board gives it a lot today.
    await board()
    const delivered = () => database.getNotifications().filter((notice) => notice.type === 'parts-delivered').map((notice) => [notice.body, !!notice.resolved_at])
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Ordered' }, 'Marked by mistake')).statusCode).toBe(200)
    expect(delivered()).toEqual([['1 part (5069-005-001) received today and ready for inspection.', false]])
    expect((await ppcSave('g', (item) => { item.ppc.vendor.deliveryStatus = 'Ordered' }, 'Not here yet')).statusCode).toBe(200)
    expect(delivered()).toEqual([['1 part (5069-005-001) received today and ready for inspection.', true]])
    await deliverA()
    expect(delivered()).toEqual([
      ['1 part (5069-005-001) received today and ready for inspection.', true],
      ['1 part (5069-001-001) received today and ready for inspection.', false],
    ])
  })

  it('keeps a remark link Quality only saw withheld when the verdict is edited', async () => {
    const { database, boardPart, deliverA, verdict } = await setup()
    await deliverA()
    const a = await boardPart('a')
    const lotId = a.lots[0].id
    const remark = 'Burr on bore, see https://intranet.example/spec/123 sec 4'
    const counts = { ok: 2, rework: 1, reject: 0 }
    const first = await verdict('a', lotId, { qualityRevision: a.qualityRevision, counts, findings: { rework: { defects: ['Dimension'], remark } } })
    expect(first.statusCode).toBe(200)
    const shown = first.json().part.lots[0].verdict.findings.rework.remark
    expect(shown).toBe('Burr on bore, see [File link withheld] sec 4')
    expect((await boardPart('a')).lots[0].verdict.findings.rework.remark).toBe(shown)
    const stored = () => database.getState().parts.find((item) => item.id === 'a')!.quality!.lots[0].verdict!.findings.rework!
    const edit = (defects: string[], text: string, reason: string) => verdict('a', lotId, { qualityRevision: 2, counts, findings: { rework: { defects, remark: text, keepPhotoIds: [] } }, reason })

    // Sent back exactly as shown with nothing changed: no new revision and no audit entry.
    const events = database.getEvents().length
    const same = await edit(['Dimension'], shown, 'Checked again')
    expect(same.statusCode).toBe(200)
    expect(same.json().part.qualityRevision).toBe(2)
    expect(database.getEvents()).toHaveLength(events)
    // Only a defect changed: the stored remark keeps its link, in the record and in the audit.
    const edited = await edit(['Dimension', 'Surface finish'], shown, 'Also rough')
    expect(edited.statusCode).toBe(200)
    expect(stored()).toMatchObject({ defects: ['Dimension', 'Surface finish'], remark })
    expect(database.getState().audit[0].changes).toEqual([
      { field: 'Inspection · Lot 1 (Delivery)', before: 'OK 2 · Rework 1 · Reject 0', after: 'OK 2 · Rework 1 · Reject 0' },
      { field: 'Lot 1 (Delivery) · Rework finding', before: `Dimension · ${remark}`, after: `Dimension, Surface finish · ${remark}` },
    ])
    // A remark the inspector rewrote replaces the stored one.
    expect((await verdict('a', lotId, { qualityRevision: 3, counts, findings: { rework: { defects: ['Dimension'], remark: 'Burr removed on the bench', keepPhotoIds: [] } }, reason: 'Bench fix' })).statusCode).toBe(200)
    expect(stored().remark).toBe('Burr removed on the bench')
  })

  it('stores photos without holding the workflow lock and removes them when the verdict is not saved', async () => {
    const { database, boardPart, deliverA, verdict } = await setup()
    await deliverA()
    const a = await boardPart('a')
    const lotId = a.lots[0].id
    const payload = { qualityRevision: a.qualityRevision, counts: { ok: 2, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Bore oversize' } } }
    const photos = [{ field: 'photo:rework', name: 'one.png', content: PNG }, { field: 'photo:rework', name: 'two.jpg', content: JPEG }]
    const store = storage.putPrivate.getMockImplementation()!
    const photoKeys = () => [...storage.files.keys()].filter((key) => !key.endsWith(PREVIEW_ID))

    // The second upload fails: the first photo is removed again and nothing is recorded.
    storage.putPrivate.mockImplementationOnce(store).mockImplementationOnce(async () => { throw new DomainError('upstream', 'Storage is down.') })
    expect((await verdict('a', lotId, payload, photos)).statusCode).toBe(502)
    expect(storage.deletePrivate).toHaveBeenCalledTimes(1)
    expect(photoKeys()).toEqual([])

    // Other writes go ahead during an upload. The part changes meanwhile, so the save is refused and both photos removed.
    let lockFree: boolean | undefined
    storage.putPrivate.mockImplementationOnce(async (...args) => {
      lockFree = await Promise.race([
        withLockedState(database.pool, async (state) => ({ state, result: true })),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 200)),
      ])
      const state = database.getState()
      database.setState({ ...state, parts: state.parts.map((item) => item.id === 'a' ? { ...item, quality: { ...item.quality!, revision: item.quality!.revision + 1 } } : item) })
      return store(...args)
    })
    const stale = await verdict('a', lotId, payload, photos)
    expect(lockFree).toBe(true)
    expect(stale.statusCode).toBe(409)
    expect(stale.json().error).toMatch(/changed after you opened it/)
    expect(storage.deletePrivate).toHaveBeenCalledTimes(3)
    expect(photoKeys()).toEqual([])
    expect(database.getState().parts.find((item) => item.id === 'a')!.quality!.lots[0].verdict).toBeUndefined()
    expect(database.getEvents().some((event) => event[4] === 'Quality')).toBe(false)
  })
})

describe('PPC quality returns over HTTP', () => {
  const A_DRAWING = initial().parts[0].drawing!.id
  const confirmUrl = (partId: string, lotId: string) => `/api/quality/parts/${partId}/lots/${lotId}/confirm`
  const statusUrl = (partId: string, reworkId: string) => `/api/quality/parts/${partId}/reworks/${reworkId}/status`
  const datesUrl = (partId: string, reworkId: string) => `/api/quality/parts/${partId}/reworks/${reworkId}/dates`
  const reorderUrl = (partId: string) => `/api/quality/parts/${partId}/reorder`
  const lastChanges = (database: ReturnType<typeof workflowPool>) => JSON.parse(String(database.getEvents().at(-1)![6]))
  const partOf = (database: ReturnType<typeof workflowPool>, id: string) => database.getState().parts.find((item) => item.id === id)!

  it('lets only PPC confirm returns, move reworks and start re-orders', async () => {
    const { app, headers, post } = await setup()
    const calls = [
      [confirmUrl('a', 'missing-lot'), { qualityRevision: 0 }, 404],
      [statusUrl('a', 'missing-rework'), { qualityRevision: 0, status: 'Received' }, 404],
      [datesUrl('a', 'missing-rework'), { qualityRevision: 0, revisedDate: '2026-11-08' }, 404],
      [reorderUrl('a'), { qualityRevision: 0, revision: 1 }, 409],
    ] as const
    for (const [url, payload, ppcStatus] of calls) {
      expect((await app.inject({ method: 'POST', url, payload })).statusCode, `${url} signed out`).toBe(401)
      for (const role of ROLES) {
        expect((await post(url, payload, role)).statusCode, `${url} as ${role}`).toBe(role === 'ppc' ? ppcStatus : 403)
      }
    }
    // Strict bodies.
    expect((await post(confirmUrl('a', 'missing-lot'), { qualityRevision: 0, approve: true })).statusCode).toBe(400)
    expect((await post(confirmUrl('a', 'missing-lot'), {})).statusCode).toBe(400)
    expect((await post(statusUrl('a', 'missing-rework'), { qualityRevision: 0, status: 'Lost' })).json().error).toMatch(/Invalid rework status/)
    expect((await post(datesUrl('a', 'missing-rework'), { qualityRevision: 0, revisedDate: 'soon' })).json().error).toBe('Revised date must be a real date.')
    expect((await post(datesUrl('a', 'missing-rework'), { qualityRevision: 0, revisedDate: '2026-11-08', note: 'x' })).statusCode).toBe(400)
    expect((await post(reorderUrl('a'), { qualityRevision: 0 })).statusCode).toBe(400)
    // Only parts on the PPC sheet, on active projects.
    expect((await post(reorderUrl('d'), { qualityRevision: 0, revision: 1 })).statusCode).toBe(404)
    expect((await post(reorderUrl('e'), { qualityRevision: 0, revision: 1 })).statusCode).toBe(404)
    expect((await post(reorderUrl('f'), { qualityRevision: 0, revision: 1 })).json().error).toMatch(/is completed, so its parts can no longer be followed up/)
    // Part G was received before inspection tracking and has no lot yet: its pieces are not missing.
    expect((await post(reorderUrl('g'), { qualityRevision: 0, revision: 1 })).json().error).toMatch(/Nothing is waiting/)
    // Part H waits on its unsent replacement order; there is nothing more to re-order.
    expect((await post(reorderUrl('h'), { qualityRevision: 3, revision: 1 })).json().error).toMatch(/Nothing is waiting/)
  })

  it('confirms rework back to the same vendor and PO without any email, and tracks it until Quality gets the pieces back', async () => {
    const { app, database, headers, mailer, drive, boardPart, deliverA, verdict, post } = await setup()
    await deliverA()
    const lotId = (await boardPart('a')).lots[0].id
    const rework = { qualityRevision: 1, counts: { ok: 1, rework: 2, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize' } } }
    expect((await verdict('a', lotId, rework)).statusCode).toBe(200)
    const day = istDay(new Date())
    const returnsNotice = () => database.getNotifications().filter((notice) => notice.type === 'quality-return').map((notice) => [notice.dedupe_key, !!notice.resolved_at])
    expect(returnsNotice()).toEqual([[`quality-return:5069:${day}`, false]])

    // Quality's revision guards the confirmation; rework needs the day it is expected back.
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 1, expectedDate: '2026-11-05' })).json().error).toMatch(/changed after you opened it/)
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 2 })).json().error).toMatch(/expected back/)
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 2, expectedDate: '5 Nov' })).json().error).toBe('Expected return date must be a real date.')
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 2, expectedDate: '2020-01-01' })).json().error).toBe('Expected return date cannot be in the past.')
    const confirmed = await post(confirmUrl('a', lotId), { qualityRevision: 2, expectedDate: '2026-11-05' })
    expect(confirmed.statusCode).toBe(200)
    const part = confirmed.json().part
    // The order itself is untouched: the rework goes back on the same PO.
    expect(part).toMatchObject({ id: 'a', revision: 2, ppc: { route: 'Vendor', vendor: { poNumber: 'PO-26-00001', winningVendorCode: 'V1', deliveryStatus: 'Received' } }, quality: { revision: 3, ledger: { required: 3, ok: 1, atVendor: 2, reworkToConfirm: 0, rejectToConfirm: 0, reordered: 0, shortfall: 0 } } })
    expect(part.ppc.vendor.orderQty).toBeUndefined()
    expect(part.ppc.vendorHistory).toBeUndefined()
    expect(part.quality.lots[0]).toMatchObject({ finalizedBy: 'ppc user', finalizedAt: expect.any(String), verdict: { counts: { ok: 1, rework: 2, reject: 0 } } })
    expect(part.quality.reworks).toEqual([{ id: expect.any(String), lotId, qty: 2, vendorCode: 'V1', poNumber: 'PO-26-00001', status: 'At vendor', statusAt: expect.any(String), expectedDate: '2026-11-05', confirmedAt: expect.any(String), confirmedBy: 'ppc user' }])
    // The response is the part exactly as the PPC workspace lists it.
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    expect(workspace.parts.find((item: PartRecord) => item.id === 'a')).toEqual(part)
    expect(workspace.audit[0]).toMatchObject({ role: 'PPC', partId: 'a', actor: 'ppc user', changes: [{ field: 'Quality return', before: 'Rework 2 (Round 1)', after: '2 at vendor for rework · expected back 5 Nov' }] })
    // No email of any kind, and the same audited insert as every workflow change.
    expect(mailer.sent).toEqual([])
    expect(drive.shares).toEqual([])
    expect(database.getState().emails).toEqual([])
    expect(database.getEvents().at(-1)!.slice(1, 6)).toEqual(['a', expect.any(String), 'ppc user', 'PPC', ''])
    // Nothing is left to confirm on the machine, so the notice closes.
    expect(returnsNotice()).toEqual([[`quality-return:5069:${day}`, true]])
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 3, expectedDate: '2026-11-05' })).json().error).toMatch(/already confirmed/)
    expect(await boardPart('a')).toMatchObject({ status: 'In rework', ledger: { atVendor: 2 } })

    const reworkId = part.quality.reworks[0].id
    let revision = 3
    // The vendor warns of a delay: a first revised day needs no reason, changing it needs one.
    const revised = await post(datesUrl('a', reworkId), { qualityRevision: revision, revisedDate: '2026-11-08' })
    expect(revised.statusCode).toBe(200)
    expect(revised.json().part.quality.reworks[0]).toMatchObject({ status: 'At vendor', expectedDate: '2026-11-05', revisedDate: '2026-11-08' })
    expect(database.getState().audit[0]).toMatchObject({ role: 'PPC', reason: '', changes: [{ field: 'Rework · 2 pcs · Revised date', before: '', after: '2026-11-08' }] })
    revision = revised.json().part.quality.revision
    expect((await post(datesUrl('a', reworkId), { qualityRevision: revision, revisedDate: '2026-11-10' })).json().error).toMatch(/Enter a reason/)
    expect((await post(datesUrl('a', reworkId), { qualityRevision: revision - 1, revisedDate: '2026-11-10', reason: 'Late' })).statusCode).toBe(409)
    const later = await post(datesUrl('a', reworkId), { qualityRevision: revision, revisedDate: '2026-11-10', reason: 'Heat treatment queue' })
    expect(later.json().part.quality.reworks[0]).toMatchObject({ expectedDate: '2026-11-05', revisedDate: '2026-11-10' })
    expect(database.getState().audit[0]).toMatchObject({ reason: 'Heat treatment queue', changes: [{ field: 'Rework · 2 pcs · Revised date', before: '2026-11-08', after: '2026-11-10' }] })
    revision = later.json().part.quality.revision
    // The same day again changes nothing.
    expect((await post(datesUrl('a', reworkId), { qualityRevision: revision, revisedDate: '2026-11-10' })).json().part.quality.revision).toBe(revision)

    const move = async (status: string, reason?: string, expected = 200) => {
      const response = await post(statusUrl('a', reworkId), { qualityRevision: revision, status, ...(reason === undefined ? {} : { reason }) })
      expect(response.statusCode, `${status}: ${response.body}`).toBe(expected)
      if (expected === 200) revision = response.json().part.quality.revision
      return response
    }
    // Delayed is worked out from the due day, never set; In transit is gone.
    expect((await move('Delayed', undefined, 400)).json().error).toMatch(/Invalid rework status/)
    expect((await move('In transit', undefined, 400)).json().error).toMatch(/Invalid rework status/)
    expect((await move('At vendor', undefined, 400)).json().error).toMatch(/already At vendor/)
    expect((await post(statusUrl('a', reworkId), { qualityRevision: revision - 1, status: 'Received' })).statusCode).toBe(409)

    // Received hands the pieces to Quality as a new lot on the same vendor and PO, dated with the India day, and tells Quality.
    const delivered = (await move('Received')).json().part
    const returned = delivered.quality.lots[1]
    expect(returned).toMatchObject({ round: 2, source: 'Rework return', qty: 2, vendorCode: 'V1', poNumber: 'PO-26-00001', reworkId, deliveredBy: 'ppc user' })
    expect(delivered.quality.reworks[0]).toMatchObject({ status: 'Received', receivedDate: istDay(new Date()), returnLotId: returned.id })
    expect(delivered.quality.ledger).toMatchObject({ ok: 1, awaiting: 2, atVendor: 0, shortfall: 0 })
    const deliveredNotice = () => database.getNotifications().filter((notice) => notice.type === 'parts-delivered').map((notice) => [notice.body, !!notice.resolved_at])
    // Part G got its legacy lot today when the board first loaded, so it is listed too.
    expect(deliveredNotice()).toEqual([['2 parts (5069-001-001, 5069-005-001) received today and ready for inspection.', false]])
    expect(await boardPart('a')).toMatchObject({ status: 'To inspect', lots: [{ round: 1, source: 'Delivery' }, { id: returned.id, round: 2, source: 'Rework return', qty: 2, vendorName: 'Apex Precision' }] })
    // Once the pieces are back their dates are final.
    expect((await post(datesUrl('a', reworkId), { qualityRevision: revision, revisedDate: '2026-11-12', reason: 'Late' })).json().error).toMatch(/dates are final/)

    // Withdrawn before inspection: moving back needs a reason, voids the lot and clears the received day.
    expect((await move('At vendor', undefined, 400)).json().error).toMatch(/Enter a reason/)
    expect((await move('At vendor', '   ', 400)).json().error).toMatch(/Enter a reason/)
    expect((await move('At vendor', 'x', 400)).json().error).toBe('Write a short reason in words (at least 4 characters).')
    const withdrawn = (await move('At vendor', 'Vendor recalled them')).json().part
    expect(database.getState().audit[0]).toMatchObject({ role: 'PPC', reason: 'Vendor recalled them', changes: [{ field: 'Rework · 2 pcs', before: 'Received', after: 'At vendor' }] })
    expect(withdrawn.quality.lots[1]).toMatchObject({ id: returned.id, voidedBy: 'ppc user', voidReason: 'Vendor recalled them' })
    expect(withdrawn.quality.reworks[0].returnLotId).toBeUndefined()
    expect(withdrawn.quality.reworks[0].receivedDate).toBeUndefined()
    expect((await boardPart('a')).lots.map((lot: { round: number }) => lot.round)).toEqual([1])

    // Once Quality inspected the returned pieces, the receipt cannot be undone.
    const again = (await move('Received')).json().part.quality.lots.at(-1)
    expect(again).toMatchObject({ round: 2, source: 'Rework return', qty: 2 })
    const inspected = await verdict('a', again.id, okVerdict(revision, 2))
    expect(inspected.statusCode).toBe(200)
    expect(inspected.json().part).toMatchObject({ status: 'Approved', ledger: { ok: 3, shortfall: 0 } })
    revision = inspected.json().part.qualityRevision
    expect((await move('At vendor', 'Paperwork late', 409)).json().error).toMatch(/already inspected the returned pieces/)
    expect(mailer.sent).toEqual([])
  })

  it('confirms a reject: archives the received order, puts the part back on Get quotation for the rejected pieces, and orders them under a new PO', async () => {
    const { app, database, headers, mailer, boardPart, deliverA, verdict, ppcSave, post } = await setup()
    storage.files.set(`attachments/${A_DRAWING}`, Buffer.from('%PDF-1.4 drawing'))
    await deliverA()
    const lotId = (await boardPart('a')).lots[0].id
    expect((await verdict('a', lotId, { qualityRevision: 1, counts: { ok: 2, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked flange' } } })).statusCode).toBe(200)
    const confirmed = await post(confirmUrl('a', lotId), { qualityRevision: 2 })
    expect(confirmed.statusCode).toBe(200)
    const part = confirmed.json().part
    // A fresh order cycle for the one rejected piece: no vendors yet, so Get quotation lists it as needing vendors.
    expect(part.revision).toBe(3)
    expect(part.ppc.vendor).toEqual({
      selectedVendorCodes: [], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered',
      orderQty: 1, reorder: { lotIds: [lotId], startedAt: expect.any(String), startedBy: 'ppc user' },
    })
    // The received order is kept, with the quantity it covered.
    expect(part.ppc.vendorHistory).toEqual([{ flow: { ...flow({ deliveryStatus: 'Received' }), receivedDate: istDay(new Date()), orderQty: 3 }, archivedAt: expect.any(String), archivedBy: 'ppc user', reason: 'Quality reject' }])
    expect(part.quality.ledger).toEqual({ required: 3, ok: 2, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 1, originalPending: 0, shortfall: 0 })
    expect(part.quality.reworks).toEqual([])
    expect(lastChanges(database)).toEqual([
      { field: 'Quality return', before: 'Reject 1 (Round 1)', after: '1 re-ordered' },
      { field: 'Purchase order', before: 'PO-26-00001 · Received', after: 'Archived (Quality reject) · new order cycle' },
      { field: 'Order quantity', before: '3', after: '1' },
    ])
    expect(mailer.sent).toEqual([])
    expect(await boardPart('a')).toMatchObject({ status: 'Re-ordered', ledger: { reordered: 1 } })

    // The PPC workspace carries everything the returns page and the sheet need.
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    const listed = workspace.parts.find((item: PartRecord) => item.id === 'a')
    expect(listed).toEqual(part)
    expect(listed.quality.lots[0]).toMatchObject({ vendorCode: 'V1', poNumber: 'PO-26-00001', orderRef: 'PO-26-00001', finalizedBy: 'ppc user', verdict: { by: 'quality user', findings: { reject: { defects: ['Damage'], remark: 'Cracked flange', photos: [] } } } })
    // Parts without quality records carry no ledger.
    expect(workspace.parts.find((item: PartRecord) => item.id === 'b').quality).toBeUndefined()
    expect(workspace.parts.find((item: PartRecord) => item.id === 'h').quality.ledger).toMatchObject({ reordered: 2, shortfall: 0 })
    // A sheet opened before the confirmation is stale: the re-order reset the vendor flow.
    const stale = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: headers.ppc, payload: { sheet: 'PPC', parts: [{ ...listed, revision: 2 }], reason: '' } })
    expect(stale.statusCode).toBe(409)

    // PPC plans the re-order as a direct order; the sheet save keeps the archived order and the re-order fields.
    const history = partOf(database, 'a').ppc.vendorHistory
    const quality = partOf(database, 'a').quality
    const planned = await ppcSave('a', (item) => { item.ppc.vendor = { ...item.ppc.vendor, sourcing: 'Direct', selectedVendorCodes: ['V2'], quotes: [{ vendorCode: 'V2', price: '250', expectedDate: '2026-11-20' }] }; item.ppc.vendorHistory = [] })
    expect(planned.statusCode).toBe(200)
    expect(partOf(database, 'a').ppc.vendorHistory).toEqual(history)
    expect(partOf(database, 'a').ppc.vendor).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'V2', orderQty: 1, reorder: { lotIds: [lotId] } })
    expect(partOf(database, 'a').quality).toEqual(quality)

    // The purchase order asks for the rejected piece only, under a new number.
    const order = await app.inject({ method: 'POST', url: '/api/mail/order', headers: headers.ppc, payload: { partId: 'a' } })
    expect(order.statusCode).toBe(200)
    expect(order.json().poNumber).toBe(`PO-${yy}-00004`)
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0].subject).toContain(`PO-${yy}-00004`)
    expect(mailer.sent[0].text).toContain('Quantity: 1')
    expect(mailer.sent[0].text).not.toContain('Quantity: 3')
    expect(database.getState().emails[0]).toMatchObject({ kind: 'ORDER', poNumber: `PO-${yy}-00004`, vendorCode: 'V2', lines: [{ partId: 'a', quantity: 1, price: '250' }], orderTotal: 250 })
    expect(partOf(database, 'a').ppc.vendor).toMatchObject({ poNumber: `PO-${yy}-00004`, deliveryStatus: 'Ordered', orderQty: 1 })

    // Received: Quality gets a Replacement lot of one piece.
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Received' })).statusCode).toBe(200)
    expect(await boardPart('a')).toMatchObject({ status: 'To inspect', vendorName: 'Blueforge', lots: [{ round: 1, source: 'Delivery', qty: 3 }, { round: 2, source: 'Replacement', qty: 1, vendorName: 'Blueforge' }] })

    // Both orders stay in the vendors' histories.
    const profile = async (code: string) => ((await app.inject({ method: 'GET', url: `/api/vendors/${code}/profile`, headers: headers.ppc })).json().parts as { partId: string }[]).filter((row) => row.partId === 'a')
    expect(await profile('V1')).toEqual([expect.objectContaining({ key: 'a:PO-26-00001', quantity: 3, winner: true, poNumber: 'PO-26-00001', deliveryStage: 'Received', archived: true, archiveReason: 'Quality reject' })])
    const current = await profile('V2')
    expect(current).toEqual([expect.objectContaining({ key: `a:PO-${yy}-00004`, quantity: 1, winner: true, poNumber: `PO-${yy}-00004`, deliveryStage: 'Received', sourcing: 'Direct' })])
    expect(current[0]).not.toHaveProperty('archived')
  })

  it('queues rejects while the replacement is out, and re-orders the backlog once it is received', async () => {
    const { app, database, headers, mailer, boardPart, deliverA, verdict, ppcSave, post } = await setup()
    storage.files.set(`attachments/${A_DRAWING}`, Buffer.from('%PDF-1.4 drawing'))
    await deliverA()
    const lot1 = (await boardPart('a')).lots[0].id
    const split = { qualityRevision: 1, counts: { ok: 1, rework: 1, reject: 1 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize' }, reject: { defects: ['Damage'], remark: 'Cracked' } } }
    expect((await verdict('a', lot1, split)).statusCode).toBe(200)
    const confirmed = (await post(confirmUrl('a', lot1), { qualityRevision: 2, expectedDate: '2026-11-05' })).json().part
    expect(lastChanges(database)[0]).toEqual({ field: 'Quality return', before: 'Rework 1 · Reject 1 (Round 1)', after: '1 at vendor for rework · expected back 5 Nov · 1 re-ordered' })
    expect(confirmed.quality.ledger).toMatchObject({ ok: 1, atVendor: 1, reordered: 1, shortfall: 0 })
    const reworkId = confirmed.quality.reworks[0].id

    // The replacement is ordered directly from V2 and is on its way; the vendor warned it will be late.
    expect((await ppcSave('a', (item) => { item.ppc.vendor = { ...item.ppc.vendor, sourcing: 'Direct', selectedVendorCodes: ['V2'], quotes: [{ vendorCode: 'V2', price: '250', expectedDate: '2026-11-20' }] } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'POST', url: '/api/mail/order', headers: headers.ppc, payload: { partId: 'a' } })).json().poNumber).toBe(`PO-${yy}-00004`)
    expect((await ppcSave('a', (item) => { item.ppc.vendor.revisedDate = '2026-11-25' })).statusCode).toBe(200)
    // Nothing waits yet, and the open order blocks a re-order anyway.
    let current = partOf(database, 'a')
    expect((await post(reorderUrl('a'), { qualityRevision: current.quality!.revision, revision: current.revision })).json().error).toMatch(/Nothing is waiting/)

    // The rework comes back and is rejected: it waits in the backlog, the replacement order is left alone.
    const back = (await post(statusUrl('a', reworkId), { qualityRevision: current.quality!.revision, status: 'Received' })).json().part
    const returnLot = back.quality.lots.at(-1)
    expect(returnLot).toMatchObject({ source: 'Rework return', qty: 1, poNumber: 'PO-26-00001' })
    const rejected = await verdict('a', returnLot.id, { qualityRevision: back.quality.revision, counts: { ok: 0, rework: 0, reject: 1 }, findings: { reject: { defects: ['Dimension'], remark: 'Still oversize' } } })
    expect(rejected.statusCode).toBe(200)
    const queued = await post(confirmUrl('a', returnLot.id), { qualityRevision: rejected.json().part.qualityRevision })
    expect(queued.statusCode).toBe(200)
    expect(queued.json().part).toMatchObject({ revision: back.revision, ppc: { vendor: { poNumber: `PO-${yy}-00004`, deliveryStatus: 'Ordered', revisedDate: '2026-11-25', orderQty: 1 } }, quality: { reorderBacklog: { qty: 1, lotIds: [returnLot.id] }, ledger: { ok: 1, reordered: 2, shortfall: 0 } } })
    expect(lastChanges(database)).toEqual([
      { field: 'Quality return', before: 'Reject 1 (Round 2)', after: '1 waiting to re-order' },
      { field: 'Re-order backlog', before: '', after: '1 pc' },
    ])
    current = partOf(database, 'a')
    expect((await post(reorderUrl('a'), { qualityRevision: current.quality!.revision, revision: current.revision })).json().error).toMatch(/Wait until the current order is received/)

    // The replacement arrives and passes; the backlog is all that is left.
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Received' })).statusCode).toBe(200)
    const replacement = await boardPart('a')
    const replacementLot = replacement.lots.at(-1)
    expect(replacementLot).toMatchObject({ source: 'Replacement', qty: 1 })
    expect((await verdict('a', replacementLot.id, okVerdict(replacement.qualityRevision, 1))).statusCode).toBe(200)
    expect(await boardPart('a')).toMatchObject({ status: 'Re-ordered', ledger: { ok: 2, reordered: 1, shortfall: 0 } })

    current = partOf(database, 'a')
    const ids = { qualityRevision: current.quality!.revision, revision: current.revision! }
    expect((await post(reorderUrl('a'), { ...ids, revision: ids.revision - 1 })).json().error).toMatch(/changed after you opened it/)
    expect((await post(reorderUrl('a'), { ...ids, qualityRevision: ids.qualityRevision - 1 })).json().error).toMatch(/changed after you opened it/)
    expect((await post(reorderUrl('a'), ids, 'quality')).statusCode).toBe(403)
    const started = await post(reorderUrl('a'), ids)
    expect(started.statusCode).toBe(200)
    const reordered = started.json().part
    expect(reordered.revision).toBe(ids.revision + 1)
    expect(reordered.quality.revision).toBe(ids.qualityRevision + 1)
    expect(reordered.quality.reorderBacklog).toBeUndefined()
    expect(reordered.ppc.vendor).toMatchObject({ selectedVendorCodes: [], deliveryStatus: 'Not ordered', orderQty: 1, reorder: { lotIds: [returnLot.id], startedBy: 'ppc user' } })
    expect(reordered.ppc.vendor.poNumber).toBeUndefined()
    expect(reordered.ppc.vendorHistory.map((order: { flow: { poNumber: string; orderQty: number }; reason: string }) => [order.flow.poNumber, order.flow.orderQty, order.reason])).toEqual([['PO-26-00001', 3, 'Quality reject'], [`PO-${yy}-00004`, 1, 'Quality reject']])
    expect(reordered.quality.ledger).toMatchObject({ ok: 2, reordered: 1, shortfall: 0 })
    // The new cycle orders the same single piece, so no quantity row.
    expect(lastChanges(database)).toEqual([{ field: 'Purchase order', before: `PO-${yy}-00004 · Received`, after: 'Archived (Quality reject) · new order cycle' }])
    expect(database.getState().audit[0]).toMatchObject({ role: 'PPC', partId: 'a', actor: 'ppc user' })
    expect((await post(reorderUrl('a'), { qualityRevision: reordered.quality.revision, revision: reordered.revision })).json().error).toMatch(/Nothing is waiting/)
    // Only the replacement purchase order was ever emailed.
    expect(mailer.sent).toHaveLength(1)
  })

  it('closes the returns notice when Quality edits the returns away before PPC confirms', async () => {
    const { database, boardPart, deliverA, verdict } = await setup()
    await deliverA()
    const lotId = (await boardPart('a')).lots[0].id
    expect((await verdict('a', lotId, { qualityRevision: 1, counts: { ok: 2, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize' } } })).statusCode).toBe(200)
    const open = () => database.getNotifications().filter((notice) => notice.type === 'quality-return').map((notice) => !!notice.resolved_at)
    expect(open()).toEqual([false])
    expect((await verdict('a', lotId, { ...okVerdict(2, 3), reason: 'Burr removed on the bench' })).statusCode).toBe(200)
    expect(open()).toEqual([true])
  })

  it('releases a purchase-order number still held for the archived order, so the re-order gets a new one', async () => {
    const { database, boardPart, deliverA, verdict, post } = await setup()
    await deliverA()
    const lotId = (await boardPart('a')).lots[0].id
    expect((await verdict('a', lotId, { qualityRevision: 1, counts: { ok: 2, rework: 0, reject: 1 }, findings: { reject: { defects: ['Damage'], remark: 'Cracked' } } })).statusCode).toBe(200)
    database.setState({ ...database.getState(), poReservations: { a: 'PO-26-00001', g: 'PO-26-00002' } })
    expect((await post(confirmUrl('a', lotId), { qualityRevision: 2 })).statusCode).toBe(200)
    expect(database.getState().poReservations).toEqual({ g: 'PO-26-00002' })
  })

  it('keeps the quantity a purchase order asked for when the Designer raises the part later', async () => {
    const { app, database, headers, boardPart, verdict, ppcSave, post } = await setup()
    storage.files.set(`attachments/${initial().parts.find((item) => item.id === 'b')!.drawing!.id}`, Buffer.from('%PDF-1.4 drawing'))
    const direct = { selectedVendorCodes: ['V2'], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [{ vendorCode: 'V2', price: '250', expectedDate: '2026-11-20' }], orderDate: '', deliveryStatus: 'Not ordered', sourcing: 'Direct' }
    expect((await ppcSave('b', (item) => { item.ppc = { route: 'Vendor', vendor: direct } })).statusCode).toBe(200)
    const order = await app.inject({ method: 'POST', url: '/api/mail/order', headers: headers.ppc, payload: { partId: 'b' } })
    expect(order.json().poNumber).toBe(`PO-${yy}-00004`)
    expect(partOf(database, 'b').ppc.vendor).toMatchObject({ poNumber: `PO-${yy}-00004`, orderQty: 1 })
    // The Designer raises the part from 1 to 3 after the order went out; the vendor still delivers the 1 ordered.
    const raised = database.getState()
    database.setState({ ...raised, parts: raised.parts.map((item) => item.id === 'b' ? { ...item, quantity: 3 } : item), designParts: raised.designParts!.map((item) => item.id === 'b' ? { ...item, quantity: 3 } : item) })
    expect((await ppcSave('b', (item) => { item.ppc.vendor.deliveryStatus = 'Received' })).statusCode).toBe(200)
    const delivered = await boardPart('b')
    expect(delivered.lots).toMatchObject([{ source: 'Delivery', qty: 1 }])
    expect((await verdict('b', delivered.lots[0].id, okVerdict(delivered.qualityRevision, 1))).statusCode).toBe(200)
    // Start re-order covers the 2 pieces short; the archived order keeps the 1 piece it asked for.
    const current = partOf(database, 'b')
    const started = await post(reorderUrl('b'), { qualityRevision: current.quality!.revision, revision: current.revision })
    expect(started.statusCode).toBe(200)
    expect(started.json().part.ppc.vendor).toMatchObject({ orderQty: 2, deliveryStatus: 'Not ordered' })
    expect(started.json().part.ppc.vendorHistory).toMatchObject([{ reason: 'Shortfall', flow: { poNumber: `PO-${yy}-00004`, orderQty: 1 } }])
    expect(lastChanges(database)).toContainEqual({ field: 'Order quantity', before: '1', after: '2' })
    const profile = ((await app.inject({ method: 'GET', url: '/api/vendors/V2/profile', headers: headers.ppc })).json().parts as { partId: string }[]).filter((row) => row.partId === 'b')
    expect(profile).toEqual([expect.objectContaining({ key: `b:PO-${yy}-00004`, quantity: 1, archived: true, archiveReason: 'Shortfall' })])
  })

  it('never grows a re-order whose combined email may already be with the vendor', async () => {
    const { app, database, headers, mailer, boardPart, deliverA, verdict, ppcSave, post } = await setup()
    storage.files.set(`attachments/${A_DRAWING}`, Buffer.from('%PDF-1.4 drawing'))
    await deliverA()
    const lot1 = (await boardPart('a')).lots[0].id
    const split = { qualityRevision: 1, counts: { ok: 1, rework: 1, reject: 1 }, findings: { rework: { defects: ['Dimension'], remark: 'Oversize' }, reject: { defects: ['Damage'], remark: 'Cracked' } } }
    expect((await verdict('a', lot1, split)).statusCode).toBe(200)
    const reworkId = (await post(confirmUrl('a', lot1), { qualityRevision: 2, expectedDate: '2026-11-05' })).json().part.quality.reworks[0].id
    expect((await ppcSave('a', (item) => { item.ppc.vendor = { ...item.ppc.vendor, sourcing: 'Direct', selectedVendorCodes: ['V2'], quotes: [{ vendorCode: 'V2', price: '250', expectedDate: '2026-11-20' }] } })).statusCode).toBe(200)
    // The combined PO for the 1 replaced piece reaches the vendor, but the provider's response is lost.
    const send = mailer.send.bind(mailer)
    mailer.send = async (mail) => { await send(mail); throw new Error('Response lost') }
    const batch = (await app.inject({ method: 'POST', url: '/api/mail/order/batch', headers: headers.ppc, payload: { machineCode: '5069', requestId: '00000000-0000-4000-8000-00000000b001', excludedPartIds: [] } })).json()
    mailer.send = send
    const dispatch = batch.results[0]
    expect(dispatch).toMatchObject({ status: 'uncertain', poNumber: `PO-${yy}-00004` })
    expect(mailer.sent[0].text).toContain('Quantity: 1')

    // The rework comes back and is rejected: the reject waits instead of joining the order the vendor may hold.
    let current = partOf(database, 'a')
    const back = (await post(statusUrl('a', reworkId), { qualityRevision: current.quality!.revision, status: 'Received' })).json().part
    const returnLot = back.quality.lots.at(-1)
    const rejected = await verdict('a', returnLot.id, { qualityRevision: back.quality.revision, counts: { ok: 0, rework: 0, reject: 1 }, findings: { reject: { defects: ['Dimension'], remark: 'Still oversize' } } })
    const queued = await post(confirmUrl('a', returnLot.id), { qualityRevision: rejected.json().part.qualityRevision })
    expect(queued.statusCode).toBe(200)
    expect(queued.json().part).toMatchObject({ revision: back.revision, ppc: { vendor: { orderQty: 1 } }, quality: { reorderBacklog: { qty: 1, lotIds: [returnLot.id] } } })
    current = partOf(database, 'a')
    const ids = { qualityRevision: current.quality!.revision, revision: current.revision }
    expect((await post(reorderUrl('a'), ids)).json().error).toMatch(/may already have reached the vendor/)

    // The mailbox shows the PO went out: it is recorded for the 1 piece the vendor was asked for.
    const reconciled = await app.inject({ method: 'POST', url: `/api/mail/dispatches/${dispatch.dispatchId}/reconcile`, headers: headers.ppc, payload: { delivery: 'sent', mailboxChecked: true, messageId: 'msg-lost' } })
    expect(reconciled.statusCode).toBe(200)
    expect(partOf(database, 'a').ppc.vendor).toMatchObject({ poNumber: `PO-${yy}-00004`, deliveryStatus: 'Ordered', orderQty: 1 })
    current = partOf(database, 'a')
    expect((await post(reorderUrl('a'), { qualityRevision: current.quality!.revision, revision: current.revision })).json().error).toMatch(/Wait until the current order is received/)
  })
})
