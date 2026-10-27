import { describe, expect, it, vi } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { workflowPool } from '../support/workflow-pool.js'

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
    copy('a1', '5069', '5069-001-001', { ppc: { route: 'Vendor', vendor: rfq }, drawing: { ...drawing, driveFileId: 'drive-1' } }),
    copy('b1', '5069', '5069-001-002'),
    copy('a2', '5069-2', '5069-001-001'),
    copy('b2', '5069-2', '5069-001-002'),
    copy('a3', '5069-3', '5069-001-001', { quantity: 1 }),
  ],
})

async function setup(initial = world()) {
  const database = workflowPool(initial)
  const { app } = await testApp({ pool: database.pool })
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
  return { app, database, designer, workspace, save, saveAll, partsOf }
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
      // PPC hears about the part whose RFQ already went out, on the active order only.
      expect(database.getNotifications().filter((notice) => notice.type === 'design-changed')).toMatchObject([{ role: 'ppc', machine_code: '5069', body: expect.stringContaining('5069-001-001') }])
    } finally { await app.close() }
  })

  it('does not tell PPC about parts that were never sent to a vendor', async () => {
    const { app, database, save } = await setup()
    try {
      expect((await save('b1', { quantity: 5 })).statusCode).toBe(200)
      expect(database.getNotifications().filter((notice) => notice.type === 'design-changed')).toEqual([])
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

  it('replaces a drawing in every open order and drops the old Drive copy', async () => {
    const { app, database, designer } = await setup()
    try {
      const upload = await multipart({}, [{ field: 'file', name: 'plate-rev-b.pdf', content: pdfFixture(1) }])
      const response = await app.inject({ method: 'POST', url: '/api/parts/a1/attachments?type=PDF&reason=Revision%20B&revision=1', ...upload, headers: { ...upload.headers, ...designer } })
      expect(response.statusCode, response.body).toBe(200)
      const state = database.getState()
      for (const key of ['5069', '5069-2']) expect(state.parts.find((part) => part.machineCode === key && part.designId === 'a1')?.drawing).toEqual({ id: '00000000-0000-4000-8000-0000000000aa', name: 'plate-rev-b.pdf', type: 'PDF', attachedAt: expect.any(String), originalBytes: pdfFixture(1).length, storedBytes: pdfFixture(1).length })
      expect(state.parts.find((part) => part.id === 'a3')?.drawing?.id).toBe('pdf-1')
    } finally { await app.close() }
  })

  it('tells PPC only about the ordered parts each change altered', async () => {
    const both = world()
    both.parts = both.parts.map((part) => part.id === 'b1' ? { ...part, ppc: { route: 'Vendor', vendor: rfq } } : part)
    const { app, database, save } = await setup(both)
    try {
      const notices = () => database.getNotifications().filter((notice) => notice.type === 'design-changed').map((notice) => notice.body)
      expect((await save('a1', { quantity: 3 })).statusCode).toBe(200)
      expect(notices()).toEqual(['designer user changed 1 part (5069-001-001) after the RFQ or purchase order went out. Check the quantity and drawing with the vendor.'])
      // A later change to another ordered part names that part alone, not everything changed today.
      expect((await save('b1', { material: 'EN24' })).statusCode).toBe(200)
      expect(notices()).toHaveLength(2)
      expect(notices()[1]).toContain('1 part (5069-001-002)')
      // The same part changed again the same day refreshes its notice instead of adding one.
      expect((await save('a1', { quantity: 4 })).statusCode).toBe(200)
      expect(notices()).toHaveLength(2)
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
