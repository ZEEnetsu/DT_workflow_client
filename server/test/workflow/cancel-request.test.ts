import { describe, expect, it } from 'vitest'
import { openReminders } from '../../src/modules/notifications/domain/reminders.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { vendorProfile } from '../../src/modules/workflow/http/vendor.routes.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const at = '2026-10-05T05:00:00.000Z'
const NOW = new Date('2026-10-12T04:30:00Z')
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const asked = { 'VEN-001': at, 'VEN-002': at }
const flow = (extra: Record<string, unknown> = {}) => ({
  selectedVendorCodes: ['VEN-001', 'VEN-002'], rfqSubject: 'RFQ', rfqBody: 'Quote', rfqSentAt: at, rfqSentTo: asked,
  quotes: [{ vendorCode: 'VEN-001', price: '900', expectedDate: '2026-11-01' }, { vendorCode: 'VEN-002', price: '950', expectedDate: '2026-11-03' }],
  orderDate: '', deliveryStatus: 'Not ordered', ...extra,
})
const chosen = flow({ winningVendorCode: 'VEN-001', winnerChosenAt: at })
const ordered = flow({ winningVendorCode: 'VEN-001', winnerChosenAt: at, orderSentAt: at, orderDate: '2026-10-05', poNumber: 'PO-26-00004', deliveryStatus: 'Ordered' })
const part = (id: string, partNo: string, ppc: PartRecord['ppc']): PartRecord => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName: `Part ${id}`, assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc, revision: 2,
})
const world = (status: 'Active' | 'Completed' | 'Draft', ...parts: PartRecord[]): WorkflowState => ({
  ...emptyState(), vendors: [{ code: 'VEN-001', name: 'Apex Precision', email: 'apex@example.test' }, { code: 'VEN-002', name: 'Meridian Toolcraft', email: 'meridian@example.test' }],
  machines: [{ code: '5069', name: 'Bolt Press', status, publishedAt: at }], parts,
})

describe('PPC cancellation requests', () => {
  it('asks the Director once, with a reason, and the notice stays open until the parts are received', async () => {
    const database = workflowPool(world('Active', part('a', '5069-001-001', { route: 'Vendor', vendor: ordered }), part('b', '5069-001-002', { route: 'Vendor', vendor: chosen })))
    const { app } = await testApp({ pool: database.pool })
    try {
      // One sign-in per role: the login rate limit allows only a few.
      const sessions: Record<string, Awaited<ReturnType<typeof signIn>>> = {}
      const ask = async (role: string, id: string, payload: unknown) => app.inject({ method: 'POST', url: `/api/parts/${id}/cancel-request`, headers: sessions[role] ??= await signIn(app, role), payload })
      expect((await ask('director', 'a', { reason: 'Late', revision: 2 })).statusCode).toBe(403)
      expect((await ask('quality', 'a', { reason: 'Late', revision: 2 })).statusCode).toBe(403)
      expect((await ask('ppc', 'a', { reason: '  ', revision: 2 })).json().error).toBe('Reason is required.')
      expect((await ask('ppc', 'a', { reason: 'x', revision: 2 })).json().error).toBe('Write a short reason in words (at least 4 characters).')
      expect((await ask('ppc', 'a', { reason: 'Late\u202e', revision: 2 })).json().error).toBe('Reason contains hidden characters. Retype it.')
      expect((await ask('ppc', 'a', { reason: 'Vendor cannot hold the date', revision: 2, urgent: true })).statusCode).toBe(400)
      expect((await ask('ppc', 'a', { reason: 'Late', revision: 1 })).statusCode).toBe(409)
      const asked = await ask('ppc', 'a', { reason: 'Vendor cannot hold the date', revision: 2 })
      expect(asked.statusCode, asked.body).toBe(200)
      const state = database.getState()
      const saved = state.parts.find((item) => item.id === 'a')!
      expect(saved.revision).toBe(3)
      expect(saved.ppc.vendor).toMatchObject({ winningVendorCode: 'VEN-001', poNumber: 'PO-26-00004', cancelRequest: { by: 'ppc user', reason: 'Vendor cannot hold the date' } })
      expect(state.audit[0]).toMatchObject({ partId: 'a', role: 'PPC', reason: 'Vendor cannot hold the date', changes: [{ field: 'Cancellation request', before: '', after: 'Apex Precision · PO-26-00004' }] })
      expect(database.getEvents()).toHaveLength(1)
      const [notice] = database.getNotifications()
      expect(notice).toMatchObject({
        role: 'director', kind: 'reminder', type: 'cancel-requested', severity: 'warning', dedupe_key: 'cancel-requested:a', link: '/director/projects/5069?line=a', machine_code: '5069',
        title: 'Cancellation requested: 5069-001-001 from Apex Precision', body: '5069 · #1 · Bolt Press · PO-26-00004. ppc user asks: Vendor cannot hold the date',
      })
      // Asked once; a chosen vendor whose PO is not sent yet can be asked about too.
      expect((await ask('ppc', 'a', { reason: 'Again', revision: 3 })).json().error).toBe('Cancellation of 5069-001-001 was already requested.')
      expect((await ask('ppc', 'b', { reason: 'Wrong vendor', revision: 2 })).statusCode).toBe(200)

      // The reminder job rebuilds the same notice while the request stands, so it is not resolved.
      const rebuilt = openReminders(database.getState(), [], NOW).filter((item) => item.type === 'cancel-requested')
      expect(rebuilt.map((item) => item.dedupeKey)).toEqual(['cancel-requested:a', 'cancel-requested:b'])
      expect(rebuilt[0]).toMatchObject({ title: notice.title, body: notice.body, link: notice.link, kind: 'reminder', role: 'director' })

      // Receiving the parts ends the request; the job then resolves the notice it no longer rebuilds.
      const current = database.getState().parts.find((item) => item.id === 'a')!
      const received = { ...current, ppc: { ...current.ppc, vendor: { ...current.ppc.vendor as object, deliveryStatus: 'Received' } } }
      const save = await app.inject({ method: 'POST', url: '/api/parts/batch', headers: sessions.ppc, payload: { sheet: 'PPC', parts: [received], reason: '' } })
      expect(save.statusCode, save.body).toBe(200)
      expect(database.getState().parts.find((item) => item.id === 'a')!.ppc.vendor).not.toHaveProperty('cancelRequest')
      expect(openReminders(database.getState(), [], NOW).filter((item) => item.type === 'cancel-requested').map((item) => item.dedupeKey)).toEqual(['cancel-requested:b'])
    } finally { await app.close() }
  })

  it('refuses lines with nothing to cancel and orders that are not active', async () => {
    const received = { ...ordered, deliveryStatus: 'Received', receivedDate: '2026-10-09' }
    const database = workflowPool(world('Active', part('a', '5069-001-001', { route: 'Vendor', vendor: flow() }), part('b', '5069-001-002', { route: 'Vendor', vendor: received }), part('c', '5069-001-003', { route: 'Unassigned' })))
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const ask = (id: string) => app.inject({ method: 'POST', url: `/api/parts/${id}/cancel-request`, headers: ppc, payload: { reason: 'Late', revision: 2 } })
      for (const id of ['a', 'b', 'c']) expect((await ask(id)).json().error).toMatch(/has no chosen vendor or open purchase order to cancel/)
      expect((await ask('missing')).statusCode).toBe(404)
      // Draft and Completed orders take no requests.
      for (const status of ['Completed', 'Draft'] as const) {
        database.setState(world(status, part('a', '5069-001-001', { route: 'Vendor', vendor: ordered })))
        expect((await ask('a')).json().error).toBe('Only an active order\'s vendor lines can be cancelled.')
      }
      expect(database.getNotifications()).toEqual([])
    } finally { await app.close() }
  })

  it('rebuilds no notice on a completed order', () => {
    const request = { at, by: 'ppc user', byId: 'u', reason: 'Late' }
    expect(openReminders(world('Completed', part('a', '5069-001-001', { route: 'Vendor', vendor: { ...ordered, cancelRequest: request } })), [], NOW).filter((item) => item.type === 'cancel-requested')).toEqual([])
  })
})

describe('cancelled orders on the vendor profile', () => {
  it('marks only the cancelled vendor; the others of that order read as not selected, whatever route the part took next', () => {
    const cancellation = { id: 'c1', kind: 'PO' as const, vendorCode: 'VEN-001', reason: 'Vendor cannot hold the date', by: 'director user', byId: 'd' }
    const history = [{ flow: ordered as never, archivedAt: '2026-10-08T00:00:00Z', archivedBy: 'director user', reason: 'Cancelled' as const, cancellation }]
    const state = world('Active', part('a', '5069-001-001', { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' }, vendorHistory: history }))
    const [cancelled] = vendorProfile(state, 'VEN-001', '2026-10-12').parts
    expect(cancelled).toMatchObject({ key: 'a:PO-26-00004', winner: true, poNumber: 'PO-26-00004', archived: true, archiveReason: 'Cancelled', cancelled: true })
    const [other] = vendorProfile(state, 'VEN-002', '2026-10-12').parts
    expect(other).toMatchObject({ key: 'a:2026-10-08T00:00:00Z', winner: false, otherWinner: true, archived: true, archiveReason: 'Cancelled' })
    expect(other).not.toHaveProperty('cancelled')
  })
})
