import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const material = (assignedMachinist: string) => ({ supplier: 'Steel Works', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist })
const part = (assignedMachinist = ''): PartRecord => ({ id: 'p1', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'd.pdf', name: 'd.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'In-house', material: material(assignedMachinist) }, revision: 0 })

describe('PPC machinist roster', () => {
  it('lets only PPC read and change the roster', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/machinists' })).statusCode).toBe(401)
      for (const role of ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/machinists', headers })).statusCode).toBe(role === 'ppc' ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/machinists', headers, payload: { employeeId: `E-${role}`, name: `Person ${role}` } })).statusCode).toBe(role === 'ppc' ? 200 : 403)
      }
    } finally { await app.close() }
  })

  it('adds machinists with unique employee IDs and names, removes them and keeps history', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const add = (payload: object) => app.inject({ method: 'POST', url: '/api/machinists', headers, payload })
      const sanjay = (await add({ employeeId: 'DT-104', name: 'Sanjay Kumar' })).json()
      expect(sanjay).toMatchObject({ employeeId: 'DT-104', name: 'Sanjay Kumar', addedBy: 'ppc user' })
      expect((await add({ employeeId: 'dt-104', name: 'Someone Else' })).statusCode).toBe(409)
      expect((await add({ employeeId: 'DT-105', name: 'sanjay kumar' })).statusCode).toBe(409)
      expect((await add({ employeeId: '', name: 'Nameless' })).statusCode).toBe(400)
      expect((await app.inject({ method: 'DELETE', url: `/api/machinists/${sanjay.id}`, headers })).json()).toMatchObject({ removedBy: 'ppc user' })
      expect((await app.inject({ method: 'DELETE', url: `/api/machinists/${sanjay.id}`, headers })).statusCode).toBe(409)
      // A removed employee ID can be added again as a new roster entry.
      expect((await add({ employeeId: 'DT-104', name: 'Sanjay Kumar' })).statusCode).toBe(200)
      const roster = (await app.inject({ method: 'GET', url: '/api/machinists', headers })).json()
      expect(roster.machinists).toHaveLength(2)
      expect(roster.history.map((event: { reason: string }) => event.reason)).toEqual(['Machinist added', 'Machinist removed', 'Machinist added'])
      expect(database.getEvents()).toHaveLength(3)
    } finally { await app.close() }
  })

  it('assigns only active roster names but keeps a removed machinist on existing parts', async () => {
    const roster = [
      { id: 'm1', employeeId: 'DT-1', name: 'Arvind Patel', addedAt: '', addedBy: 'PPC' },
      { id: 'm2', employeeId: 'DT-2', name: 'Imran Shaikh', addedAt: '', addedBy: 'PPC', removedAt: '2026-10-01', removedBy: 'PPC' },
    ]
    const database = workflowPool({ ...emptyState(), machinists: roster, machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part('Legacy Name')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const save = (assignedMachinist: string, reason = 'Reassign') => app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...database.getState().parts[0], ppc: { route: 'In-house', material: { ...material(assignedMachinist), supplier: 'New supplier' } } }], reason } })
      expect((await save('Legacy Name', 'Supplier update')).statusCode).toBe(200)
      expect((await save('Imran Shaikh')).json().error).toContain('machinist roster')
      expect((await save('Not On Roster')).statusCode).toBe(400)
      expect((await save('Arvind Patel')).statusCode).toBe(200)
      expect((database.getState().parts[0].ppc.material as { assignedMachinist: string }).assignedMachinist).toBe('Arvind Patel')
      const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers })).json()
      expect(workspace.machinists).toHaveLength(2)
      const designer = (await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'designer') })).json()
      expect(designer.machinists).toEqual([])
    } finally { await app.close() }
  })
})
