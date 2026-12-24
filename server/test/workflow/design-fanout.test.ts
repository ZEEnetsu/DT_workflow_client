import { describe, expect, it, vi } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { workflowPool } from '../support/workflow-pool.js'
import { putPrivate } from '../../src/modules/workflow/infrastructure/private-files.js'
import { applyCancellation } from '../../src/modules/workflow/application/cancellation.js'

vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: vi.fn(async () => 'attachments/00000000-0000-4000-8000-0000000000aa'), getPrivate: vi.fn() }))

const at = '2026-10-01T00:00:00Z'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const rfq = { selectedVendorCodes: ['V1'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [], orderDate: '', deliveryStatus: 'Not ordered' }
const copy = (id: string, machineCode: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc: { route: 'Unassigned' }, revision: 1, ...extra,
})
/** Model 5069 with order #1 Active, #2 Draft and #3 Completed; #3 was built with the older quantity 1. */
const world = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active' },
    { code: '5069-2', name: 'Bolt Press', status: 'Draft' },
    { code: '5069-3', name: 'Bolt Press', status: 'Completed' },
  ],
  vendors: [{ code: 'V1', name: 'Apex', email: 'apex@example.test' }],
  parts: [
    copy('a1', '5069', '5069-001-001', { ppc: { route: 'Vendor', vendor: { ...rfq, rfqSentAt: undefined, rfqSentTo: {} } }, drawing: { ...drawing, driveFileId: 'drive-1' } }),
    copy('b1', '5069', '5069-001-002'),
    copy('a2', '5069-2', '5069-001-001'),
    copy('b2', '5069-2', '5069-001-002'),
    copy('a3', '5069-3', '5069-001-001', { quantity: 1 }),
  ],
})

async function setup(initial = world()) {
  const database = workflowPool(initial)
  const { app, accounts } = await testApp({ pool: database.pool })
  const designer = await signIn(app, 'designer')
  const workspace = async () => (await app.inject({ url: '/api/workspace', headers: designer })).json() as { designParts: PartRecord[]; models: unknown[] }
  const save = async (id: string, change: Partial<PartRecord>, reason = 'Design update') => {
    const item = (await workspace()).designParts.find((part) => part.id === id)!
    return app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', parts: [{ ...item, ...change }], reason } })
  }
  const partsOf = (designId: string) => Object.fromEntries(database.getState().parts.filter((part) => part.designId === designId).map((part) => [part.machineCode, part]))
  /** One Save all of several model parts. */
  const saveAll = async (changes: Record<string, Partial<PartRecord>>, reason = 'Design update') => {
    const { designParts } = await workspace()
    const parts = Object.entries(changes).map(([id, change]) => ({ ...designParts.find((part) => part.id === id)!, ...change }))
    return app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', parts, reason } })
  }
  return { app, accounts, database, designer, workspace, save, saveAll, partsOf }
}

describe('one live parts list per model', () => {
  it('shows the Designer one parts list per published model', async () => {
    const { app, workspace } = await setup()
    try {
      const view = await workspace()
      expect(view.models).toEqual([{ code: '5069', name: 'Bolt Press', serialPrefix: 'BP', status: 'Active', openOrders: ['5069'] }])
      // The first order's copies became the model's parts; the other orders' copies follow them.
      expect(view.designParts.map((part) => part.id)).toEqual(['a1', 'b1'])
    } finally { await app.close() }
  })

  it('matches a priority without regard to case and refuses unknown fields in a sheet save', async () => {
    const { app, designer, workspace, save } = await setup()
    try {
      const response = await save('a1', { priority: 'urgent' as PartRecord['priority'] })
      expect(response.statusCode, response.body).toBe(200)
      const item = (await workspace()).designParts.find((part) => part.id === 'a1')!
      expect(item.priority).toBe('Urgent')
      const refused = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', parts: [item], reason: 'Design update', extra: true } })
      expect(refused.statusCode).toBe(400)
      expect(refused.json().error).toBe('Invalid sheet save: Unknown field in the request: extra.')
    } finally { await app.close() }
  })

  it('carries a Designer change to every open order and leaves the completed order as built', async () => {
    const { app, database, save, partsOf } = await setup()
    try {
      const response = await save('a1', { quantity: 3, partName: 'Base plate' })
      expect(response.statusCode, response.body).toBe(200)
      const copies = partsOf('a1')
      expect(copies['5069']).toMatchObject({ quantity: 3, partName: 'Base plate', revision: 2 })
      expect(copies['5069-2']).toMatchObject({ quantity: 3, partName: 'Base plate', revision: 2 })
      expect(copies['5069-3']).toMatchObject({ quantity: 1, partName: 'Plate', revision: 1 })
      // The order's own Drive copy survives a change that keeps the same drawing.
      expect(copies['5069'].drawing?.driveFileId).toBe('drive-1')
      expect(database.getState().designParts!.find((part) => part.id === 'a1')).toMatchObject({ quantity: 3, revision: 2 })
      expect(database.getNotifications().filter((notice) => notice.type === 'design-changed')).toEqual([])
    } finally { await app.close() }
  })

  it('does not tell PPC about parts that were never sent to a vendor', async () => {
    const { app, database, save } = await setup()
    try {
      expect((await save('b1', { quantity: 5 })).statusCode).toBe(200)
      expect(database.getNotifications().filter((notice) => notice.type === 'design-changed')).toEqual([])
    } finally { await app.close() }
  })

  it('removes one uncommitted order copy without removing its model part or recreating it on edit', async () => {
    const { app, database, designer, save, workspace } = await setup()
    try {
      const options = await app.inject({ url: '/api/models/5069/parts/a1/removal-options', headers: designer })
      expect(options.statusCode).toBe(200)
      expect(options.json().orders.map((order: { code: string }) => order.code)).toEqual(['5069', '5069-2'])
      const removed = await app.inject({ method: 'DELETE', url: '/api/models/5069/orders/5069-2/parts/a1', headers: designer,
        payload: { revision: 1, partRevision: 1 } })
      expect(removed.statusCode, removed.body).toBe(200)
      expect(database.getState().parts.some((part) => part.id === 'a2')).toBe(false)
      expect(database.getState().parts.some((part) => part.id === 'a1')).toBe(true)
      expect((await workspace()).designParts.some((part) => part.id === 'a1')).toBe(true)
      expect((await save('a1', { quantity: 3 })).statusCode).toBe(200)
      expect(database.getState().parts.some((part) => part.designId === 'a1' && part.machineCode === '5069-2')).toBe(false)
      expect(database.getState().parts.find((part) => part.id === 'a1')?.quantity).toBe(3)
      expect((await app.inject({ method: 'DELETE', url: '/api/models/5069/orders/5069-2/parts/a1', headers: designer,
        payload: { revision: 2, partRevision: 1 } })).statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('locks design edits and order removal once material is ordered or an RFQ is sent', async () => {
    const committed = world()
    committed.parts[0].ppc = { route: 'Vendor', vendor: rfq }
    committed.parts[1].ppc = { route: 'In-house', material: { supplier: 'Steel', price: '', orderDate: at, expectedDate: '', status: 'Ordered', assignedMachinist: '' } }
    const { app, designer, save } = await setup(committed)
    try {
      expect((await save('a1', { quantity: 3 })).statusCode).toBe(409)
      expect((await save('b1', { quantity: 3 })).statusCode).toBe(409)
      const options = (await app.inject({ url: '/api/models/5069/parts/a1/removal-options', headers: designer })).json().orders
      expect(options.find((order: { code: string }) => order.code === '5069').blockedReason).toContain('vendor RFQ')
      expect((await app.inject({ method: 'DELETE', url: '/api/models/5069/orders/5069/parts/a1', headers: designer,
        payload: { revision: 1, partRevision: 1 } })).statusCode).toBe(409)
    } finally { await app.close() }
  })

  it('gives a new part a copy in every open order, ready to plan', async () => {
    const { app, database, designer } = await setup()
    try {
      const added = await app.inject({ method: 'POST', url: '/api/models/5069/parts', headers: designer, payload: { kind: 'MFG', partNo: '5069-001-003', partName: 'Pin', assemblyName: 'Frame', priority: 'High', quantity: 4, material: 'EN24', hardening: '', surfaceTreatment: '', drawnBy: '' } })
      expect(added.statusCode, added.body).toBe(200)
      const copies = database.getState().parts.filter((part) => part.designId === added.json().part.id)
      expect(copies.map((part) => part.machineCode).sort()).toEqual(['5069', '5069-2'])
      expect(copies.every((part) => part.ppc.route === 'Unassigned' && part.revision === 1 && part.id !== added.json().part.id)).toBe(true)
    } finally { await app.close() }
  })

  it('locks files while a vendor RFQ is active in any open order', async () => {
    const active = world()
    active.machines[1].status = 'Active'
    active.parts[2].ppc = { route: 'Vendor', vendor: rfq }
    const { app, designer } = await setup(active)
    try {
      const upload = await multipart({}, [{ field: 'file', name: '5069-001-001-rev-b.pdf', content: pdfFixture(1) }])
      const response = await app.inject({ method: 'POST', url: '/api/parts/a1/attachments?type=PDF&reason=Revision%20B&revision=1', ...upload, headers: { ...upload.headers, ...designer } })
      expect(response.statusCode, response.body).toBe(409)
      expect(response.json().error).toContain('Request a revision')
      const remove = await app.inject({ method: 'DELETE', url: '/api/parts/a1/attachments?type=PDF&reason=Outdated&revision=1', headers: designer })
      expect(remove.statusCode, remove.body).toBe(409)
    } finally { await app.close() }
  })

  it('keeps the model locked through a partial cancellation across open orders', async () => {
    const active = world()
    active.machines[1].status = 'Active'
    active.parts[0].ppc = { route: 'Vendor', vendor: rfq }
    active.parts[2].ppc = { route: 'Vendor', vendor: rfq }
    const { app, database, designer, workspace } = await setup(active)
    try {
      const cancel = (id: string) => {
        const state = database.getState()
        const original = state.parts.find((part) => part.id === id)!
        const cancelled = applyCancellation(original, { id: `cancel-${id}`, kind: 'RFQ', vendorCode: 'V1', reason: 'Reissue drawing' }, { id: 'director', name: 'Director' }, '2026-10-02T00:00:00Z').part
        database.setState({ ...state, parts: state.parts.map((part) => part.id === id ? cancelled : part) })
        expect(cancelled.ppc.vendorHistory).toHaveLength(1)
      }
      cancel('a1')
      expect((await workspace()).designParts.find((part) => part.id === 'a1')?.sentToVendor).toBe('RFQ')
      const file = await multipart({}, [{ field: 'file', name: '5069-001-001 reissued.pdf', content: pdfFixture(1) }])
      const locked = await app.inject({ method: 'POST', url: '/api/parts/a1/attachments?type=PDF&reason=Reissue&revision=1', ...file, headers: { ...file.headers, ...designer } })
      expect(locked.statusCode).toBe(409)
      cancel('a2')
      const ready = (await workspace()).designParts.find((part) => part.id === 'a1')!
      expect(ready.sentToVendor).toBeUndefined()
      const allowed = await app.inject({ method: 'POST', url: `/api/parts/a1/attachments?type=PDF&reason=Reissue&revision=${ready.revision}`, ...file, headers: { ...file.headers, ...designer } })
      expect(allowed.statusCode, allowed.body).toBe(200)
    } finally { await app.close() }
  })

  it('replaces a drawing in every open order after the vendor commitments are cleared', async () => {
    const unsent = world()
    unsent.parts[0].ppc = { route: 'Vendor', vendor: { ...rfq, rfqSentAt: undefined, rfqSentTo: {} } }
    const { app, database, designer } = await setup(unsent)
    try {
      const upload = await multipart({}, [{ field: 'file', name: '5069-001-001-rev-b.pdf', content: pdfFixture(1) }])
      const response = await app.inject({ method: 'POST', url: '/api/parts/a1/attachments?type=PDF&reason=Revision%20B&revision=1', ...upload, headers: { ...upload.headers, ...designer } })
      expect(response.statusCode, response.body).toBe(200)
      const state = database.getState()
      for (const key of ['5069', '5069-2']) expect(state.parts.find((part) => part.machineCode === key && part.designId === 'a1')?.drawing).toEqual({ id: '00000000-0000-4000-8000-0000000000aa', name: '5069-001-001-rev-b.pdf', type: 'PDF', attachedAt: expect.any(String), originalBytes: pdfFixture(1).length, storedBytes: pdfFixture(1).length })
      expect(state.parts.find((part) => part.id === 'a3')?.drawing?.id).toBe('pdf-1')
    } finally { await app.close() }
  })

  it('counts PDF replacements from zero and tracks review independently for each PPC account', async () => {
    const initial = world()
    initial.parts[1].drawing = undefined
    initial.parts[3].drawing = undefined
    const { app, accounts, designer } = await setup(initial)
    try {
      await accounts!.identity.createUser({ loginId: 'ppc-two', displayName: 'Second PPC', roles: ['ppc'] }, {}, { cli: true })
      const first = await signIn(app, 'ppc')
      const second = await signIn(app, 'ppc-two')
      const view = async (headers: typeof first) => (await app.inject({ url: '/api/workspace', headers })).json()
      const upload = async (revision: number, name: string) => {
        const file = await multipart({}, [{ field: 'file', name, content: pdfFixture(1) }])
        return app.inject({ method: 'POST', url: `/api/parts/b1/attachments?type=PDF&reason=Drawing%20revision&revision=${revision}`, ...file, headers: { ...file.headers, ...designer } })
      }
      expect((await upload(1, '5069-001-002 first.pdf')).statusCode).toBe(200)
      expect((await view(first)).drawingReview.b1).toEqual({ replaceCount: 0, needsReview: false })
      vi.mocked(putPrivate).mockResolvedValueOnce('attachments/00000000-0000-4000-8000-0000000000bb')
      expect((await upload(2, '5069-001-002 replaced.pdf')).statusCode).toBe(200)
      expect((await view(first)).drawingReview.b1).toEqual({ replaceCount: 1, needsReview: true })
      expect((await view(second)).drawingReview.b1.needsReview).toBe(true)
      const acknowledged = await app.inject({ method: 'POST', url: '/api/parts/b1/drawing-review', headers: first, payload: { drawingId: '00000000-0000-4000-8000-0000000000bb' } })
      expect(acknowledged.statusCode, acknowledged.body).toBe(200)
      expect((await view(first)).drawingReview.b1.needsReview).toBe(false)
      expect((await view(second)).drawingReview.b1.needsReview).toBe(true)
      const stale = await app.inject({ method: 'POST', url: '/api/parts/b1/drawing-review', headers: second, payload: { drawingId: '00000000-0000-4000-8000-0000000000aa' } })
      expect(stale.statusCode).toBe(409)
      vi.mocked(putPrivate).mockResolvedValueOnce('attachments/00000000-0000-4000-8000-0000000000cc')
      expect((await upload(3, '5069-001-002 third.pdf')).statusCode).toBe(200)
      expect((await view(first)).drawingReview.b1).toEqual({ replaceCount: 2, needsReview: true })
    } finally { await app.close() }
  })

  it('locks only parts whose RFQ was sent, leaving other parts editable', async () => {
    const both = world()
    both.parts = both.parts.map((part) => part.id === 'b1' ? { ...part, ppc: { route: 'Vendor', vendor: rfq } } : part)
    const { app, database, save } = await setup(both)
    try {
      expect((await save('a1', { quantity: 3 })).statusCode).toBe(200)
      const locked = await save('b1', { material: 'EN24' })
      expect(locked.statusCode).toBe(409)
      expect(locked.json().error).toContain('vendor RFQ or PO')
      expect((await save('a1', { quantity: 4 })).statusCode).toBe(200)
      expect(database.getNotifications().filter((notice) => notice.type === 'design-changed')).toEqual([])
    } finally { await app.close() }
  })

  it('keeps one name per assembly number on sheet saves', async () => {
    const { app, database, saveAll } = await setup()
    try {
      const renamed = await saveAll({ a1: { assemblyName: 'Base' } })
      expect(renamed.statusCode).toBe(400)
      expect(renamed.json().error).toBe('5069-001-001: Assembly 001 is "Frame" (5069-001-002). Every part of an assembly takes the same name.')
      // Renaming every part of the assembly in one save is fine.
      expect((await saveAll({ a1: { assemblyName: 'Base' }, b1: { assemblyName: 'Base' } })).statusCode).toBe(200)
      const moved = await saveAll({ b1: { partNo: '5069-002-001' } })
      expect(moved.statusCode).toBe(400)
      expect(moved.json().error).toBe('5069-002-001: "Base" already uses assembly number 001 (5069-001-001).')
      expect((await saveAll({ b1: { partNo: '5069-002-001', assemblyName: 'Guard' } })).statusCode).toBe(200)
      expect(database.getState().designParts!.map((part) => [part.partNo, part.assemblyName])).toEqual([['5069-001-001', 'Base'], ['5069-002-001', 'Guard']])
    } finally { await app.close() }
  })

  it('checks and cleans only the fields a sheet save changes', async () => {
    const legacy = world()
    legacy.parts = legacy.parts.map((part) => part.id === 'b1' ? { ...part, drawnBy: 'An old note that ran longer than the eighty characters a drawn-by cell takes today' } : part)
    const { app, database, save } = await setup(legacy)
    try {
      for (const [change, error] of [
        [{ partName: 'x'.repeat(121) }, '5069-001-001: Part name can be at most 120 characters.'],
        [{ material: 'EN​8' }, '5069-001-001: Material contains hidden characters. Retype it.'],
        [{ quantity: 100_001 }, '5069-001-001: Quantity must be from 1 to 1,00,000.'],
        [{ hardening: '***' }, '5069-001-001: Hardening needs letters or digits.'],
        [{ partNo: '5069-1-1' }, '5069-001-001: Use the 5069-001-001 format (model–assembly–part).'],
      ] as const) {
        const response = await save('a1', change)
        expect(response.statusCode, JSON.stringify(change)).toBe(400)
        expect(response.json().error).toBe(error)
      }
      expect((await save('a1', { partName: 'Plate' }, 'x')).json().error).toBe('Write a short reason in words (at least 4 characters).')
      expect((await save('a1', { partName: '  Base   plate ' })).statusCode).toBe(200)
      expect(database.getState().designParts!.find((part) => part.id === 'a1')).toMatchObject({ partName: 'Base plate', revision: 2 })
      // Spaces alone are no change, and an older stored value never blocks saving another field.
      expect((await save('a1', { partName: 'Base plate ' })).json().events).toEqual([])
      expect((await save('b1', { quantity: 6 })).statusCode).toBe(200)
    } finally { await app.close() }
  })

  it('refuses a write that edits an order copy behind the model', async () => {
    const { app, database } = await setup()
    try {
      const state = normalizeState(database.getState())
      database.setState({ ...state, parts: state.parts.map((part) => part.id === 'b1' ? { ...part, partName: 'Edited on the order only' } : part) })
      const ppc = await signIn(app, 'ppc')
      const sent = (await app.inject({ url: '/api/workspace', headers: ppc })).json().parts.find((part: PartRecord) => part.id === 'b1')
      const response = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', reason: '', parts: [{ ...sent, ppc: { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } } }] } })
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toBe('5069-001-002 on 5069 · #1 is out of step with its model. Refresh and try again.')
    } finally { await app.close() }
  })
})
