import { describe, expect, it, vi } from 'vitest'
import { correction, partCorrections } from '../../src/modules/workflow/application/reason-policy.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { workflowPool } from '../support/workflow-pool.js'

const stored = vi.hoisted(() => vi.fn(async () => 'attachments/new.pdf'))
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: stored, getPrivate: vi.fn() }))
const part = (id = 'part-1'): PartRecord => ({ id, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${id === 'part-1' ? 1 : 2}`, partName: 'Base plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 0 })
const drawing = { id: 'old.pdf', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '' }
const material = { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' }
const vendor = { selectedVendorCodes: ['VEN-001'], rfqSubject: 'Custom subject', rfqBody: 'Custom text', quotes: [{ vendorCode: 'VEN-001', price: '0', expectedDate: '2026-12-01' }], winningVendorCode: 'VEN-001', rfqSentTo: { 'VEN-001': '2026-10-01' }, orderSentAt: '2026-10-01', orderDate: '2026-10-01', deliveryStatus: 'Ordered' }

describe('conditional reason policy', () => {
  it.each([null, undefined, '', '   ', []])('treats only actual blanks as initial values: %j', (before) => expect(correction('field', before, 'New')).toBe(false))
  it.each([0, false, '0', '—', 'Filled'])('treats saved zero, false and literal dashes as filled: %j', (before) => expect(correction('field', before, '')).toBe(true))
  it.each([['Needed', 'Received', false], ['Ordered', 'Received', false], ['Received', 'Ordered', true]])('classifies material %s → %s', (before, after, expected) => expect(correction('material.status', before, after)).toBe(expected))
  it.each([['Not ordered', 'Ordered', false], ['Ordered', 'Received', false], ['Received', 'Ordered', true], ['Received', 'Not ordered', true]])('classifies delivery %s → %s', (before, after, expected) => expect(correction('vendor.deliveryStatus', before, after)).toBe(expected))

  it('compares quotes independently and requires a reason when removing populated quotes', () => {
    const before = { ...part(), ppc: { route: 'Vendor', vendor } }
    expect(partCorrections(before, { ...before, ppc: { route: 'Vendor', vendor: { ...vendor, quotes: [] } } })).toContain('quote.VEN-001.price')
    expect(correction('vendor.selectedVendorCodes', ['VEN-001'], ['VEN-001', 'VEN-002'])).toBe(false)
  })

  it('treats a direct order\'s price filled in after its PO as a first entry, and a changed one as a correction', () => {
    const direct = { ...vendor, sourcing: 'Direct', rfqSentTo: undefined, quotes: [{ vendorCode: 'VEN-001', price: '', expectedDate: '2026-12-01' }] }
    const sent = { ...part(), ppc: { route: 'Vendor', vendor: direct } }
    const priced = { ...sent, ppc: { route: 'Vendor', vendor: { ...direct, quotes: [{ ...direct.quotes[0], price: '450' }] } } }
    expect(partCorrections(sent, priced)).toEqual([])
    expect(partCorrections(priced, { ...sent, ppc: { route: 'Vendor', vendor: { ...direct, quotes: [{ ...direct.quotes[0], price: '500' }] } } })).toEqual(['quote.VEN-001.price'])
  })

  it('enforces correction reasons atomically against stored rows and records reason-free entries', async () => {
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part(), part('part-2')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'designer')
      const save = (parts: PartRecord[], reason = '') => app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'Designer', parts, reason } })
      expect((await save([{ ...part(), hardening: '50 HRC' }, { ...part('part-2'), partName: 'Corrected plate' }])).statusCode).toBe(400)
      expect(database.getState().parts[0].hardening).toBe('')
      expect(database.getEvents()).toHaveLength(0)
      expect((await save([{ ...part(), hardening: '50 HRC' }])).statusCode).toBe(200)
      expect(database.getState().audit[0]).toMatchObject({ reason: '', actor: 'designer user', role: 'Designer' })
      const current = database.getState().parts[0]
      expect((await save([{ ...current, hardening: '' }])).statusCode).toBe(400)
      expect((await save([{ ...current, hardening: '' }], 'Correct treatment')).statusCode).toBe(200)
      expect((await save([{ ...current, hardening: 'Old copy' }], 'Stale')).statusCode).toBe(409)
      // One Save all of several parts is one sheet-history entry.
      const [first, second] = database.getState().parts
      expect((await save([{ ...first, material: 'EN24' }, { ...second, material: 'EN31' }], 'Correct material')).statusCode).toBe(200)
      const [a, b] = database.getState().audit
      expect(a.batchId).toEqual(expect.any(String))
      expect(b.batchId).toBe(a.batchId)
      expect(database.getState().audit[2].batchId).not.toBe(a.batchId)
    } finally { await app.close() }
  })

  it('allows route initialization, forward jumps and assignment but requires reasons for reassignment/reset', async () => {
    const roster = ['Sanjay Kumar', 'Neha Joshi'].map((name, index) => ({ id: `m-${index}`, employeeId: `E-${index}`, name, addedAt: '', addedBy: 'PPC' }))
    const database = workflowPool({ ...emptyState(), machinists: roster, machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [{ ...part(), drawing }] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const save = (ppc: PartRecord['ppc'], reason = '') => app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...database.getState().parts[0], ppc }], reason } })
      expect((await save({ route: 'In-house', material: { ...material, supplier: 'Steel Works' } })).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.material).toMatchObject({ supplier: 'Steel Works' })
      const flow = { ...material, supplier: 'Steel Works', status: 'Received', assignedMachinist: 'Sanjay Kumar' }
      expect((await save({ route: 'In-house', material: flow })).statusCode).toBe(200)
      expect((await save({ route: 'In-house', material: { ...flow, assignedMachinist: 'Neha Joshi' } })).statusCode).toBe(400)
      expect((await save({ route: 'In-house', material: { ...flow, status: 'Ordered', assignedMachinist: '' } })).statusCode).toBe(400)
      expect((await save({ route: 'Vendor' })).statusCode).toBe(400)
      expect((await save({ route: 'Vendor' }, 'Restart procurement')).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.material).toBeUndefined()
      const state = database.getState(); state.parts[0].ppc = { route: 'Vendor', vendor }; database.setState(state)
      expect((await save({ route: 'Vendor', vendor: { ...vendor, deliveryStatus: 'Received' } })).statusCode).toBe(200)
      const received = database.getState().parts[0].ppc.vendor as Record<string, unknown>
      expect((await save({ route: 'Vendor', vendor: received })).statusCode).toBe(200)
      expect((await save({ route: 'Vendor', vendor: { ...received, deliveryStatus: 'Ordered' } })).statusCode).toBe(400)
      expect((await save({ route: 'Vendor', vendor: { ...received, deliveryStatus: 'Delayed' } }, 'Delayed is derived')).statusCode).toBe(400)
      // A reason never takes a sent purchase order back to Not ordered.
      expect((await save({ route: 'Vendor', vendor: { ...received, deliveryStatus: 'Not ordered' } }, 'Vendor never shipped')).statusCode).toBe(400)
      expect(database.getState().parts[0].ppc.vendor).toMatchObject({ deliveryStatus: 'Received' })
      expect((await save({ route: 'Vendor', vendor: { ...received, deliveryStatus: 'Nonsense' } }, 'Invalid status')).statusCode).toBe(400)
    } finally { await app.close() }
  })

  it('allows first uploads but rejects same-name replacements before storage without a reason', async () => {
    stored.mockClear()
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part()] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'designer')
      const form = await multipart({}, [{ field: 'file', name: 'plate.pdf', content: pdfFixture(1) }])
      const upload = (revision: number, reason = '') => app.inject({ method: 'POST', url: `/api/parts/part-1/attachments?type=PDF&revision=${revision}&reason=${encodeURIComponent(reason)}`, headers: { ...headers, ...form.headers }, payload: form.payload })
      expect((await upload(0)).statusCode).toBe(200)
      expect(stored).toHaveBeenCalledTimes(1)
      expect((await upload(1)).statusCode).toBe(400)
      expect(stored).toHaveBeenCalledTimes(1)
      expect((await upload(1, 'Drawing revision')).statusCode).toBe(200)
      expect((await upload(1, 'Stale upload')).statusCode).toBe(409)
      expect(stored).toHaveBeenCalledTimes(2)
    } finally { await app.close() }
  })
})
