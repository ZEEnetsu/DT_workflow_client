import { describe, expect, it } from 'vitest'
import { emptyState, type EmployeeRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { empIdIssue } from '../../src/shared/domain/input-rules.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const asha: EmployeeRecord = { id: '11111111-1111-4111-8111-111111111111', empId: 'EMP-001', name: 'Asha Patil', role: 'Stores', phone: '+91 98200 11111', status: 'Active', revision: 0, addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director' }
const gone: EmployeeRecord = { id: '22222222-2222-4222-8222-222222222222', empId: 'EMP-002', name: 'Ravi Kumar', role: 'Helper', status: 'Active', revision: 3, addedAt: '2026-11-01T05:00:00.000Z', addedBy: 'Director', removedAt: '2026-12-02T05:00:00.000Z', removedBy: 'Director' }
const fixture = (): WorkflowState => ({ ...emptyState(), employees: [asha, gone] })

describe('employee records', () => {
  it('checks the EMP Id as typed', () => {
    expect(empIdIssue('EMP-014')).toBeUndefined()
    expect(empIdIssue('DT/2026_07')).toBeUndefined()
    expect(empIdIssue('')).toBe('EMP Id is required.')
    expect(empIdIssue('EMP 14')).toMatch(/no spaces/)
    expect(empIdIssue('---')).toBe('EMP Id needs letters or digits.')
    expect(empIdIssue('E'.repeat(21))).toBe('EMP Id can be at most 20 characters.')
  })

  it('belongs to the Director: other roles cannot read or change them, and the workspace never carries them', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc'), designer = await signIn(app, 'designer')
      expect((await app.inject({ method: 'GET', url: '/api/employees', headers: ppc })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/api/employees', headers: ppc, payload: { empId: 'EMP-009', name: 'X Y', role: 'Helper' } })).statusCode).toBe(403)
      const list = await app.inject({ method: 'GET', url: '/api/employees', headers: director })
      expect(list.statusCode).toBe(200)
      expect(list.json().employees.map((person: EmployeeRecord) => person.empId)).toEqual(['EMP-001', 'EMP-002'])
      await app.inject({ method: 'POST', url: '/api/employees/11111111-1111-4111-8111-111111111111/status', headers: director, payload: { status: 'On hold', revision: 0 } })
      for (const headers of [ppc, designer]) {
        const workspace = await app.inject({ method: 'GET', url: '/api/workspace', headers })
        expect(workspace.statusCode).toBe(200)
        expect(workspace.json().employees).toBeUndefined()
        expect(workspace.json().audit.some((event: { employeeId?: string }) => event.employeeId)).toBe(false)
      }
    } finally { await app.close() }
  })

  it('adds an employee with a unique EMP Id, cleans the fields and records the history', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const add = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/employees', headers: director, payload })
      const missing = await add({ empId: '', name: '', role: 'x' })
      expect(missing.statusCode).toBe(400)
      expect(missing.json().error).toContain('EMP Id is required.')
      expect(missing.json().error).toContain('Name is required.')
      expect(missing.json().error).toContain('Role needs at least 2 characters.')
      expect((await add({ empId: 'EMP-010', name: 'Nisha', role: 'Quality', email: 'not-an-email' })).statusCode).toBe(400)
      // Taken in any case, and a deleted record keeps its EMP Id.
      expect((await add({ empId: 'emp-001', name: 'Someone', role: 'Helper' })).json().error).toBe('EMP Id EMP-001 already belongs to Asha Patil. Each EMP Id is used once.')
      expect((await add({ empId: 'EMP-002', name: 'Someone', role: 'Helper' })).json().error).toContain('Ravi Kumar (deleted)')
      const added = await add({ empId: ' EMP-010 ', name: '  Nisha   Rao ', role: 'Quality', email: 'Nisha@Denso.IN', phone: '', address: 'Plot 4,\r\nMIDC Pune\n' })
      expect(added.statusCode).toBe(200)
      expect(added.json()).toMatchObject({ empId: 'EMP-010', name: 'Nisha Rao', role: 'Quality', email: 'Nisha@denso.in', address: 'Plot 4,\nMIDC Pune', status: 'Active', revision: 0 })
      expect(added.json().phone).toBeUndefined()
      const event = database.getState().audit[0]
      expect(event).toMatchObject({ reason: 'Employee added', employeeId: added.json().id, role: 'Director', partId: null })
      expect(event.changes).toEqual([{ field: 'EMP Id', before: null, after: 'EMP-010' }, { field: 'Name', before: null, after: 'Nisha Rao' }, { field: 'Role', before: null, after: 'Quality' }, { field: 'Email', before: null, after: 'Nisha@denso.in' }, { field: 'Address', before: null, after: 'Plot 4,\nMIDC Pune' }])
      expect(database.getEvents().at(-1)?.[5]).toBe('Employee added')
    } finally { await app.close() }
  })

  it('edits details but never the EMP Id, guards the revision and lists the changes', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const edit = (payload: Record<string, unknown>, id = asha.id) => app.inject({ method: 'PUT', url: `/api/employees/${id}`, headers: director, payload })
      expect((await edit({ empId: 'EMP-099', name: 'Asha Patil', role: 'Stores', revision: 0 })).json().error).toBe('EMP Id cannot be changed after it is saved.')
      expect((await edit({ name: 'Asha Patil', role: 'Stores', phone: '+91 98200 11111', revision: 0 })).json().error).toBe('Nothing changed.')
      expect((await edit({ name: 'Asha P', role: 'Stores', revision: 4 })).statusCode).toBe(409)
      const saved = await edit({ empId: 'EMP-001', name: 'Asha Patil', role: 'Stores lead', phone: '', revision: 0 })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({ empId: 'EMP-001', role: 'Stores lead', revision: 1, updatedBy: 'director user' })
      expect(saved.json().phone).toBeUndefined()
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Role', before: 'Stores', after: 'Stores lead' }, { field: 'Phone', before: '+91 98200 11111', after: null }])
      expect((await edit({ name: 'Ravi', role: 'Helper', revision: 3 }, gone.id)).json().error).toBe('This employee was deleted. Restore them before editing.')
    } finally { await app.close() }
  })

  it('puts an employee on hold, makes them active, deletes and restores them', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const status = (status: string, revision: number) => app.inject({ method: 'POST', url: `/api/employees/${asha.id}/status`, headers: director, payload: { status, revision } })
      expect((await status('Active', 0)).json().error).toBe('Asha Patil is already active.')
      expect((await status('Gone', 0)).statusCode).toBe(400)
      const held = await status('On hold', 0)
      expect(held.json()).toMatchObject({ status: 'On hold', heldBy: 'director user', revision: 1 })
      expect(database.getState().audit[0]).toMatchObject({ reason: 'Employee put on hold', changes: [{ field: 'Status', before: 'Active', after: 'On hold' }] })
      const removed = await app.inject({ method: 'DELETE', url: `/api/employees/${asha.id}`, headers: director, payload: { revision: 1 } })
      expect(removed.json()).toMatchObject({ status: 'On hold', removedBy: 'director user', revision: 2 })
      expect((await status('Active', 2)).json().error).toBe('This employee was deleted. Restore them first.')
      expect((await app.inject({ method: 'DELETE', url: `/api/employees/${asha.id}`, headers: director, payload: { revision: 2 } })).json().error).toBe('This employee was already deleted.')
      // Restored with the status they had.
      const restored = await app.inject({ method: 'POST', url: `/api/employees/${asha.id}/restore`, headers: director, payload: { revision: 2 } })
      expect(restored.json()).toMatchObject({ status: 'On hold', restoredBy: 'director user', revision: 3 })
      expect(restored.json().removedAt).toBeUndefined()
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Status', before: 'Deleted', after: 'On hold' }])
      const active = await status('Active', 3)
      expect(active.json()).toMatchObject({ status: 'Active', revision: 4 })
      expect(active.json().heldAt).toBeUndefined()
      const list = await app.inject({ method: 'GET', url: '/api/employees', headers: director })
      expect(list.json().history.filter((event: { employeeId: string }) => event.employeeId === asha.id).map((event: { reason: string }) => event.reason))
        .toEqual(['Employee made active', 'Employee restored', 'Employee deleted', 'Employee put on hold'])
      expect((await app.inject({ method: 'POST', url: '/api/employees/99999999-9999-4999-8999-999999999999/restore', headers: director, payload: { revision: 0 } })).statusCode).toBe(404)
    } finally { await app.close() }
  })
})
