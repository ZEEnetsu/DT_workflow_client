import { describe, expect, it } from 'vitest'
import { normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState, type EmployeeRecord, type MachineJobRecord, type MachinistRecord, type PartRecord, type ShopMachineRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const material = (assignedMachinist: string) => ({ supplier: 'Steel Works', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist })
const part = (assignedMachinist = '', id = 'p1'): PartRecord => ({ id, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${id.slice(1)}`, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing: { id: 'd.pdf', name: 'd.pdf', type: 'PDF', attachedAt: '' }, ppc: { route: 'In-house', material: material(assignedMachinist) }, revision: 0 })
// Saved before machinist IDs and skills existed.
const legacy = (id: string, name: string, addedAt: string, removed = false) => ({ id, employeeId: `DT-${id}`, name, addedAt, addedBy: 'PPC', ...(removed ? { removedAt: '2026-10-01', removedBy: 'PPC' } : {}) }) as unknown as MachinistRecord
const person = (id: string, empId: string, firstName: string, lastName: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord =>
  ({ id, empId, firstName, lastName, name: `${firstName} ${lastName}`, role: 'machinist', email: `${firstName.toLowerCase()}@denso.in`, phone: '9876543210', status: 'Active', revision: 0, addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director', ...extra })
const machine = (id: string, code: string, machinistId: string | null): ShopMachineRecord => ({ id, code, type: 'VMC', status: 'Active', revision: 0, createdAt: '', createdBy: '', machinistId })
const arvind = person('e1', 'EMP-101', 'Arvind', 'Patel')
const neha = person('e2', 'EMP-102', 'Neha', 'Joshi', { status: 'On hold', heldAt: '2026-12-03T05:00:00.000Z', heldBy: 'Director' })
const old: MachinistRecord = { id: 'm1', code: 'MCH-001', name: 'Imran Shaikh', skills: ['VMC', 'CNC'], phone: '9123456780', employeeId: 'DT-7', addedAt: '2026-10-01', addedBy: 'PPC', revision: 2 }

describe('machinists come from the employee directory', () => {
  it('gives every Machinist employee an entry with their EMP Id, name and contacts, offered only while active', () => {
    const office = person('e3', 'EMP-103', 'Kiran', 'Rao', { role: 'office' })
    const state = normalizeState({ ...emptyState(), employees: [arvind, neha, office], machinists: [old] })
    expect(state.machinists!.map(({ id, code, name, employeeRef, inactive, removedAt, email }) => ({ id, code, name, employeeRef, inactive, removedAt, email }))).toEqual([
      { id: 'm1', code: 'MCH-001', name: 'Imran Shaikh', employeeRef: undefined, inactive: undefined, removedAt: undefined, email: undefined },
      { id: 'e1', code: 'EMP-101', name: 'Arvind Patel', employeeRef: 'e1', inactive: undefined, removedAt: undefined, email: 'arvind@denso.in' },
      { id: 'e2', code: 'EMP-102', name: 'Neha Joshi', employeeRef: 'e2', inactive: 'On hold', removedAt: '2026-12-03T05:00:00.000Z', email: 'neha@denso.in' },
    ])
    expect(normalizeState(state)).toBe(state)
    // A role change away from Machinist keeps the entry (and its skills) but stops offering it.
    const moved = normalizeState({ ...state, employees: [{ ...arvind, role: 'helper', updatedAt: '2026-12-05T05:00:00.000Z', updatedBy: 'Director' }, neha, office] })
    expect(moved.machinists!.find((entry) => entry.id === 'e1')).toMatchObject({ inactive: 'Not a machinist', removedAt: '2026-12-05T05:00:00.000Z' })
  })

  it('gives machinists saved before IDs existed an ID in the order they were added, and an empty skill list', () => {
    const state = { ...emptyState(), machinists: [legacy('b', 'Second', '2026-09-02'), { ...legacy('c', 'Coded', '2026-09-03'), code: 'MCH-004', skills: ['VMC'] }, legacy('a', 'First', '2026-09-01', true)] }
    const normalized = normalizeState(state)
    expect(normalized.machinists!.map((entry) => [entry.name, entry.code, entry.skills])).toEqual([['Second', 'MCH-006', []], ['Coded', 'MCH-004', ['VMC']], ['First', 'MCH-005', []]])
    expect(normalized.machinists![0].employeeId).toBe('DT-b')
    expect(normalizeState(normalized)).toBe(normalized)
  })

  it('lets PPC read the machinists and change only their skills', async () => {
    const database = workflowPool({ ...emptyState(), employees: [arvind, neha], machinists: [old] })
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/machinists' })).statusCode).toBe(401)
      for (const role of ['developer', 'director', 'designer', 'mechanist', 'quality']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/machinists', headers })).statusCode).toBe(403)
        expect((await app.inject({ method: 'PUT', url: '/api/machinists/e1/skills', headers, payload: { skills: ['VMC'], revision: 0 } })).statusCode).toBe(403)
      }
      const ppc = await signIn(app, 'ppc')
      // Adding, editing, deleting and restoring people belong to the Director now.
      expect((await app.inject({ method: 'POST', url: '/api/machinists', headers: ppc, payload: { name: 'X', skills: ['VMC'] } })).statusCode).toBe(404)
      expect((await app.inject({ method: 'DELETE', url: '/api/machinists/e1', headers: ppc })).statusCode).toBe(404)
      const roster = (await app.inject({ method: 'GET', url: '/api/machinists', headers: ppc })).json()
      expect(roster.machinists.map((entry: MachinistRecord) => entry.code)).toEqual(['MCH-001', 'EMP-101', 'EMP-102'])
      const skills = (id: string, payload: object) => app.inject({ method: 'PUT', url: `/api/machinists/${id}/skills`, headers: ppc, payload })
      const saved = await skills('e1', { skills: ['Lathe', 'VMC', 'Lathe'], revision: 0 })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({ code: 'EMP-101', skills: ['VMC', 'Lathe'], revision: 1, updatedBy: 'ppc user' })
      expect((await skills('e1', { skills: ['VMC', 'Lathe'], revision: 0 })).statusCode).toBe(409)
      expect((await skills('e1', { skills: ['Lathe', 'VMC'], revision: 1 })).json().error).toBe('Nothing changed.')
      expect((await skills('e1', { skills: [], revision: 1 })).json().error).toContain('Choose at least one skill.')
      expect((await skills('e1', { skills: ['Paint'], revision: 1 })).json().error).toContain('"Paint" is not a listed skill.')
      expect((await skills('e2', { skills: ['VMC'], revision: 0 })).json().error).toBe("Neha Joshi is on hold, so their skills can't be changed.")
      expect((await skills('m1', { skills: ['CNC'], revision: 2 })).json()).toMatchObject({ code: 'MCH-001', skills: ['CNC'], revision: 3 })
      expect((await skills('missing', { skills: ['VMC'], revision: 0 })).statusCode).toBe(404)
      const history = (await app.inject({ method: 'GET', url: '/api/machinists', headers: ppc })).json().history
      expect(history[1]).toMatchObject({ reason: 'Skills changed', machinistId: 'e1', role: 'PPC', changes: [{ field: 'skills', before: null, after: 'VMC, Lathe' }] })
      // The workspace carries them for Machine settings and the sheets; the Designer never sees them.
      expect((await app.inject({ method: 'GET', url: '/api/workspace', headers: ppc })).json().machinists.map((entry: MachinistRecord) => entry.code)).toEqual(['MCH-001', 'EMP-101', 'EMP-102'])
      expect((await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'designer') })).json().machinists).toEqual([])
    } finally { await app.close() }
  })

  it('keeps two offered machinists from sharing a name, and carries a rename to the parts PPC assigned', async () => {
    const database = workflowPool({ ...emptyState(), employees: [arvind, neha], machinists: [old], machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [part('Arvind Patel', 'p1'), part('Someone Else', 'p2')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const add = (payload: object) => app.inject({ method: 'POST', url: '/api/employees', headers: director, payload: { empId: 'EMP-200', role: 'machinist', email: 'x@denso.in', phone: '9876543210', ...payload } })
      expect((await add({ firstName: 'imran', lastName: 'shaikh' })).json().error).toBe('Imran Shaikh (MCH-001) is already a machinist. Add a middle name or initial to tell them apart.')
      // Neha is on hold, so her name is free until she returns; making her active then is refused.
      expect((await add({ firstName: 'Neha', lastName: 'Joshi' })).statusCode).toBe(200)
      expect((await app.inject({ method: 'POST', url: `/api/employees/${neha.id}/status`, headers: director, payload: { status: 'Active', revision: 0 } })).json().error).toMatch(/Neha Joshi \(EMP-200\) is already a machinist/)
      const renamed = await app.inject({ method: 'PUT', url: `/api/employees/${arvind.id}`, headers: director, payload: { firstName: 'Arvind', middleName: 'K', lastName: 'Patel', role: 'machinist', email: 'arvind@denso.in', phone: '9876543210', revision: 0 } })
      expect(renamed.statusCode).toBe(200)
      expect(database.getState().parts.map((item) => (item.ppc.material as { assignedMachinist: string }).assignedMachinist)).toEqual(['Arvind K Patel', 'Someone Else'])
      expect(database.getState().audit[0].changes).toContainEqual({ field: 'Assignments', before: '1 part as Arvind Patel', after: '1 part as Arvind K Patel' })
      expect(database.getState().machinists!.find((entry) => entry.id === arvind.id)).toMatchObject({ code: 'EMP-101', name: 'Arvind K Patel' })
    } finally { await app.close() }
  })

  it('refuses to hold, delete or re-role a machinist while their machine work runs', async () => {
    const plate: PartRecord = { ...part('', 'p1'), quantity: 2, ppc: { route: 'In-house', material: material(''), operations: [{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }] } }
    const running: MachineJobRecord = { machineId: 'v1', status: 'Running', startedAt: new Date().toISOString(), completedPieces: 0, actualSeconds: 0 }
    const database = workflowPool({ ...emptyState(), employees: [arvind], machinists: [], machines: [{ code: '5069', name: 'Machine', status: 'Active' }], parts: [plate], shopMachines: [machine('v1', 'VMC-1', arvind.id)], machineJobs: { 'p1/op-1': running } })
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      expect((await app.inject({ method: 'POST', url: `/api/employees/${arvind.id}/status`, headers: director, payload: { status: 'On hold', revision: 0 } })).json().error).toBe('Arvind Patel has machine work running or paused. Ask PPC to stop it before you put them on hold.')
      expect((await app.inject({ method: 'DELETE', url: `/api/employees/${arvind.id}`, headers: director, payload: { revision: 0 } })).statusCode).toBe(409)
      expect((await app.inject({ method: 'PUT', url: `/api/employees/${arvind.id}`, headers: director, payload: { firstName: 'Arvind', lastName: 'Patel', role: 'helper', email: 'arvind@denso.in', phone: '9876543210', revision: 0 } })).json().error).toMatch(/change their role/)
    } finally { await app.close() }
  })

  it('moves an older machinist into the directory as a new record or as an existing Machinist, keeping its id, machines and skills', async () => {
    const fresh = person('e5', 'EMP-105', 'Imran', 'Shaikh')
    const busy = person('e6', 'EMP-106', 'Busy', 'Person')
    const second: MachinistRecord = { ...old, id: 'm2', code: 'MCH-002', name: 'Sunil Rao', skills: ['Lathe'], employeeId: undefined }
    const database = workflowPool({ ...emptyState(), employees: [fresh, busy], machinists: [old, second, { ...old, id: 'e5', code: 'EMP-105', name: 'Imran Shaikh', employeeRef: 'e5', skills: ['Welding'] }], shopMachines: [machine('v1', 'VMC-1', 'm1'), machine('v2', 'VMC-2', 'e6')] })
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director'), ppc = await signIn(app, 'ppc')
      expect((await app.inject({ method: 'GET', url: '/api/employees/from-machinist/m1', headers: ppc })).statusCode).toBe(404)
      expect((await app.inject({ method: 'POST', url: '/api/employees/from-machinist/m1', headers: ppc, payload: { mode: 'link', employeeId: 'e5', revision: 0 } })).statusCode).toBe(403)
      const listed = (await app.inject({ method: 'GET', url: '/api/employees', headers: director })).json()
      // The active older entries show as "not in the directory yet" (Imran's name is taken by an EMP-105 entry with its own, joined below).
      expect(listed.legacyMachinists.map((entry: { code: string; typedId?: string; machines: string[] }) => [entry.code, entry.typedId, entry.machines])).toEqual([['MCH-001', 'DT-7', ['VMC-1']], ['MCH-002', undefined, []]])
      expect(listed.employees.find((entry: EmployeeRecord) => entry.id === 'e6').machinist).toEqual({ id: 'e6', skills: [], machines: ['VMC-2'] })
      const move = (id: string, payload: object) => app.inject({ method: 'POST', url: `/api/employees/from-machinist/${id}`, headers: director, payload })
      // Joined to an employee whose own entry already ran machines: refused.
      expect((await move('m1', { mode: 'link', employeeId: 'e6', revision: 0 })).json().error).toBe("Busy Person (EMP-106) already has machine work of their own, so Imran Shaikh (MCH-001) can't be joined to them.")
      const joined = await move('m1', { mode: 'link', employeeId: 'e5', revision: 0 })
      expect(joined.statusCode).toBe(200)
      let state = database.getState()
      expect(state.machinists!.filter((entry) => entry.employeeRef === 'e5')).toEqual([expect.objectContaining({ id: 'm1', code: 'EMP-105', name: 'Imran Shaikh', skills: ['VMC', 'CNC', 'Welding'] })])
      expect(state.shopMachines!.find((item) => item.code === 'VMC-1')?.machinistId).toBe('m1')
      expect(state.audit[0]).toMatchObject({ reason: 'Machinist joined to their record', employeeId: 'e5', machinistId: 'm1' })
      expect((await move('m1', { mode: 'link', employeeId: 'e5', revision: 1 })).json().error).toBe('Imran Shaikh is already in the directory.')
      // As a new record: the role must be Machinist, the EMP Id unused.
      const details = { firstName: 'Sunil', lastName: 'Rao', email: 'sunil@denso.in', phone: '9876543210' }
      expect((await move('m2', { mode: 'new', empId: 'EMP-300', role: 'helper', ...details })).statusCode).toBe(400)
      expect((await move('m2', { mode: 'new', empId: 'emp-105', role: 'machinist', ...details })).statusCode).toBe(409)
      const added = await move('m2', { mode: 'new', empId: 'EMP-300', role: 'machinist', ...details })
      expect(added.json()).toMatchObject({ empId: 'EMP-300', name: 'Sunil Rao', role: 'machinist' })
      state = database.getState()
      expect(state.machinists!.find((entry) => entry.id === 'm2')).toMatchObject({ employeeRef: added.json().id, code: 'EMP-300', skills: ['Lathe'] })
      expect(state.machinists!.some((entry) => entry.id === added.json().id)).toBe(false)
      expect((await app.inject({ method: 'GET', url: '/api/employees', headers: director })).json().legacyMachinists).toEqual([])
    } finally { await app.close() }
  })
})

