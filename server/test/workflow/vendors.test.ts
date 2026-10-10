import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const fields = { name: 'Precision Works', email: 'sales@precision.example', phone: '+91 98765 43210', city: 'Pune', address: 'Industrial Estate', gstNumber: '' }
const flow = (codes: string[], extra: Record<string, unknown> = {}) => ({ selectedVendorCodes: codes, rfqSubject: '', rfqBody: '', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', ...extra })
const part = (id: string, partNo: string, vendor: Record<string, unknown>): PartRecord => ({ id, machineCode: '5069', kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'd.pdf', name: 'd.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'Vendor', vendor }, revision: 0 })
const withParts = (...parts: PartRecord[]): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts })

describe('Director vendor management', () => {
  it('enforces permissions for all eight roles, including direct requests and foreign origins', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/vendors' })).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', payload: fields })).statusCode).toBe(401)
      for (const role of ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/vendors', headers })).statusCode).toBe(['director', 'ppc'].includes(role) ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: fields })).statusCode).toBe(role === 'director' ? 200 : 403)
        expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers, payload: { ...fields, revision: 0 } })).statusCode).toBe(role === 'director' ? 200 : 403)
        // A stale revision proves the Director passed the permission check without deleting anything.
        expect((await app.inject({ method: 'DELETE', url: '/api/vendors/VEN-002', headers, payload: { revision: 99 } })).statusCode).toBe(role === 'director' ? 409 : 403)
      }
      const director = await signIn(app, 'director')
      expect((await app.inject({ method: 'GET', url: '/api/workspace', headers: director })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers: { ...director, origin: 'https://foreign.example' }, payload: fields })).statusCode).toBe(403)
    } finally { await app.close() }
  })

  it('generates unique immutable codes concurrently and exposes new vendors to PPC without seeding machines', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const results = await Promise.all(['One', 'Two'].map((name) => app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, name } })))
      expect(results.map((response) => response.statusCode)).toEqual([200, 200])
      expect(results.map((response) => response.json().code).sort()).toEqual(['VEN-008', 'VEN-009'])
      expect(database.getState().machines).toEqual([])
      expect(database.getEvents()).toHaveLength(2)
      expect(database.getState().audit[0]).toMatchObject({ actor: 'director user', role: 'Director', reason: 'Vendor created' })
      expect((await app.inject({ method: 'GET', url: '/api/vendors', headers })).json().history).toHaveLength(2)
      const ppcList = (await app.inject({ method: 'GET', url: '/api/vendors', headers: await signIn(app, 'ppc') })).json()
      expect(ppcList.vendors).toHaveLength(9)
      expect(ppcList.history).toEqual([])
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, code: 'VEN-008' } })).statusCode).toBe(400)
    } finally { await app.close() }
  })

  it('edits every detail without a reason, logs each changed field and rejects stale edits', async () => {
    const initial = emptyState()
    initial.emails = [{ id: 'old', vendorCode: 'VEN-001', to: 'original@example.com', body: 'Historical message' }]
    const database = workflowPool(initial)
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers, payload })
      const original = initial.vendors[0]
      const unchanged = { name: original.name, email: original.email, phone: original.phone, gstNumber: original.gstNumber, city: original.city, address: original.address }
      expect((await patch({ ...unchanged, revision: 0 })).json().revision).toBe(0)
      expect(database.getEvents()).toHaveLength(0)
      const edited = await patch({ ...fields, city: 'Mohali', gstNumber: '03ABCDE1234F1Z5', revision: 0 })
      expect(edited.statusCode).toBe(200)
      expect(edited.json()).toMatchObject({ ...fields, city: 'Mohali', gstNumber: '03ABCDE1234F1Z5', code: 'VEN-001', revision: 1 })
      const event = database.getState().audit[0]
      expect(event).toMatchObject({ vendorCode: 'VEN-001', reason: 'Vendor edited', role: 'Director', actor: 'director user' })
      expect((event.changes as { field: string }[]).map((change) => change.field).sort()).toEqual(['address', 'city', 'email', 'gstNumber', 'name', 'phone'])
      expect((await patch({ ...fields, name: 'Stale copy', revision: 0 })).statusCode).toBe(409)
      expect((await patch({ ...fields, phone: '', revision: 1 })).statusCode).toBe(200)
      expect((await patch({ ...fields, email: 'bad', revision: 2 })).statusCode).toBe(400)
      expect(database.getState().emails).toEqual(initial.emails)
    } finally { await app.close() }
  })

  it('blocks deleting a vendor on open parts or with an unfinished combined email', async () => {
    const database = workflowPool(withParts(
      part('a', '5069-001-001', flow(['VEN-001'])),
      part('b', '5069-001-002', flow(['VEN-002'], { winningVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '5', expectedDate: '2026-11-01' }], rfqSentTo: { 'VEN-002': '2026-10-01' } })),
    ))
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const remove = (code: string) => app.inject({ method: 'DELETE', url: `/api/vendors/${code}`, headers, payload: { revision: 0 } })
      const blocked = await remove('VEN-001')
      expect(blocked.statusCode).toBe(409)
      expect(blocked.json().error).toContain('Used on 1 open part: 5069-001-001')
      expect((await remove('VEN-002')).statusCode).toBe(409)
      await database.pool.query('insert into workflow_mail_dispatches', ['dispatch-1', '5069', 'RFQ', 'VEN-003', 'uncertain', null, JSON.stringify({ lines: [] })])
      expect((await remove('VEN-003')).json().error).toContain('combined email that is not finished')
      expect(database.getState().vendors.every((vendor) => !vendor.deletedAt)).toBe(true)
      expect(database.getEvents()).toHaveLength(0)
    } finally { await app.close() }
  })

  it('soft-deletes a vendor, keeps its history and code, and keeps finished parts working', async () => {
    const finished = part('done', '5069-001-003', flow(['VEN-001'], { winningVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '5', expectedDate: '2026-11-01' }], rfqSentTo: { 'VEN-001': '2026-10-01' }, orderSentAt: '2026-10-02', orderDate: '2026-10-02', deliveryStatus: 'Ordered' }))
    const database = workflowPool(withParts(finished, part('open', '5069-001-004', flow([]))))
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-007', headers, payload: { ...fields, revision: 0 } })).statusCode).toBe(200)
      const deleted = await app.inject({ method: 'DELETE', url: '/api/vendors/VEN-007', headers, payload: { revision: 1 } })
      expect(deleted.statusCode).toBe(200)
      expect(deleted.json()).toMatchObject({ code: 'VEN-007', deletedBy: 'director user', revision: 2 })
      expect((await app.inject({ method: 'DELETE', url: '/api/vendors/VEN-001', headers, payload: { revision: 0 } })).statusCode).toBe(200)
      const directory = (await app.inject({ method: 'GET', url: '/api/vendors', headers })).json()
      expect(directory.vendors).toHaveLength(7)
      expect(directory.history.filter((event: { vendorCode: string }) => event.vendorCode === 'VEN-007').map((event: { reason: string }) => event.reason)).toEqual(['Vendor deleted', 'Vendor edited'])
      expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-007', headers, payload: { ...fields, revision: 2 } })).statusCode).toBe(409)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: fields })).json().code).toBe('VEN-008')

      const ppc = await signIn(app, 'ppc')
      const save = (saved: PartRecord, vendor: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', parts: [{ ...saved, ppc: { route: 'Vendor', vendor } }], reason: '' } })
      const [done, open] = database.getState().parts
      expect((await save(open, { ...(open.ppc.vendor as object), selectedVendorCodes: ['VEN-001'] })).json().error).toContain('deleted')
      expect((await save(open, { ...(open.ppc.vendor as object), selectedVendorCodes: ['VEN-002'] })).statusCode).toBe(200)
      expect((await save(done, { ...(done.ppc.vendor as object), deliveryStatus: 'Delivered' })).statusCode).toBe(200)
    } finally { await app.close() }
  })

  it.each([{ ...fields, name: '' }, { ...fields, email: 'bad' }, { ...fields, phone: 'abc' }, { ...fields, address: 'a'.repeat(501) }])('validates vendor input without storing invalid records', async (payload) => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const response = await app.inject({ method: 'POST', url: '/api/vendors', headers: await signIn(app, 'director'), payload })
      expect(response.statusCode).toBe(400)
      expect(database.getState().vendors).toHaveLength(7)
      expect(database.getEvents()).toHaveLength(0)
    } finally { await app.close() }
  })
})
