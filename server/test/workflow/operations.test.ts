import { describe, expect, it } from 'vitest'
import { validateOperations } from '../../src/modules/workflow/application/operation-plan.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const material = { supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' }
const part = (): PartRecord => ({ id: 'part-1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'pdf', name: 'plate.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'In-house', material }, revision: 0 })

describe('operation-plan validation', () => {
  it('accepts one to five ordered operations with repeated machines and optional hours', () => {
    expect(validateOperations('P', [{ type: 'VMC', hoursPerPiece: '1.25' }, { type: 'VMC' }])).toEqual([{ type: 'VMC', hoursPerPiece: '1.25' }, { type: 'VMC', hoursPerPiece: '' }])
    expect(validateOperations('P', [])).toEqual([])
  })

  it('rejects unsupported types, gaps, malformed or excessive hours, and over five slots', () => {
    for (const operations of [[{ type: '' }], [{ type: 'Paint' }], [{ type: 'VMC', hoursPerPiece: '0' }], [{ type: 'VMC', hoursPerPiece: '-1' }], [{ type: 'VMC', hoursPerPiece: '1.234' }], [{ type: 'VMC', hoursPerPiece: 1 }], Array(6).fill({ type: 'VMC' })])
      expect(() => validateOperations('P', operations)).toThrow()
  })

  it('saves with PPC permission, preserves omissions, audits corrections and route reset, and rejects stale copies', async () => {
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status: 'Active' }], parts: [part()] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const ppc = await signIn(app, 'ppc')
      const designer = await signIn(app, 'designer')
      const save = (ppcValue: PartRecord['ppc'], reason = '', headers = ppc, revision?: number) => app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...database.getState().parts[0], ppc: ppcValue, revision: revision ?? database.getState().parts[0].revision }], reason } })
      expect((await save({ route: 'In-house', material, operations: [{ type: 'VMC', hoursPerPiece: '' }] }, '', designer)).statusCode).toBe(403)
      expect((await save({ route: 'In-house', material, operations: [{ type: 'VMC', hoursPerPiece: '' }] })).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations).toEqual([{ type: 'VMC', hoursPerPiece: '' }])
      expect((await save({ route: 'In-house', material })).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations).toHaveLength(1)
      expect((await save({ route: 'In-house', material, operations: [{ type: 'VMC', hoursPerPiece: '1.25' }] })).statusCode).toBe(200)
      expect((await save({ route: 'In-house', material, operations: [{ type: 'CNC', hoursPerPiece: '' }] })).statusCode).toBe(200)
      expect(database.getState().audit[0]).toMatchObject({ reason: '', role: 'PPC' })
      expect((await save({ route: 'In-house', material }, '', ppc, 0)).statusCode).toBe(409)
      expect((await save({ route: 'In-house', material, operations: [] })).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations).toBeUndefined()
      expect((await save({ route: 'In-house', material, operations: [{ type: 'Lathe', hoursPerPiece: '0.5' }] })).statusCode).toBe(200)
      expect((await save({ route: 'In-house', material: { ...material, supplier: 'Steel Works' }, operations: [{ type: 'VMC', hoursPerPiece: '1' }] })).statusCode).toBe(200)
      expect((await save({ route: 'In-house', material: { ...material, supplier: 'Other Works' }, operations: [{ type: 'CNC', hoursPerPiece: '2' }] })).statusCode).toBe(400)
      expect((await save({ route: 'In-house', material: { ...material, supplier: 'Other Works' }, operations: [{ type: 'CNC', hoursPerPiece: '2' }] }, 'Correct supplier')).statusCode).toBe(200)
      expect((await save({ route: 'Vendor' })).statusCode).toBe(400)
      expect((await save({ route: 'Vendor' }, 'Move to vendor')).statusCode).toBe(200)
      expect(database.getState().parts[0].ppc.operations).toBeUndefined()
      expect(database.getState().audit.some((event) => JSON.stringify(event).includes('operations'))).toBe(true)
    } finally { await app.close() }
  })

  it.each(['On hold', 'Completed'] as const)('keeps operation plans read-only on %s orders', async (status) => {
    const database = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Press', status }], parts: [part()] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const reply = await app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...part(), ppc: { route: 'In-house', material, operations: [{ type: 'VMC', hoursPerPiece: '1' }] } }], reason: '' } })
      expect(reply.statusCode).toBe(409)
      expect(database.getState().parts[0].ppc.operations).toBeUndefined()
    } finally { await app.close() }
  })
})
