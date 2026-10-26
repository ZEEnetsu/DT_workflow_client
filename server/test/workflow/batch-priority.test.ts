import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const at = '2026-10-01T00:00:00Z'
const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: at }
const copy = (id: string, machineCode: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc: { route: 'Unassigned' }, revision: 1, ...extra,
})
/** Model 5069 with two Active orders, each with its copy of the same two parts. */
const world = (): WorkflowState => ({
  ...emptyState(),
  machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5069-2', name: 'Bolt Press', status: 'Active' }],
  parts: [copy('a1', '5069', '5069-001-001'), copy('b1', '5069', '5069-001-002'), copy('a2', '5069-2', '5069-001-001'), copy('b2', '5069-2', '5069-001-002')],
})

async function setup() {
  const database = workflowPool(world())
  const { app } = await testApp({ pool: database.pool })
  const ppc = await signIn(app, 'ppc')
  const designer = await signIn(app, 'designer')
  const sent = async (id: string) => ((await app.inject({ url: '/api/workspace', headers: ppc })).json().parts as PartRecord[]).find((part) => part.id === id)!
  const savePpc = async (id: string, change: Record<string, unknown>, reason = 'Customer needs it first') =>
    app.inject({ method: 'POST', url: '/api/parts/batch', headers: ppc, payload: { sheet: 'PPC', reason, parts: [{ ...(await sent(id)), ...change }] } })
  const saveDesigner = async (id: string, change: Partial<PartRecord>) => {
    const item = ((await app.inject({ url: '/api/workspace', headers: designer })).json().designParts as PartRecord[]).find((part) => part.id === id)!
    return app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', parts: [{ ...item, ...change }], reason: 'Design update' } })
  }
  const stored = (id: string) => database.getState().parts.find((part) => part.id === id)!
  return { app, database, savePpc, saveDesigner, stored, sent }
}

describe('PPC priority for one batch', () => {
  it('stores PPC priority on that batch only, with a reason, and keeps the Designer value', async () => {
    const { app, database, savePpc, stored } = await setup()
    try {
      const unexplained = await savePpc('a1', { batchPriority: 'Urgent' }, '')
      expect(unexplained.statusCode).toBe(400)
      expect(unexplained.json().error).toBe('Enter a reason before correcting priority on 5069-001-001.')
      const response = await savePpc('a1', { batchPriority: 'urgent' })
      expect(response.statusCode, response.body).toBe(200)
      expect(stored('a1')).toMatchObject({ priority: 'Normal', batchPriority: 'Urgent', revision: 2 })
      expect(stored('a2').batchPriority).toBeUndefined()
      expect(database.getState().designParts!.find((part) => part.id === 'a1')!.priority).toBe('Normal')
      expect(response.json().events[0]).toMatchObject({ role: 'PPC', reason: 'Customer needs it first', changes: [{ field: 'batchPriority', before: 'null', after: '"Urgent"' }] })
    } finally { await app.close() }
  })

  it('keeps PPC priority when the Designer changes the part, while other batches follow the Designer', async () => {
    const { app, savePpc, saveDesigner, stored } = await setup()
    try {
      expect((await savePpc('a1', { batchPriority: 'Urgent' })).statusCode).toBe(200)
      const response = await saveDesigner('a1', { priority: 'High' })
      expect(response.statusCode, response.body).toBe(200)
      expect(stored('a1')).toMatchObject({ priority: 'High', batchPriority: 'Urgent' })
      expect(stored('a2')).toMatchObject({ priority: 'High' })
      expect(stored('a2').batchPriority).toBeUndefined()
      // The batch still saves afterwards: its design fields match the model.
      expect((await savePpc('a1', { ppc: { route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' } } })).statusCode).toBe(200)
      expect(stored('a1').batchPriority).toBe('Urgent')
    } finally { await app.close() }
  })

  it("goes back to following the Designer when PPC picks the Designer's value", async () => {
    const { app, savePpc, stored } = await setup()
    try {
      expect((await savePpc('a1', { batchPriority: 'High' })).statusCode).toBe(200)
      expect((await savePpc('a1', { batchPriority: 'Normal' })).statusCode).toBe(200)
      expect(stored('a1')).not.toHaveProperty('batchPriority')
      expect(stored('a1').priority).toBe('Normal')
    } finally { await app.close() }
  })

  it('still refuses a change to the Designer priority itself, and an unknown priority', async () => {
    const { app, savePpc } = await setup()
    try {
      const design = await savePpc('a1', { priority: 'Urgent' })
      expect(design.statusCode).toBe(403)
      expect(design.json().error).toBe('PPC cannot edit Designer fields.')
      expect((await savePpc('a1', { batchPriority: 'Soon' })).statusCode).toBe(400)
    } finally { await app.close() }
  })

  it('shows Quality the priority the batch works to', async () => {
    const { app, savePpc } = await setup()
    try {
      expect((await savePpc('b1', { batchPriority: 'Urgent' })).statusCode).toBe(200)
      const quality = await signIn(app, 'quality')
      const board = (await app.inject({ url: '/api/quality/board', headers: quality })).json() as { parts: { id: string; priority: string }[] }
      expect(board.parts.find((part) => part.id === 'b1')?.priority).toBe('Urgent')
      expect(board.parts.find((part) => part.id === 'b2')?.priority).toBe('Normal')
    } finally { await app.close() }
  })
})
