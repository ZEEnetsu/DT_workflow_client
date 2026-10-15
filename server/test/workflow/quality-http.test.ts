import { afterEach, describe, expect, it, vi } from 'vitest'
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

const ROLES = ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical'] as const
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)])
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)])
const GIF = Buffer.from('GIF89a this is not allowed')
const PREVIEW_ID = '00000000-0000-4000-8000-000000000001.png'
const FORBIDDEN_KEYS = /poNumber|price|quotes|emails|driveFileId|assignedMachinist|winningVendorCode|orderRef/i

const drawing = (n: number) => ({ id: `00000000-0000-4000-8000-0000000010${String(n).padStart(2, '0')}.pdf`, name: `drawing-${n}.pdf`, type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: `preview-00000000-0000-4000-8000-0000000020${String(n).padStart(2, '0')}` })
const flow = (extra: Partial<VendorFlow> = {}): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', rfqSentAt: '2026-10-01T00:00:00Z',
  rfqSentTo: { V1: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V1', price: '4321.75', expectedDate: '2026-10-20' }], winningVendorCode: 'V1',
  orderSentAt: '2026-10-02T00:00:00Z', orderDate: '2026-10-02', poNumber: 'PO-26-00001', deliveryStatus: 'In transit', ...extra,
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
const initial = (): WorkflowState => ({
  ...emptyState(),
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
    part('g', '5069-005-001', { ppc: { route: 'Vendor', vendor: flow({ selectedVendorCodes: ['V2'], rfqSentTo: { V2: '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'V2', price: '90', expectedDate: '' }], winningVendorCode: 'V2', poNumber: 'PO-26-00002', deliveryStatus: 'Delivered' }) } }),
    part('h', '5069-006-001', { quantity: 2, quality: archivedQuality, ppc: {
      route: 'Vendor',
      vendor: { selectedVendorCodes: [], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', orderQty: 2, reorder: { lotIds: ['old-lot'], startedAt: '2026-10-06T05:00:00Z', startedBy: 'PPC user' } },
      vendorHistory: [{ flow: flow({ poNumber: 'PO-26-00003', deliveryStatus: 'Delivered' }), archivedAt: '2026-10-06T05:00:00Z', archivedBy: 'PPC user', reason: 'Quality reject' }],
    } }),
    part('f', '5071-001-001', { ppc: { route: 'Vendor', vendor: flow({ deliveryStatus: 'Delivered' }) } }),
    part('x', '5072-001-001', { ppc: { route: 'Vendor', vendor: flow({ deliveryStatus: 'Delivered' }) } }),
  ],
})

const apps: Awaited<ReturnType<typeof testApp>>['app'][] = []
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); storage.putPrivate.mockClear(); storage.getPrivate.mockClear(); storage.deletePrivate.mockClear() })

async function setup() {
  storage.files.clear()
  storage.files.set(`attachments/${PREVIEW_ID}`, PNG)
  const database = workflowPool(initial())
  const test = await testApp({ pool: database.pool }); apps.push(test.app)
  const headers = Object.fromEntries(await Promise.all(ROLES.map(async (role) => [role, await signIn(test.app, role)] as const))) as Record<(typeof ROLES)[number], { cookie: string; origin: string }>
  const app = test.app
  const board = async (role: (typeof ROLES)[number] = 'quality') => app.inject({ method: 'GET', url: '/api/quality/board', headers: headers[role] })
  const boardPart = async (id: string) => (await board()).json().parts.find((item: { id: string }) => item.id === id)
  /** PPC marks part A Delivered through the sheet, as the browser does. */
  const deliverA = async () => {
    const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers: headers.ppc })).json()
    const a = workspace.parts.find((item: PartRecord) => item.id === 'a')
    a.ppc.vendor.deliveryStatus = 'Delivered'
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
  return { app, database, headers, board, boardPart, deliverA, verdict, ppcSave }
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

  it('hands delivered parts to Quality and shows only whitelisted fields', async () => {
    const { app, database, headers, board, deliverA } = await setup()
    const saved = await deliverA()
    expect(saved.json().parts[0].quality.ledger).toMatchObject({ required: 3, awaiting: 3, shortfall: 0 })
    expect(database.getNotifications()).toMatchObject([{ role: 'quality', type: 'parts-delivered', link: '/quality', machine_code: '5069', dedupe_key: `parts-delivered:5069:${istDay(new Date())}`, body: '1 part (5069-001-001) delivered today and ready for inspection.' }])

    const response = await board()
    expect(response.statusCode).toBe(200)
    const data = response.json()
    expect(data.machines).toEqual([{ code: '5069', name: 'Bolt Press' }])
    expect(data.defects).toEqual(['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'])
    // Active machines only, MFG parts with drawings, sorted by machine, assembly and part number.
    expect(data.parts.map((item: { partNo: string; status: string }) => [item.partNo, item.status])).toEqual([
      ['5069-001-001', 'To inspect'], ['5069-002-001', 'Locked'], ['5069-002-002', 'Locked'], ['5069-005-001', 'To inspect'], ['5069-006-001', 'Re-ordered'],
    ])
    const [a, b, c, g, h] = data.parts
    expect(Object.keys(a).sort()).toEqual(['assemblyCode', 'assemblyName', 'drawing', 'hardening', 'id', 'ledger', 'lots', 'machineCode', 'material', 'partName', 'partNo', 'preview', 'priority', 'quantity', 'qualityRevision', 'status', 'surfaceTreatment', 'vendorName'].sort())
    expect(a).toMatchObject({ assemblyCode: '001', assemblyName: 'Assembly 001', quantity: 3, material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', vendorName: 'Apex Precision', qualityRevision: 1 })
    expect(a.preview).toEqual({ id: PREVIEW_ID, name: '5069-001-001.png', type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' })
    expect(Object.keys(a.drawing).sort()).toEqual(['attachedAt', 'id', 'name', 'type'])
    expect(Object.keys(a.lots[0]).sort()).toEqual(['deliveredAt', 'id', 'qty', 'round', 'source', 'vendorName'])
    expect(a.lots[0]).toMatchObject({ round: 1, source: 'Delivery', qty: 3, vendorName: 'Apex Precision' })
    expect(b.lock).toEqual({ kind: 'not-ordered', label: 'Not ordered yet' })
    expect(c.lock).toEqual({ kind: 'in-house', label: 'In-house · awaiting machining' })
    expect(c.vendorName).toBeUndefined()
    expect(g).toMatchObject({ vendorName: 'Blueforge', lots: [{ source: 'Delivery', qty: 1 }] })
    expect(h).toMatchObject({ vendorName: 'Apex Precision', ledger: { ok: 0, reordered: 2, shortfall: 0 }, lots: [{ verdict: { counts: { ok: 0, rework: 0, reject: 2 }, findings: { reject: { defects: ['Material'], remark: 'Wrong grade', photos: [] } }, by: 'quality user' }, finalizedAt: '2026-10-06T05:00:00Z' }] })
    expect(h.lots[0].verdict.byId).toBeUndefined()

    // Deep key scan: nothing commercial, no machinist, no Drive IDs.
    expect([...keysOf(data)].filter((key) => FORBIDDEN_KEYS.test(key))).toEqual([])
    for (const secret of ['PO-26-0000', '4321.75', 'Ravi Kumar', 'Steel Co', 'quotes@apex', 'preview-0000', 'byId', 'Quality reject']) expect(response.body).not.toContain(secret)

    // The legacy delivered part got its lot once, recorded as a System event.
    const backfills = database.getEvents().filter((event) => event[4] === 'System')
    expect(backfills).toHaveLength(1)
    expect(JSON.parse(String(backfills[0][6]))).toEqual([{ field: 'Inspection · Lot 1 (Delivery)', before: '', after: '1 pc delivered before inspection tracking' }])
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
    for (const role of ['admin', 'director', 'designer', 'mechanist', 'assembly', 'electrical'] as const) {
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
    // Undoing Delivered before inspection withdraws the lot; after inspection it is refused.
    const undone = await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'In transit' }, 'Marked by mistake')
    expect(undone.statusCode).toBe(200)
    expect((await boardPart('a'))).toMatchObject({ status: 'Locked', lock: { kind: 'awaiting-delivery' }, lots: [] })
    expect(database.getState().parts.find((item) => item.id === 'a')?.quality?.lots[0]).toMatchObject({ voidedBy: 'ppc user', voidReason: 'Marked by mistake' })
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Delivered' })).statusCode).toBe(200)
    const a = await boardPart('a')
    expect((await verdict('a', a.lots[0].id, okVerdict(a.qualityRevision, 3))).statusCode).toBe(200)
    const reversed = await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'Delayed' }, 'Wrong status')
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
    // Part G was delivered before inspection tracking; the board gives it a lot today.
    await board()
    const delivered = () => database.getNotifications().filter((notice) => notice.type === 'parts-delivered').map((notice) => [notice.body, !!notice.resolved_at])
    expect((await ppcSave('a', (item) => { item.ppc.vendor.deliveryStatus = 'In transit' }, 'Marked by mistake')).statusCode).toBe(200)
    expect(delivered()).toEqual([['1 part (5069-005-001) delivered today and ready for inspection.', false]])
    expect((await ppcSave('g', (item) => { item.ppc.vendor.deliveryStatus = 'In transit' }, 'Not here yet')).statusCode).toBe(200)
    expect(delivered()).toEqual([['1 part (5069-005-001) delivered today and ready for inspection.', true]])
    await deliverA()
    expect(delivered()).toEqual([
      ['1 part (5069-005-001) delivered today and ready for inspection.', true],
      ['1 part (5069-001-001) delivered today and ready for inspection.', false],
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
