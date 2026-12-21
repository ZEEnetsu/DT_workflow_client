import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type EmployeeRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { empIdIssue } from '../../src/shared/domain/input-rules.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

// Saved before name parts and the role list existed: one name and a typed role.
const asha = { id: '11111111-1111-4111-8111-111111111111', empId: 'EMP-001', name: 'Asha Patil', role: 'Stores', phone: '+91 98200 11111', status: 'Active', revision: 0, addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director' } as unknown as EmployeeRecord
const gone = { id: '22222222-2222-4222-8222-222222222222', empId: 'EMP-002', name: 'Ravi Kumar', role: 'Helper', status: 'Active', revision: 3, addedAt: '2026-11-01T05:00:00.000Z', addedBy: 'Director', removedAt: '2026-12-02T05:00:00.000Z', removedBy: 'Director' } as unknown as EmployeeRecord
const fixture = (): WorkflowState => ({ ...emptyState(), employees: [asha, gone] })
const complete = { firstName: 'Nisha', middleName: '', lastName: 'Rao', role: 'quality', email: 'nisha@denso.in', phone: '9876543210', address: '' }

describe('employee directory', () => {
  it('checks the EMP Id as typed', () => {
    expect(empIdIssue('EMP-014')).toBeUndefined()
    expect(empIdIssue('DT/2026_07')).toBeUndefined()
    expect(empIdIssue('')).toBe('EMP Id is required.')
    expect(empIdIssue('EMP 14')).toMatch(/no spaces/)
    expect(empIdIssue('---')).toBe('EMP Id needs letters or digits.')
    expect(empIdIssue('E'.repeat(21))).toBe('EMP Id can be at most 20 characters.')
  })

  it('gives older records name parts and a listed role, keeping a role that matches none to be picked', () => {
    const odd = { ...asha, id: 'x', empId: 'EMP-003', name: 'Prakash', role: 'CNC Operator lead' } as unknown as EmployeeRecord
    const long = { ...asha, id: 'y', empId: 'EMP-004', name: ' Sri  Lakshmi  Devi Rao ', role: 'mechanist' } as unknown as EmployeeRecord
    const normalized = normalizeState({ ...fixture(), employees: [asha, gone, odd, long] })
    expect(normalized.employees!.map(({ firstName, middleName, lastName, name, role, legacyRole }) => ({ firstName, middleName, lastName, name, role, legacyRole }))).toEqual([
      { firstName: 'Asha', middleName: undefined, lastName: 'Patil', name: 'Asha Patil', role: 'stores', legacyRole: undefined },
      { firstName: 'Ravi', middleName: undefined, lastName: 'Kumar', name: 'Ravi Kumar', role: 'helper', legacyRole: undefined },
      { firstName: 'Prakash', middleName: undefined, lastName: undefined, name: 'Prakash', role: undefined, legacyRole: 'CNC Operator lead' },
      { firstName: 'Sri', middleName: 'Lakshmi Devi', lastName: 'Rao', name: 'Sri Lakshmi Devi Rao', role: 'machinist', legacyRole: undefined },
    ])
    expect(normalizeState(normalized)).toBe(normalized)
  })

  it('belongs to the Director: other roles cannot read or change them, and the workspace never carries them', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc'), designer = await signIn(app, 'designer')
      expect((await app.inject({ method: 'GET', url: '/api/employees', headers: ppc })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/api/employees', headers: ppc, payload: { empId: 'EMP-009', ...complete } })).statusCode).toBe(403)
      const list = await app.inject({ method: 'GET', url: '/api/employees', headers: director })
      expect(list.statusCode).toBe(200)
      expect(list.json().employees.map((person: EmployeeRecord) => [person.empId, person.firstName, person.role])).toEqual([['EMP-001', 'Asha', 'stores'], ['EMP-002', 'Ravi', 'helper']])
      await app.inject({ method: 'POST', url: `/api/employees/${asha.id}/status`, headers: director, payload: { status: 'On hold', revision: 0 } })
      for (const headers of [ppc, designer]) {
        const workspace = await app.inject({ method: 'GET', url: '/api/workspace', headers })
        expect(workspace.statusCode).toBe(200)
        expect(workspace.json().employees).toBeUndefined()
        expect(workspace.json().audit.some((event: { employeeId?: string }) => event.employeeId)).toBe(false)
      }
    } finally { await app.close() }
  })

  it('adds an employee: first and last name, a listed role, email and phone required; a unique EMP Id; history', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const add = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/employees', headers: director, payload })
      const missing = await add({ empId: '', firstName: '', lastName: '', role: 'Stores lead' })
      expect(missing.statusCode).toBe(400)
      for (const message of ['EMP Id is required.', 'First name is required.', 'Last name is required.', 'Choose a role from the list.', 'Email is required.', 'Phone number is required.']) expect(missing.json().error).toContain(message)
      expect((await add({ empId: 'EMP-010', ...complete, email: 'not-an-email' })).json().error).toMatch(/valid email/)
      expect((await add({ empId: 'EMP-010', ...complete, name: 'Nisha Rao' })).json().error).toMatch(/Unknown field/)
      // Taken in any case, and a deleted record keeps its EMP Id.
      expect((await add({ empId: 'emp-001', ...complete })).json().error).toBe('EMP Id EMP-001 already belongs to Asha Patil. Each EMP Id is used once.')
      expect((await add({ empId: 'EMP-002', ...complete })).json().error).toContain('Ravi Kumar (deleted)')
      const added = await add({ empId: ' EMP-010 ', firstName: '  Nisha ', middleName: ' K ', lastName: 'Rao ', role: 'quality', email: 'Nisha@Denso.IN', phone: ' 98765 43210 ', address: 'Plot 4,\r\nMIDC Pune\n' })
      expect(added.statusCode).toBe(200)
      expect(added.json()).toMatchObject({ empId: 'EMP-010', firstName: 'Nisha', middleName: 'K', lastName: 'Rao', name: 'Nisha K Rao', role: 'quality', email: 'Nisha@denso.in', phone: '98765 43210', address: 'Plot 4,\nMIDC Pune', status: 'Active', revision: 0 })
      const event = database.getState().audit[0]
      expect(event).toMatchObject({ reason: 'Employee added', employeeId: added.json().id, role: 'Director', partId: null })
      expect(event.changes).toEqual([
        { field: 'EMP Id', before: null, after: 'EMP-010' }, { field: 'First name', before: null, after: 'Nisha' }, { field: 'Middle name', before: null, after: 'K' }, { field: 'Last name', before: null, after: 'Rao' },
        { field: 'Role', before: null, after: 'Quality' }, { field: 'Email', before: null, after: 'Nisha@denso.in' }, { field: 'Phone', before: null, after: '98765 43210' }, { field: 'Address', before: null, after: 'Plot 4,\nMIDC Pune' },
      ])
      expect(database.getEvents().at(-1)?.[5]).toBe('Employee added')
    } finally { await app.close() }
  })

  it('edits details but never the EMP Id, asks an older record for what it lacks, guards the revision and lists the changes', async () => {
    const database = workflowPool(fixture())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const edit = (payload: Record<string, unknown>, id = asha.id) => app.inject({ method: 'PUT', url: `/api/employees/${id}`, headers: director, payload })
      const same = { firstName: 'Asha', lastName: 'Patil', role: 'stores', phone: '+91 98200 11111' }
      expect((await edit({ ...same, empId: 'EMP-099', email: 'asha@denso.in', revision: 0 })).json().error).toBe('EMP Id cannot be changed after it is saved.')
      // The older record has no email yet: an edit needs one.
      expect((await edit({ ...same, revision: 0 })).json().error).toBe('Email is required.')
      expect((await edit({ ...same, email: 'asha@denso.in', revision: 4 })).statusCode).toBe(409)
      const saved = await edit({ ...same, empId: 'EMP-001', role: 'supervisor', email: 'asha@denso.in', revision: 0 })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({ empId: 'EMP-001', role: 'supervisor', email: 'asha@denso.in', revision: 1, updatedBy: 'director user' })
      expect(database.getState().audit[0].changes).toEqual([{ field: 'Role', before: 'Stores', after: 'Supervisor' }, { field: 'Email', before: null, after: 'asha@denso.in' }])
      expect((await edit({ ...same, role: 'supervisor', email: 'asha@denso.in', revision: 1 })).json().error).toBe('Nothing changed.')
      expect((await edit({ ...complete, revision: 3 }, gone.id)).json().error).toBe('This employee was deleted. Restore them before editing.')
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
