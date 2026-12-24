import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { activeCadTypes, findCadPart, grantCadUpload } from '../../src/modules/workflow/application/late-cad-upload.js'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { dxfFixture } from '../support/dxf-fixture.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const stored = vi.hoisted(() => vi.fn(async () => `attachments/${randomUUID()}.stp`))
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: stored, getPrivate: vi.fn() }))

const at = '2026-10-01T00:00:00Z'
const drawing = { id: 'drawing.pdf', name: 'drawing.pdf', type: 'PDF' as const, attachedAt: at }
const flow = { selectedVendorCodes: ['V1'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [], winningVendorCode: 'V1', orderSentAt: at, orderDate: '', deliveryStatus: 'Ordered' as const, poNumber: 'PO-26-00001' }
const copy = (id: string, machineCode: string, ordered = false): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame',
  priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '',
  revision: 1, drawing, ppc: ordered ? { route: 'Vendor', vendor: flow } : { route: 'Unassigned' },
})
const world = (): WorkflowState => normalizeState({
  ...emptyState(), machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active' },
    { code: '5069-2', name: 'Bolt Press', status: 'Completed' },
  ], parts: [copy('active', '5069', true), copy('completed', '5069-2')],
})
const step = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n')

async function setup(state: WorkflowState) {
  stored.mockClear()
  const db = workflowPool(state)
  const { app } = await testApp({ pool: db.pool })
  const designer = await signIn(app, 'designer')
  const upload = async (type: 'STEP' | 'DXF' | 'PDF', revision: number, bytes = type === 'DXF' ? dxfFixture() : type === 'PDF' ? pdfFixture() : step) => {
    const name = type === 'STEP' ? '5069-001-001.stp' : type === 'DXF' ? '5069-001-001.dxf' : '5069-001-001.pdf'
    const form = await multipart({}, [{ field: 'file', name, content: bytes }])
    return app.inject({ method: 'POST', url: `/api/parts/active/attachments?type=${type}&revision=${revision}`, ...form, headers: { ...form.headers, ...designer } })
  }
  return { app, db, designer, upload }
}

describe('temporary late CAD upload grant', () => {
  it('matches one exact model part and never grants an occupied file', () => {
    const state = world()
    const part = findCadPart(state, '5069', '5069-001-001')
    expect(() => findCadPart(state, '5070', part.partNo)).toThrow('found 0')
    expect(() => findCadPart(state, '5069', '5069-001-002')).toThrow('found 0')
    const granted = grantCadUpload(state, { ...part, step: { id: 'saved', name: 'saved.stp', type: 'STEP', attachedAt: at } })
    expect(activeCadTypes(granted, part)).toEqual(['DXF'])
    expect(activeCadTypes(grantCadUpload(state, part), { ...part, step: { id: 'saved', name: 'saved.stp', type: 'STEP', attachedAt: at } })).toEqual(['DXF'])
    expect(activeCadTypes(granted, part, new Date(Date.now() + 61 * 60 * 1000))).toEqual([])
    expect(activeCadTypes({ ...granted, cadUploadGrants: { [part.id]: { types: ['DXF'], expiresAt: 'invalid' } } }, part)).toEqual([])
  })

  it('allows each missing CAD file once, preserves completed orders and sent mail, and keeps PDF locked', async () => {
    const base = world()
    const state = grantCadUpload(base, base.designParts![0])
    const { app, db, designer, upload } = await setup(state)
    try {
      const workspace = (await app.inject({ url: '/api/workspace', headers: designer })).json()
      expect(workspace.designParts[0].lateCadUpload).toEqual(['STEP', 'DXF'])
      expect(workspace.cadUploadGrants).toBeUndefined()
      expect((await upload('PDF', 1)).statusCode).toBe(409)
      expect((await upload('STEP', 1, Buffer.from('invalid STEP'))).statusCode).toBe(400)
      expect((await upload('STEP', 0)).statusCode).toBe(409)
      expect(db.getState().cadUploadGrants?.active.types).toEqual(['STEP', 'DXF'])
      const first = await upload('STEP', 1)
      expect(first.statusCode, first.body).toBe(200)
      expect((await upload('STEP', 2)).statusCode).toBe(409)
      expect(db.getState().cadUploadGrants?.active.types).toEqual(['DXF'])
      const second = await upload('DXF', 2)
      expect(second.statusCode, second.body).toBe(200)
      const saved = db.getState()
      expect(saved.cadUploadGrants?.active).toBeUndefined()
      expect(saved.designParts![0].step?.name).toBe('5069-001-001.stp')
      expect(saved.designParts![0].dxf?.name).toBe('5069-001-001.dxf')
      expect(saved.parts.find((part) => part.id === 'active')?.dxf?.name).toBe('5069-001-001.dxf')
      expect(saved.parts.find((part) => part.id === 'completed')?.step).toBeUndefined()
      expect(saved.parts.find((part) => part.id === 'completed')?.dxf).toBeUndefined()
      expect(saved.emails).toEqual([])
      expect(saved.audit.slice(0, 2).map((event) => event.changes[0].field)).toEqual(['dxf', 'step'])
      expect(stored).toHaveBeenCalledTimes(2)
    } finally { await app.close() }
  })

  it('rejects a missing CAD upload without a current grant', async () => {
    const base = world()
    const { app, upload } = await setup(base)
    try { expect((await upload('STEP', 1)).statusCode).toBe(409) }
    finally { await app.close() }

    const expired = grantCadUpload(base, base.designParts![0], new Date(Date.now() - 2 * 60 * 60 * 1000))
    const afterExpiry = await setup(expired)
    try {
      const response = await afterExpiry.upload('DXF', 1)
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toContain('expired')
    }
    finally { await afterExpiry.app.close() }
  })

  it('keeps replacement and deletion locked while the other CAD slot is granted', async () => {
    const base = world()
    const existing = { id: 'saved', name: 'saved.stp', type: 'STEP' as const, attachedAt: at }
    const withStep = { ...base, designParts: base.designParts!.map((part) => ({ ...part, step: existing })), parts: base.parts.map((part) => ({ ...part, step: existing })) }
    const state = grantCadUpload(withStep, withStep.designParts![0])
    const { app, db, designer, upload } = await setup(state)
    try {
      expect((await upload('STEP', 1)).statusCode).toBe(409)
      const removed = await app.inject({ method: 'DELETE', url: '/api/parts/active/attachments?type=STEP&revision=1&reason=Wrong%20file', headers: designer })
      expect(removed.statusCode).toBe(409)
      expect(db.getState().designParts![0].step).toEqual(existing)
      expect(db.getState().cadUploadGrants?.active.types).toEqual(['DXF'])
    } finally { await app.close() }
  })
})
