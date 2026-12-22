import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const fields = { name: 'Precision Works', email: 'sales@precision.example', phone: '+91 98765 43210', city: 'Pune', address: 'Industrial Estate', gstNumber: '', categories: ['Job work'] }
// Every register attribute, set to values that differ from the demo vendor VEN-001.
const attributes = { categories: ['Hardware', 'Job work'], contactPerson: 'Asha Rani', alternatePhone: '0172 500 1234', preferenceRank: 2, machines: { CNC: 2, Lathe: 0 }, qualityRating: 9, deliveryRating: 6, areaOfWork: 'Turning and facing', remarks: 'Reliable on urgent work' }
const flow = (codes: string[], extra: Record<string, unknown> = {}) => ({ selectedVendorCodes: codes, rfqSubject: '', rfqBody: '', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', ...extra })
const part = (id: string, partNo: string, vendor: Record<string, unknown>): PartRecord => ({ id, machineCode: '5069', kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'd.pdf', name: 'd.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'Vendor', vendor }, revision: 0 })
const withParts = (...parts: PartRecord[]): WorkflowState => ({ ...emptyState(), machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts })

describe('Director vendor management', () => {
  it('lets any Purchase Major edit Purchase-added vendors, but not Director or legacy vendors', async () => {
    const initial = emptyState()
    initial.machines = [{ code: '5069', name: 'Machine', status: 'Active' }]
    initial.emails = [{ id: 'private-mail', vendorCode: 'VEN-001', subject: 'MFG RFQ', body: 'MFG details' }]
    const database = workflowPool(initial)
    const { app, accounts } = await testApp({ pool: database.pool })
    try {
      await accounts!.identity.createUser({ loginId: 'buyer1', displayName: 'Buyer One', roles: ['purchase'] }, {}, { cli: true })
      await accounts!.identity.createUser({ loginId: 'buyer2', displayName: 'Buyer Two', roles: ['purchase'] }, {}, { cli: true })
      await accounts!.identity.createUser({ loginId: 'minorbuyer', displayName: 'Minor Buyer', roles: ['purchase_minor'] }, {}, { cli: true })
      const first = await signIn(app, 'buyer1')
      const second = await signIn(app, 'buyer2')
      const director = await signIn(app, 'director')
      const minor = await signIn(app, 'minorbuyer')
      const created = await app.inject({ method: 'POST', url: '/api/vendors', headers: first, payload: fields })
      expect(created.statusCode).toBe(200)
      expect(created.json()).toMatchObject({ createdByRole: 'purchase', canEdit: true })
      const code = created.json().code as string
      const stdVendors = (await app.inject({ method: 'GET', url: '/api/std/orders/5069', headers: first })).json().vendors
      expect(stdVendors).toContainEqual({ code, name: fields.name, email: fields.email, hardware: false })
      expect(database.getState().audit[0]).toMatchObject({ actor: 'Buyer One', role: 'Purchase Major', reason: 'Vendor created' })
      const directory = (await app.inject({ method: 'GET', url: '/api/vendors', headers: second })).json()
      expect(directory.vendors.find((vendor: { code: string }) => vendor.code === code).canEdit).toBe(true)
      expect(directory.vendors.find((vendor: { code: string }) => vendor.code === 'VEN-001').canEdit).toBe(false)
      expect(directory.history).toEqual([])
      const profile = (await app.inject({ method: 'GET', url: '/api/vendors/VEN-001/profile', headers: second })).json()
      expect(profile).toMatchObject({ parts: [], emails: [], history: [] })
      expect(profile.vendor.canEdit).toBe(false)
      expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers: second, payload: { ...fields, revision: 0 } })).statusCode).toBe(403)
      const edited = await app.inject({ method: 'PATCH', url: `/api/vendors/${code}`, headers: second, payload: { ...fields, name: 'Updated Works', revision: 1 } })
      expect(edited.statusCode).toBe(200)
      expect(edited.json()).toMatchObject({ name: 'Updated Works', revision: 2, canEdit: true })
      expect(database.getState().audit[0]).toMatchObject({ actor: 'Buyer Two', role: 'Purchase Major', reason: 'Vendor edited' })
      expect((await app.inject({ method: 'DELETE', url: `/api/vendors/${code}`, headers: second, payload: { revision: 2 } })).statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url: '/api/vendors', headers: minor })).statusCode).toBe(403)
      const directorVendor = await app.inject({ method: 'POST', url: '/api/vendors', headers: director, payload: { ...fields, name: 'Director Works', email: 'director@precision.example' } })
      expect(directorVendor.json()).toMatchObject({ createdByRole: 'director', canEdit: true })
      expect((await app.inject({ method: 'PATCH', url: `/api/vendors/${directorVendor.json().code}`, headers: first, payload: { ...fields, name: 'Unwanted edit', email: 'director@precision.example', revision: 1 } })).statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url: '/api/vendors', headers: director })).json().history.length).toBeGreaterThan(0)
      expect((await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: director, payload: { role: 'purchase' } })).statusCode).toBe(200)
      const switched = await app.inject({ method: 'POST', url: '/api/vendors', headers: director, payload: { ...fields, name: 'Switched Works', email: 'switched@precision.example' } })
      expect(switched.json()).toMatchObject({ createdByRole: 'purchase', canEdit: true })
      expect(database.getState().audit[0]).toMatchObject({ actor: 'director user', role: 'Purchase Major' })
      expect((await app.inject({ method: 'GET', url: '/api/vendors', headers: director })).json().history).toEqual([])
    } finally { await app.close() }
  })

  it('enforces permissions for all eight roles, including direct requests and foreign origins', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/vendors' })).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', payload: fields })).statusCode).toBe(401)
      for (const role of ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/vendors', headers })).statusCode).toBe(['director', 'ppc'].includes(role) ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: fields })).statusCode).toBe(role === 'director' ? 200 : 403)
        expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers, payload: { ...fields, email: 'office@precision.example', revision: 0 } })).statusCode).toBe(role === 'director' ? 200 : 403)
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
      const results = await Promise.all(['One', 'Two'].map((name) => app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, name: `Works ${name}`, email: `${name.toLowerCase()}@precision.example` } })))
      expect(results.map((response) => response.statusCode)).toEqual([200, 200])
      expect(results.map((response) => response.json().code).sort()).toEqual(['VEN-008', 'VEN-009'])
      expect(database.getState().machines).toEqual([])
      expect(database.getEvents()).toHaveLength(2)
      expect(database.getState().audit[0]).toMatchObject({ actor: 'director user', role: 'Director', reason: 'Vendor created' })
      expect((await app.inject({ method: 'GET', url: '/api/vendors', headers })).json().history).toHaveLength(2)
      const ppcList = (await app.inject({ method: 'GET', url: '/api/vendors', headers: await signIn(app, 'ppc') })).json()
      expect(ppcList.vendors).toHaveLength(9)
      expect(ppcList.history).toEqual([])
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, email: 'three@precision.example', code: 'VEN-008' } })).statusCode).toBe(400)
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
      const unchanged = { name: original.name, email: original.email, phone: original.phone, gstNumber: original.gstNumber, city: original.city, address: original.address, categories: original.categories, contactPerson: original.contactPerson, preferenceRank: original.preferenceRank, qualityRating: original.qualityRating, deliveryRating: original.deliveryRating }
      // Same machines in another key order, plus an explicit zero, is not an edit; absent optional text equals blank.
      expect((await patch({ ...unchanged, machines: { Lathe: 3, VMC: 1, Milling: 1, CNC: 0 }, remarks: '', revision: 0 })).json().revision).toBe(0)
      expect(database.getEvents()).toHaveLength(0)
      const edited = await patch({ ...fields, ...attributes, city: 'Mohali', gstNumber: '03ABCDE1234F1ZA', revision: 0 })
      expect(edited.statusCode).toBe(200)
      expect(edited.json()).toMatchObject({ ...fields, ...attributes, categories: ['Job work', 'Hardware'], machines: { CNC: 2 }, city: 'Mohali', gstNumber: '03ABCDE1234F1ZA', code: 'VEN-001', revision: 1 })
      const event = database.getState().audit[0]
      expect(event).toMatchObject({ vendorCode: 'VEN-001', reason: 'Vendor edited', role: 'Director', actor: 'director user' })
      const changes = event.changes as { field: string; before: unknown; after: unknown }[]
      expect(changes.map((change) => change.field).sort()).toEqual(['address', 'alternatePhone', 'areaOfWork', 'categories', 'city', 'contactPerson', 'deliveryRating', 'email', 'gstNumber', 'machines', 'name', 'phone', 'preferenceRank', 'qualityRating', 'remarks'])
      expect(changes.find((change) => change.field === 'machines')).toEqual({ field: 'machines', before: 'VMC 1, Milling 1, Lathe 3', after: 'CNC 2' })
      expect(changes.find((change) => change.field === 'categories')).toEqual({ field: 'categories', before: 'Job work', after: 'Job work, Hardware' })
      // Clearing a rating records a blank, not "null".
      expect((await patch({ ...fields, ...attributes, city: 'Mohali', gstNumber: '03ABCDE1234F1ZA', qualityRating: null, revision: 1 })).statusCode).toBe(200)
      expect(database.getState().audit[0].changes).toEqual([{ field: 'qualityRating', before: 9, after: '' }])
      await patch({ ...fields, revision: 2 })
      expect((await patch({ ...fields, name: 'Stale copy', revision: 0 })).statusCode).toBe(409)
      expect((await patch({ ...fields, phone: '', revision: 3 })).statusCode).toBe(200)
      expect((await patch({ ...fields, email: 'bad', revision: 4 })).statusCode).toBe(400)
      expect((await patch({ ...fields, categories: [], revision: 4 })).json().error).toBe('Choose at least one vendor type.')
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
      expect((await save(done, { ...(done.ppc.vendor as object), deliveryStatus: 'Received' })).statusCode).toBe(200)
    } finally { await app.close() }
  })

  it('shows one vendor profile to PPC and the Director: its parts across projects, its own quotes and its emails', async () => {
    const asked = { 'VEN-001': '2026-10-01T09:00:00Z', 'VEN-002': '2026-10-01T09:00:00Z' }
    const state = withParts(
      // Won and ordered; the vendor's revised day has passed, so it is Delayed.
      part('won', '5069-001-001', flow(['VEN-001', 'VEN-002'], { rfqSentTo: asked, quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: '2026-11-01' }, { vendorCode: 'VEN-002', price: '950', expectedDate: '2026-11-03' }], winningVendorCode: 'VEN-001', winnerChosenAt: '2026-10-03T00:00:00Z', poNumber: 'PO-26-00004', orderSentAt: '2026-10-04T00:00:00Z', orderDate: '2026-10-04', deliveryStatus: 'Ordered', revisedDate: '2026-10-10' })),
      // Lost to another vendor.
      part('lost', '5069-001-002', flow(['VEN-001', 'VEN-002'], { rfqSentTo: asked, quotes: [{ vendorCode: 'VEN-001', price: '400', expectedDate: '' }, { vendorCode: 'VEN-002', price: '380', expectedDate: '' }], winningVendorCode: 'VEN-002' })),
      // Not involved.
      part('other', '5069-001-003', flow(['VEN-003'])),
    )
    state.parts.push({ ...part('draft', '5099-001-001', flow(['VEN-001'])), machineCode: '5099' })
    state.machines.push({ code: '5099', name: 'Draft machine', status: 'Draft' })
    state.emails = [
      { id: 'm1', vendorCode: 'VEN-001', kind: 'ORDER', poNumber: 'PO-26-00004', subject: 'Purchase order', body: 'Drawing: https://drive.example/file', html: '<p>inbox only</p>', links: [{ label: 'Drawing (PDF)', url: 'https://drive.example/file' }] },
      { id: 'm2', vendorCode: 'VEN-002', kind: 'RFQ', subject: 'Request', body: '' },
    ]
    state.audit = [{ id: 'e1', vendorCode: 'VEN-001', changes: [{ field: 'city', before: 'Pune', after: 'Mohali' }] }]
    const database = workflowPool(state)
    const { app } = await testApp({ pool: database.pool })
    try {
      const get = async (role: string, code = 'VEN-001') => app.inject({ method: 'GET', url: `/api/vendors/${code}/profile`, headers: await signIn(app, role) })
      expect((await get('designer')).statusCode).toBe(403)
      expect((await get('ppc', 'VEN-404')).statusCode).toBe(404)
      const director = (await get('director')).json()
      expect(director.vendor).toMatchObject({ code: 'VEN-001', revision: 0 })
      // Draft projects stay private; competitors' prices never leak.
      expect(director.parts.map((row: { partNo: string }) => row.partNo)).toEqual(['5069-001-001', '5069-001-002'])
      expect(director.parts[0]).toMatchObject({ machineName: 'Machine', quote: { price: '900', expectedDate: '2026-11-01' }, winner: true, poNumber: 'PO-26-00004', deliveryStage: 'Delayed', dueDate: '2026-10-10', revisedDate: '2026-10-10', rfqSentAt: '2026-10-01T09:00:00Z' })
      expect(director.parts[0]).not.toHaveProperty('receivedDate')
      expect(director.parts[1]).toMatchObject({ quote: { price: '400' }, winner: false, otherWinner: true })
      expect(JSON.stringify(director.parts)).not.toContain('950')
      expect(director.emails.map((email: { id: string }) => email.id)).toEqual(['m1'])
      expect(director.emails[0].html).toBeUndefined()
      // Neither role may download drawings, so file links are withheld.
      expect(director.emails[0].body).toBe('Drawing: [File link withheld]')
      expect(director.history).toHaveLength(1)
      const ppc = (await get('ppc')).json()
      expect(ppc.parts).toHaveLength(2)
      expect(ppc.history).toEqual([])
    } finally { await app.close() }
  })

  it('keeps orders a Quality re-order replaced in the vendor history, with the quantity each order covered', async () => {
    const asked = { 'VEN-001': '2026-10-01T09:00:00Z', 'VEN-002': '2026-10-01T09:00:00Z' }
    const delivered = flow(['VEN-001', 'VEN-002'], { rfqSentAt: asked['VEN-001'], rfqSentTo: asked, quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: '2026-11-01' }, { vendorCode: 'VEN-002', price: '950', expectedDate: '2026-11-03' }], winningVendorCode: 'VEN-001', poNumber: 'PO-26-00004', orderSentAt: '2026-10-04T00:00:00Z', orderDate: '2026-10-04', deliveryStatus: 'Received', receivedDate: '2026-10-09', orderQty: 4 })
    // The re-order of one rejected piece went to VEN-002 and is still out.
    const replacement = flow(['VEN-002'], { sourcing: 'Direct', quotes: [{ vendorCode: 'VEN-002', price: '980', expectedDate: '2026-11-10' }], winningVendorCode: 'VEN-002', poNumber: 'PO-26-00009', orderSentAt: '2026-10-12T00:00:00Z', orderDate: '2026-10-12', deliveryStatus: 'Ordered', orderQty: 1, reorder: { lotIds: ['lot-1'], startedAt: '2026-10-11T00:00:00Z', startedBy: 'ppc user' } })
    const reordered = { ...part('p', '5069-001-001', replacement), quantity: 4 }
    reordered.ppc.vendorHistory = [{ flow: delivered, archivedAt: '2026-10-11T00:00:00Z', archivedBy: 'ppc user', reason: 'Quality reject' }]
    const database = workflowPool(withParts(reordered))
    const { app } = await testApp({ pool: database.pool })
    try {
      const get = async (code: string) => (await app.inject({ method: 'GET', url: `/api/vendors/${code}/profile`, headers: await signIn(app, 'director') })).json()
      // The winner of the archived order keeps it: its own PO, the full quantity, Received.
      const winner = await get('VEN-001')
      expect(winner.parts).toEqual([{
        key: 'p:PO-26-00004', partId: 'p', machineCode: '5069', machineName: 'Machine', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', quantity: 4, priority: 'Normal', sourcing: 'RFQ',
        rfqSentAt: '2026-10-01T09:00:00Z', quote: { price: '900', expectedDate: '2026-11-01' }, winner: true, otherWinner: false, poNumber: 'PO-26-00004', orderSentAt: '2026-10-04T00:00:00Z', deliveryStage: 'Received', dueDate: '2026-11-01', receivedDate: '2026-10-09',
        archived: true, archivedAt: '2026-10-11T00:00:00Z', archiveReason: 'Quality reject',
      }])
      // VEN-002 lost the archived order and won the re-order: one row each, the re-order first, never the other PO.
      const second = await get('VEN-002')
      expect(second.parts.map((row: { key: string; quantity: number; winner: boolean; poNumber?: string; archived?: boolean }) => [row.key, row.quantity, row.winner, row.poNumber, row.archived])).toEqual([
        ['p:PO-26-00009', 1, true, 'PO-26-00009', undefined],
        ['p:2026-10-11T00:00:00Z', 4, false, undefined, true],
      ])
      expect(second.parts[1]).toMatchObject({ quote: { price: '950' }, otherWinner: true })
      expect(JSON.stringify(second.parts)).not.toContain('PO-26-00004')
      expect(JSON.stringify(second.parts)).not.toContain('"900"')
      // A vendor on neither order sees nothing.
      expect((await get('VEN-003')).parts).toEqual([])
    } finally { await app.close() }
  })

  it('holds every vendor field to the input standard, stores it cleaned and names the field in each message', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const create = (patch: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, ...patch } })
      for (const [patch, message] of [
        [{ name: 'P' }, 'Company name needs at least 2 characters.'],
        [{ name: 'Precision\u200bWorks' }, 'Company name contains hidden characters. Retype it.'],
        [{ email: '' }, 'Email is required.'],
        [{ email: 'sales@precision' }, 'Enter a valid email address, like name@company.com.'],
        [{ phone: '' }, 'Phone number is required.'],
        [{ phone: '98765' }, 'Enter a valid phone number (7 to 15 digits).'],
        [{ alternatePhone: '+91 98765-43210-99999' }, 'Enter a valid alternate phone number (7 to 15 digits).'],
        [{ gstNumber: '27AAPFU0939F1ZX' }, 'This GST number fails its check character. Check it for typing mistakes.'],
        [{ gstNumber: 'GST-PENDING' }, 'Enter a valid 15-character GST number.'],
        [{ contactPerson: 'C'.repeat(81) }, 'Contact person can be at most 80 characters.'],
        [{ city: '---' }, 'City needs letters or digits.'],
        [{ areaOfWork: 'Turning\u202e' }, 'Area of work contains hidden characters. Retype it.'],
        [{ remarks: 'r'.repeat(601) }, 'Remarks can be at most 600 characters.'],
      ] as const) {
        const response = await create(patch)
        expect(response.statusCode, JSON.stringify(patch)).toBe(400)
        expect(response.json().error).toBe(message)
      }
      expect(database.getEvents()).toHaveLength(0)
      const saved = await create({ name: '  Precision   Works ', email: ' Sales@Precision.EXAMPLE ', phone: ' +91 98765 43210 ', gstNumber: '27aapfu 0939f1zv', city: ' Pune ', address: ' Plot 4,  \r\nMIDC \n', contactPerson: ' Asha  Rani ', remarks: 'Reliable\n\n' })
      expect(saved.statusCode, saved.body).toBe(200)
      expect(saved.json()).toMatchObject({ name: 'Precision Works', email: 'Sales@precision.example', phone: '+91 98765 43210', gstNumber: '27AAPFU0939F1ZV', city: 'Pune', address: 'Plot 4,\nMIDC', contactPerson: 'Asha Rani', remarks: 'Reliable' })
    } finally { await app.close() }
  })

  it('gives each active vendor its own email, ignoring case, and frees the email of a deleted vendor', async () => {
    const initial = emptyState()
    // Two vendors saved before the rule share an email.
    initial.vendors = initial.vendors.map((vendor) => vendor.code === 'VEN-003' ? { ...vendor, email: 'sales@meridiantoolcraft.example' } : vendor)
    const database = workflowPool(initial)
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const taken = 'This email is already used by Apex Precision Works (VEN-001). Each vendor needs its own email.'
      const created = await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, email: ' QUOTES@ApexPrecision.example ' } })
      expect(created.statusCode).toBe(409)
      expect(created.json().error).toBe(taken)
      const patch = (code: string, payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/api/vendors/${code}`, headers, payload })
      const original = (code: string) => initial.vendors.find((vendor) => vendor.code === code)!
      const detailsOf = (code: string) => { const { code: _code, ...rest } = original(code); return { ...rest, phone: '' } }
      expect((await patch('VEN-002', { ...detailsOf('VEN-002'), email: 'Quotes@apexprecision.example', revision: 0 })).json().error).toBe(taken)
      // The shared email was there before: other edits of those vendors still save.
      expect((await patch('VEN-003', { ...detailsOf('VEN-003'), city: 'Gurugram', revision: 0 })).statusCode).toBe(200)
      // A vendor may change the case of its own email.
      expect((await patch('VEN-001', { ...detailsOf('VEN-001'), email: 'Quotes@apexprecision.example', revision: 0 })).statusCode).toBe(200)
      expect((await app.inject({ method: 'DELETE', url: '/api/vendors/VEN-001', headers, payload: { revision: 1 } })).statusCode).toBe(200)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, email: 'quotes@apexprecision.example' } })).statusCode).toBe(200)
    } finally { await app.close() }
  })

  it.each([
    { ...fields, name: '' }, { ...fields, email: 'bad' }, { ...fields, phone: 'abc' }, { ...fields, address: 'a'.repeat(601) },
    { ...fields, categories: undefined }, { ...fields, categories: [] }, { ...fields, categories: ['Plating'] },
    { ...fields, qualityRating: 0 }, { ...fields, deliveryRating: 11 }, { ...fields, qualityRating: 7.5 }, { ...fields, preferenceRank: 0 },
    { ...fields, machines: { Drill: 1 } }, { ...fields, machines: { CNC: -1 } }, { ...fields, alternatePhone: 'abc' }, { ...fields, remarks: 'a'.repeat(601) },
  ])('validates vendor input without storing invalid records', async (payload) => {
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
