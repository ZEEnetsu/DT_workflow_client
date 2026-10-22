import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { orderQuantity, pieceLedger } from '../../src/modules/workflow/application/quality.js'
import { emptyState, type PartRecord, type VendorFlow, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const at = '2026-10-10T05:00:00.000Z'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const sent = (orderQty: number): VendorFlow => ({
  selectedVendorCodes: ['V1'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: { V1: at }, quotes: [{ vendorCode: 'V1', price: '100', expectedDate: '2026-10-30' }],
  winningVendorCode: 'V1', orderSentAt: at, orderDate: '2026-10-10', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered', orderQty,
})
const part = (id: string, partNo: string, quantity: number, ppc: PartRecord['ppc']): PartRecord => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'Normal', quantity, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc, revision: 1,
})
/** Order #1 of model 5069 builds 1-BPM5069 – 3-BPM5069; part a (2 per machine) is ordered for 3 machines, part b (1 per machine) not yet. */
const world = (status: 'Draft' | 'Active' | 'Completed' = 'Active', extra: Partial<WorkflowState> = {}): WorkflowState => normalizeState({
  ...emptyState(), vendors: [{ code: 'V1', name: 'Apex', email: 'apex@example.test' }],
  machines: [{ code: '5069', name: 'Bolt Press Machine', status, revision: 4, serials: [1, 2, 3], publishedAt: at }],
  parts: [part('a', '5069-001-001', 2, { route: 'Vendor', vendor: sent(6) }), part('b', '5069-001-002', 1, { route: 'Unassigned' })],
  ...extra,
})

describe('machines per order', () => {
  it('multiplies the parts list by the machines: required pieces, unsent orders and the ledger', () => {
    const state = world()
    const [a, b] = state.parts
    expect([a.units, b.units]).toEqual([3, 3])
    expect(pieceLedger(b)).toMatchObject({ required: 3, originalPending: 3, shortfall: 0 })
    expect(orderQuantity(b)).toBe(3)
    // A sent purchase order keeps its quantity: grown to 4 machines, part a is 2 short at once.
    const grown = normalizeState({ ...state, machines: state.machines.map((order) => ({ ...order, serials: [1, 2, 3, 4] })) })
    expect(orderQuantity(grown.parts[0])).toBe(6)
    expect(pieceLedger(grown.parts[0])).toMatchObject({ required: 8, originalPending: 6, shortfall: 2 })
    expect(orderQuantity(grown.parts[1])).toBe(4)
  })

  it('previews and saves a larger order: new serials from the model, a history row and notices', async () => {
    const database = workflowPool(world())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const impact = (await app.inject({ url: '/api/projects/5069/machines/impact?count=5', headers: director })).json()
      expect(impact).toEqual({ from: 3, to: 5, added: ['4-BPM5069', '5-BPM5069'], removed: [], parts: [{ partNo: '5069-001-001', partName: 'Part a', before: 6, after: 10, ordered: 6, short: 4, spare: 0 }] })
      const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload })
      expect((await post({ count: 5, revision: 4, reason: 'Client ordered two more' })).json().error).toBe('Confirm the change to the number of machines.')
      expect((await post({ count: 5, revision: 3, confirm: true, reason: 'Client ordered two more' })).statusCode).toBe(409)
      // An active order's change is explained in words.
      expect((await post({ count: 5, revision: 4, confirm: true })).json().error).toBe('Reason for the change is required.')
      expect((await post({ count: 5, revision: 4, confirm: true, reason: 'ok' })).json().error).toBe('Write a short reason for the change in words (at least 4 characters).')
      const saved = await post({ count: 5, revision: 4, confirm: true, reason: ' Client ordered  two more ' })
      expect(saved.statusCode, saved.body).toBe(200)
      expect(saved.json().project).toMatchObject({ code: '5069', machineCount: 5, serialPrefix: 'BPM', machineNames: ['1-BPM5069', '2-BPM5069', '3-BPM5069', '4-BPM5069', '5-BPM5069'], revision: 5 })
      const state = database.getState()
      expect(state.models).toMatchObject([{ code: '5069', lastSerial: 5 }])
      expect(state.parts.map((item) => item.units)).toEqual([5, 5])
      expect(state.audit[0]).toMatchObject({ role: 'Director', machineCode: '5069', reason: 'Client ordered two more', changes: [{ field: 'Machines', before: '3 (1-BPM5069 – 3-BPM5069)', after: '5 (1-BPM5069 – 5-BPM5069)' }] })
      expect(database.getNotifications().map((notice) => [notice.role, notice.type, notice.severity])).toEqual([['ppc', 'machines-changed', 'warning'], ['assembly', 'machines-changed', 'info']])
      expect(database.getNotifications()[0].body).toBe('director user changed the order from 3 to 5. Required quantities follow; 1 part already ordered is short and needs a re-order once received.')
      expect((await app.inject({ url: '/api/projects/5069/machines', headers: director })).json()).toMatchObject({ serialPrefix: 'BPM', machines: [{ name: '1-BPM5069', status: 'Not started' }, { name: '2-BPM5069' }, { name: '3-BPM5069' }, { name: '4-BPM5069' }, { name: '5-BPM5069' }] })
      // PPC sees the part short and the unordered part grown.
      const ppc = (await app.inject({ url: '/api/workspace', headers: await signIn(app, 'ppc') })).json() as WorkflowState
      expect(ppc.parts.map((item) => [item.id, item.units])).toEqual([['a', 5], ['b', 5]])
    } finally { await app.close() }
  })

  it('removes the highest-numbered machines not building yet, never one that started, and never on a completed order', async () => {
    const started = { machineCode: '5069', assemblyCode: '001', status: 'In build' as const, startedAt: at, startedBy: 'Asha', revision: 1 }
    const database = workflowPool(world('Active', { assemblyBuilds: { '5069:001:3': { ...started, serial: 3 } } }))
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const one = (await app.inject({ url: '/api/projects/5069/machines/impact?count=1', headers: director })).json()
      expect(one.removed).toEqual(['2-BPM5069', '1-BPM5069'])
      expect(one.blocked).toBeUndefined()
      const shrink = await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload: { count: 2, revision: 4, confirm: true, reason: 'Client cancelled one machine' } })
      expect(shrink.statusCode, shrink.body).toBe(200)
      expect(database.getState().machines[0].serials).toEqual([1, 3])
      // Ordered pieces beyond the machines become spare: 6 ordered, 4 needed.
      expect(pieceLedger(database.getState().parts[0])).toMatchObject({ required: 4, originalPending: 4, shortfall: 0 })
      const blocked = (await app.inject({ url: '/api/projects/5069/machines/impact?count=0', headers: director }))
      expect(blocked.statusCode).toBe(400)
      expect(blocked.json().error).toBe('Machine count must be from 1 to 99.')
      const below = await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload: { count: 0, revision: 5, confirm: true, reason: 'Client cancelled the order' } })
      expect(below.statusCode).toBe(400)
      expect(below.json().error).toBe('Machine count must be from 1 to 99.')
      for (const count of [100, 2.5]) expect((await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload: { count, revision: 5, confirm: true, reason: 'Client changed the order' } })).statusCode).toBe(400)
      expect((await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload: { count: 3, revision: 5, confirm: true, reason: 'Client changed the order', extra: 1 } })).statusCode).toBe(400)
      // 3-BPM5069 is building: the order cannot go below one machine more than it.
      database.setState({ ...database.getState(), assemblyBuilds: { '5069:001:1': { ...started, serial: 1 }, '5069:001:3': { ...started, serial: 3 } } })
      const refused = await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: director, payload: { count: 1, revision: 5, confirm: true, reason: 'Client cancelled two machines' } })
      expect(refused.statusCode).toBe(409)
      expect(refused.json().error).toBe('1-BPM5069, 3-BPM5069 have started building, so the order needs at least 2 machines.')
    } finally { await app.close() }
    const completed = workflowPool(world('Completed'))
    const other = await testApp({ pool: completed.pool })
    try {
      const response = await other.app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: await signIn(other.app, 'director'), payload: { count: 4, revision: 4, confirm: true, reason: 'Client ordered one more' } })
      expect(response.json().error).toBe('A completed order keeps its machines.')
    } finally { await other.app.close() }
  })

  it('changes a draft without confirmation and waits for a pending email before changing an active order', async () => {
    const draft = workflowPool(world('Draft'))
    const first = await testApp({ pool: draft.pool })
    try {
      const response = await first.app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: await signIn(first.app, 'director'), payload: { count: 2, revision: 4 } })
      expect(response.statusCode, response.body).toBe(200)
      expect(draft.getNotifications()).toEqual([])
      // A draft needs no reason; its history row still says what happened.
      expect(draft.getState().audit[0]).toMatchObject({ reason: 'Machines changed' })
    } finally { await first.app.close() }

    const active = workflowPool(world())
    const second = await testApp({ pool: active.pool })
    try {
      const client = await active.pool.connect()
      await client.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', ['00000000-0000-4000-8000-000000000001', '5069', 'ORDER', 'V1', 'failed', 'PO-26-00002', JSON.stringify({ lines: [] })])
      client.release()
      const response = await second.app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: await signIn(second.app, 'director'), payload: { count: 4, revision: 4, confirm: true, reason: 'Client ordered one more' } })
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toMatch(/A purchase order email of this order is waiting/)
    } finally { await second.app.close() }
  })

  it('lets only the Director change machines', async () => {
    const database = workflowPool(world())
    const { app } = await testApp({ pool: database.pool })
    try {
      for (const role of ['designer', 'ppc', 'quality', 'assembly']) {
        const response = await app.inject({ method: 'POST', url: '/api/projects/5069/machines', headers: await signIn(app, role), payload: { count: 4, revision: 4, confirm: true } })
        expect(response.statusCode, role).toBe(403)
      }
    } finally { await app.close() }
  })
})
