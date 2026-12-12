import { describe, expect, it } from 'vitest'
import { emptyState, type MachinistRecord, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const material = (assignedMachinist: string) => ({ supplier: 'Steel Works', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist })
const part = (assignedMachinist = '', id = 'p1'): PartRecord => ({ id, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${id.slice(1)}`, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'd.pdf', name: 'd.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'In-house', material: material(assignedMachinist) }, revision: 0 })
// Saved before machinist IDs and skills existed.
const legacy = (id: string, name: string, addedAt: string, removed = false) => ({ id, employeeId: `DT-${id}`, name, addedAt, addedBy: 'PPC', ...(removed ? { removedAt: '2026-10-01', removedBy: 'PPC' } : {}) }) as unknown as MachinistRecord

describe('PPC machinist directory', () => {
  it('links only an active Mechanist login and keeps that link unique', async () => {
    const database = workflowPool(emptyState(), { mechanistLogins: ['mechanist'] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const add = (name: string, accountLoginId: string) => app.inject({ method: 'POST', url: '/api/machinists', headers, payload: { name, skills: ['CNC'], accountLoginId } })
      expect((await add('Sanjay', 'mechanist')).json()).toMatchObject({ accountLoginId: 'mechanist' })
      expect((await add('Neha', 'MECHANIST')).statusCode).toBe(409)
      expect((await add('Neha', 'quality')).statusCode).toBe(400)
    } finally { await app.close() }
  })

  it('lets only PPC read and change the directory', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/machinists' })).statusCode).toBe(401)
      for (const role of ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/machinists', headers })).statusCode).toBe(role === 'ppc' ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/machinists', headers, payload: { name: `Person ${role}`, skills: ['VMC'] } })).statusCode).toBe(role === 'ppc' ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/machinists/x/restore', headers })).statusCode).toBe(role === 'ppc' ? 404 : 403)
      }
    } finally { await app.close() }
  })

  it('gives each new machinist the next MCH ID, checks every field and cleans what it stores', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const add = (payload: object) => app.inject({ method: 'POST', url: '/api/machinists', headers, payload })
      const sanjay = (await add({ name: ' Sanjay Kumar ', skills: ['Lathe', 'VMC', 'Lathe'], phone: ' +91 98765 43210 ', email: 'Sanjay@Denso.EXAMPLE' })).json()
      expect(sanjay).toMatchObject({ code: 'MCH-001', name: 'Sanjay Kumar', skills: ['VMC', 'Lathe'], phone: '+91 98765 43210', email: 'Sanjay@denso.example', addedBy: 'ppc user', revision: 0 })
      const neha = (await add({ name: 'Neha Joshi', skills: ['Welding'] })).json()
      expect(neha.code).toBe('MCH-002')
      expect(neha).not.toHaveProperty('phone')
      const refused = async (payload: object) => { const response = await add(payload); expect(response.statusCode).toBe(400); return response.json().error as string }
      expect(await refused({ name: 'No Skills', skills: [] })).toContain('Choose at least one skill.')
      expect(await refused({ name: 'Painter', skills: ['Paint'] })).toContain('"Paint" is not a listed skill.')
      expect(await refused({ name: '', skills: ['VMC'] })).toMatch(/Name/)
      expect(await refused({ name: 'Bad Phone', skills: ['VMC'], phone: '12' })).toMatch(/phone number/i)
      expect(await refused({ name: 'Bad Email', skills: ['VMC'], email: 'not-an-email' })).toMatch(/email/i)
      expect(await refused({ name: 'Typed ID', skills: ['VMC'], employeeId: 'DT-9' })).toMatch(/Unknown field/)
      expect((await add({ name: 'sanjay kumar', skills: ['CNC'] })).statusCode).toBe(409)
      // A deleted machinist's ID is never given again.
      await app.inject({ method: 'DELETE', url: `/api/machinists/${neha.id}`, headers })
      expect((await add({ name: 'Imran Shaikh', skills: ['Tapping'] })).json().code).toBe('MCH-003')
    } finally { await app.close() }
  })

  it('edits details with a revision check, records only what changed and carries a rename to assigned parts', async () => {
    const roster: MachinistRecord[] = [
      { id: 'm1', code: 'MCH-001', name: 'Arvind Patel', skills: ['VMC'], addedAt: '', addedBy: 'PPC' },
      { id: 'm2', code: 'MCH-002', name: 'Neha Joshi', skills: ['Lathe'], addedAt: '', addedBy: 'PPC' },
    ]
    const database = workflowPool({ ...emptyState(), machinists: roster, machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part('Arvind Patel', 'p1'), part('Someone Else', 'p2')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const edit = (id: string, payload: object) => app.inject({ method: 'PUT', url: `/api/machinists/${id}`, headers, payload })
      const saved = await edit('m1', { name: 'Arvind K Patel', skills: ['VMC', 'CNC'], phone: '9876543210', email: '', revision: 0 })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({ code: 'MCH-001', name: 'Arvind K Patel', skills: ['VMC', 'CNC'], phone: '9876543210', revision: 1, updatedBy: 'ppc user' })
      const parts = database.getState().parts.map((item) => (item.ppc.material as { assignedMachinist: string }).assignedMachinist)
      expect(parts).toEqual(['Arvind K Patel', 'Someone Else'])
      const history = (await app.inject({ method: 'GET', url: '/api/machinists', headers })).json().history
      expect(history[0]).toMatchObject({ reason: 'Machinist edited', machinistId: 'm1' })
      expect(history[0].changes.map((change: { field: string }) => change.field)).toEqual(['name', 'skills', 'phone', 'assignments'])
      expect((await edit('m1', { name: 'Arvind K Patel', skills: ['VMC', 'CNC'], phone: '9876543210', email: '', revision: 0 })).statusCode).toBe(409)
      expect((await edit('m1', { name: 'Arvind K Patel', skills: ['CNC', 'VMC'], phone: '9876543210', email: '', revision: 1 })).json().error).toBe('Nothing changed.')
      expect((await edit('m1', { name: 'neha joshi', skills: ['VMC'], revision: 1 })).statusCode).toBe(409)
      expect((await edit('m1', { name: 'Arvind', skills: [], revision: 1 })).statusCode).toBe(400)
      // Optional contact details can be cleared.
      expect((await edit('m1', { name: 'Arvind K Patel', skills: ['VMC', 'CNC'], phone: '', email: '', revision: 1 })).json()).not.toHaveProperty('phone')
      expect((await edit('missing', { name: 'X', skills: ['VMC'], revision: 0 })).statusCode).toBe(404)
    } finally { await app.close() }
  })

  it('deletes and restores machinists, keeping history and refusing a restore that would duplicate an active name', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const add = (name: string) => app.inject({ method: 'POST', url: '/api/machinists', headers, payload: { name, skills: ['VMC'] } })
      const sanjay = (await add('Sanjay Kumar')).json()
      const remove = () => app.inject({ method: 'DELETE', url: `/api/machinists/${sanjay.id}`, headers })
      const restore = () => app.inject({ method: 'POST', url: `/api/machinists/${sanjay.id}/restore`, headers })
      expect((await remove()).json()).toMatchObject({ removedBy: 'ppc user', revision: 1 })
      expect((await remove()).statusCode).toBe(409)
      expect((await app.inject({ method: 'PUT', url: `/api/machinists/${sanjay.id}`, headers, payload: { name: 'Sanjay', skills: ['VMC'], revision: 1 } })).statusCode).toBe(409)
      const restored = (await restore()).json()
      expect(restored).toMatchObject({ code: 'MCH-001', restoredBy: 'ppc user', revision: 2 })
      expect(restored).not.toHaveProperty('removedAt')
      expect((await restore()).statusCode).toBe(409)
      await remove()
      expect((await add('Sanjay Kumar')).json().code).toBe('MCH-002')
      expect((await restore()).statusCode).toBe(409)
      const roster = (await app.inject({ method: 'GET', url: '/api/machinists', headers })).json()
      expect(roster.history.map((event: { reason: string }) => event.reason)).toEqual(['Machinist added', 'Machinist deleted', 'Machinist restored', 'Machinist deleted', 'Machinist added'].reverse())
      expect(database.getEvents()).toHaveLength(5)
    } finally { await app.close() }
  })

  it('gives machinists saved before IDs existed an ID in the order they were added, and an empty skill list', () => {
    const state = { ...emptyState(), machinists: [legacy('b', 'Second', '2026-09-02'), { ...legacy('c', 'Coded', '2026-09-03'), code: 'MCH-004', skills: ['VMC'] }, legacy('a', 'First', '2026-09-01', true)] }
    const normalized = normalizeState(state)
    expect(normalized.machinists!.map((person) => [person.name, person.code, person.skills])).toEqual([['Second', 'MCH-006', []], ['Coded', 'MCH-004', ['VMC']], ['First', 'MCH-005', []]])
    expect(normalized.machinists![0].employeeId).toBe('DT-b')
    expect(normalizeState(normalized)).toBe(normalized)
  })

  it('keeps a deleted machinist on existing parts while blocking new PPC assignments', async () => {
    const roster = [legacy('m1', 'Arvind Patel', ''), legacy('m2', 'Imran Shaikh', '', true)]
    const database = workflowPool({ ...emptyState(), machinists: roster, machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part('Legacy Name')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'ppc')
      const save = (assignedMachinist: string, reason = 'Reassign') => app.inject({ method: 'POST', url: '/api/parts/batch', headers, payload: { sheet: 'PPC', parts: [{ ...database.getState().parts[0], ppc: { route: 'In-house', material: { ...material(assignedMachinist), supplier: 'New supplier' } } }], reason } })
      expect((await save('Legacy Name', 'Supplier update')).statusCode).toBe(200)
      expect((await save('Imran Shaikh')).json().error).toContain('machinist roster')
      expect((await save('Not On Roster')).statusCode).toBe(400)
      expect((await save('Arvind Patel')).statusCode).toBe(403)
      expect((database.getState().parts[0].ppc.material as { assignedMachinist: string }).assignedMachinist).toBe('Legacy Name')
      const workspace = (await app.inject({ method: 'GET', url: '/api/workspace', headers })).json()
      expect(workspace.machinists.map((person: MachinistRecord) => person.code)).toEqual(['MCH-001', 'MCH-002'])
      const designer = (await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'designer') })).json()
      expect(designer.machinists).toEqual([])
    } finally { await app.close() }
  })
})
