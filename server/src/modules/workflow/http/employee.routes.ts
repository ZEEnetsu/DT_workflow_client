import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { cleanEmployee, employeeIssues, fullName, roleLabel, signsIn, type EmployeeFields, type EmployeeRole } from '../../../shared/domain/employee-rules.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import type { AuthContext, IdentityService } from '../../identity/application/identity-service.js'
import { requestInfo, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { snapshotOf } from '../application/employee-directory.js'
import { nameParts } from '../application/employees.js'
import { machinePlan } from '../application/machine-plan.js'
import { hasMachineWork, legacyMachinists, orderedSkills } from '../application/machinists.js'
import { readState, withLockedState, type EmployeeRecord, type MachinistRecord, type MaterialFlow, type WorkflowState } from '../application/state.js'

// Sent as typed; the shared employee rules check and clean them (employee-rules.ts).
const text = z.string().max(2000)
const fields = { firstName: text.default(''), middleName: text.default(''), lastName: text.default(''), role: text.default(''), email: text.default(''), phone: text.default(''), address: text.default('') }
const revision = z.number().int().nonnegative()
const createPayload = z.object({ empId: text.default(''), ...fields }).strict()
// The EMP Id may be sent back unchanged; a different one is refused with its own message.
const editPayload = z.object({ ...fields, empId: z.string().optional(), revision }).strict()
const statusPayload = z.object({ status: z.enum(['Active', 'On hold']), revision }).strict()
const revisionPayload = z.object({ revision }).strict()
const movePayload = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('new'), empId: text.default(''), ...fields }).strict(),
  z.object({ mode: z.literal('link'), employeeId: z.string().min(1).max(80), revision }).strict(),
])

/** Fields as the history names them. */
const FIELDS = [['empId', 'EMP Id'], ['firstName', 'First name'], ['middleName', 'Middle name'], ['lastName', 'Last name'], ['role', 'Role'], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address']] as const
type Field = (typeof FIELDS)[number][0]
type Change = { field: string; before: unknown; after: unknown }

const parse = <T extends z.ZodType>(schema: T, body: unknown): z.output<T> => {
  const parsed = schema.safeParse(body ?? {})
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}
/** The typed fields, cleaned and checked by the shared rules. */
function checked(input: Partial<EmployeeFields>, newRecord: boolean): EmployeeFields {
  const form = cleanEmployee({ empId: '', firstName: '', middleName: '', lastName: '', role: '', email: '', phone: '', address: '', ...input })
  const issues = employeeIssues(form, { newRecord })
  if (Object.keys(issues).length) throw new DomainError('invalid', Object.values(issues).join(' '))
  return form
}
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** A field's value as the history shows it; the role by its label (an older typed role as written). */
const shown = (person: Partial<EmployeeRecord>, field: Field) => field === 'role' ? (roleLabel(person.role) || person.legacyRole || null) : (person[field] || null)

async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, refs: { employeeId: string; machinistId?: string }, reason: string, changes: Change[]) {
  const event = { id: randomUUID(), partId: null, ...refs, actor: auth.displayName, actorId: auth.userId, role: 'Director', at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}

function find(state: WorkflowState, id: string) {
  const employees = [...state.employees ?? []]
  const index = employees.findIndex((person) => person.id === id)
  if (index < 0) throw new DomainError('not_found', 'Employee not found.')
  return { employees, index, employee: employees[index] }
}
function assertRevision(employee: EmployeeRecord, revision: number) {
  if (employee.revision !== revision) throw new DomainError('conflict', `${employee.name} (${employee.empId}) changed after you opened it. Refresh the records.`)
}
function assertEmpIdFree(state: WorkflowState, empId: string) {
  // An EMP Id is used once, deleted records included, so the history of one ID is always one person.
  const taken = (state.employees ?? []).find((person) => sameId(person.empId, empId))
  if (taken) throw new DomainError('conflict', `EMP Id ${taken.empId} already belongs to ${taken.name}${taken.removedAt ? ' (deleted)' : ''}. Each EMP Id is used once.`)
}

/** A record from the typed form: optional fields are kept only when filled in. */
function withFields(employee: Omit<EmployeeRecord, 'firstName' | 'name'> & Partial<EmployeeRecord>, form: EmployeeFields): EmployeeRecord {
  const { firstName: _first, middleName: _middle, lastName: _last, legacyRole: _legacy, email: _email, phone: _phone, address: _address, ...rest } = employee
  const parts = nameParts(form)
  return { ...rest, ...parts, name: fullName(parts), role: form.role as EmployeeRole, email: form.email, phone: form.phone, ...(form.address ? { address: form.address } : {}) }
}

/** The machinist entry of an employee, if they have one. */
const entryOf = (state: WorkflowState, employeeId: string) => (state.machinists ?? []).find((entry) => entry.employeeRef === employeeId)

/** Parts store the machinist's name, so two machinists offered at once never share one. */
function assertMachinistNameFree(state: WorkflowState, name: string, ignore: readonly (string | undefined)[]) {
  const other = (state.machinists ?? []).find((entry) => !ignore.includes(entry.id) && !entry.removedAt && entry.name.toLowerCase() === name.toLowerCase())
  if (other) throw new DomainError('conflict', `${other.name} (${other.code}) is already a machinist. Add a middle name or initial to tell them apart.`)
}

/** A machinist with machine work running or paused stays available until PPC stops it. */
function assertNoRunningWork(state: WorkflowState, employee: EmployeeRecord, doing: string) {
  const entry = entryOf(state, employee.id)
  if (!entry || entry.removedAt) return
  const running = machinePlan(state).jobs.filter((job) => job.machinistId === entry.id && (job.status === 'Running' || job.status === 'Paused'))
  if (running.length) throw new DomainError('conflict', `${employee.name} has machine work running or paused. Ask PPC to stop it before you ${doing}.`)
}

/** A renamed machinist keeps the parts PPC once assigned to them by name. */
function carryRename(state: WorkflowState, before: string, after: string, changes: Change[]) {
  if (before === after) return state.parts
  const assigned = (part: WorkflowState['parts'][number]) => part.ppc.route === 'In-house' && (part.ppc.material as MaterialFlow | undefined)?.assignedMachinist === before
  const count = state.parts.filter(assigned).length
  if (!count) return state.parts
  changes.push({ field: 'Assignments', before: `${count} ${count === 1 ? 'part' : 'parts'} as ${before}`, after: `${count} ${count === 1 ? 'part' : 'parts'} as ${after}` })
  return state.parts.map((part) => assigned(part) ? { ...part, ppc: { ...part.ppc, material: { ...(part.ppc.material as MaterialFlow), assignedMachinist: after } } } : part)
}

/** Whether the record lets its login sign in: active, not deleted, with a role that signs in. */
const canSignIn = (person: EmployeeRecord) => { const snapshot = snapshotOf(person); return snapshot.active && signsIn(snapshot.role) }
const directing = (person: EmployeeRecord | null) => !!person && person.role === 'director' && person.status === 'Active' && !person.removedAt

/**
 * Nobody changes their own role or status (another Director does), and the directory always keeps an active
 * Director, so the Director's own login is never cut off by a change made here. `after` null: deleted.
 */
function assertKeepsDirector(state: WorkflowState, auth: AuthContext, before: EmployeeRecord, after: EmployeeRecord | null) {
  if (auth.employeeId === before.id && (!after || after.removedAt || after.role !== before.role || after.status !== before.status))
    throw new DomainError('conflict', "You can't change your own role or status. Ask another Director.")
  if (directing(before) && !directing(after) && !(state.employees ?? []).some((person) => person.id !== before.id && directing(person)))
    throw new DomainError('conflict', `${before.name} is the only active Director. Add another Director, or make one active, first.`)
}

/** What the Director sees of each record's machinist side: skills (set by PPC) and the machines they run. */
function machinistView(state: WorkflowState, entry: MachinistRecord) {
  return { id: entry.id, skills: entry.skills, machines: (state.shopMachines ?? []).filter((machine) => machine.machinistId === entry.id).map((machine) => machine.code) }
}

/** The Director's employee directory: add, edit, put on hold, delete (kept on record), restore, and move PPC's older machinists in. */
export const employeeRoutes: FastifyPluginAsync<{ pool: pg.Pool; identity: IdentityService }> = async (app, { pool, identity }) => {
  /**
   * The record's login follows the change, inside the same lock: a refused login change undoes the record change.
   * The result says what happened to the login (null: they have none).
   */
  const follow = (request: Parameters<typeof requireAuth>[0], auth: AuthContext, before: EmployeeRecord, after: EmployeeRecord) =>
    identity.syncEmployee(snapshotOf(after), requestInfo(request), { actor: auth }, !canSignIn(before) && canSignIn(after))

  app.get('/employees', { preHandler: requirePermission('employees:read') }, async () => {
    const [{ state }, logins, deviceLock] = await Promise.all([readState(pool), identity.employeeLogins(), identity.mode()])
    const employees = (state.employees ?? []).map((person) => {
      const entry = entryOf(state, person.id)
      const login = logins.get(person.id)
      return { ...person, ...(entry ? { machinist: machinistView(state, entry) } : {}), ...(login ? { login } : {}) }
    })
    const legacy = legacyMachinists(state).map((entry) => ({ id: entry.id, code: entry.code, name: entry.name, skills: entry.skills, ...(entry.phone ? { phone: entry.phone } : {}), ...(entry.email ? { email: entry.email } : {}), ...(entry.employeeId ? { typedId: entry.employeeId } : {}), machines: machinistView(state, entry).machines }))
    // The device lock mode tells the Director whether a login without a device can sign in at all.
    return { employees, legacyMachinists: legacy, deviceLock, history: state.audit.filter((event) => typeof event.employeeId === 'string') }
  })

  app.post('/employees', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const form = checked(parse(createPayload, request.body), true)
    return withLockedState(pool, async (state, _, client) => {
      assertEmpIdFree(state, form.empId)
      const employee = withFields({ id: randomUUID(), empId: form.empId, status: 'Active', revision: 0, addedAt: new Date().toISOString(), addedBy: auth.displayName }, form)
      if (employee.role === 'machinist') assertMachinistNameFree(state, employee.name, [])
      const changes: Change[] = FIELDS.filter(([key]) => shown(employee, key)).map(([key, label]) => ({ field: label, before: null, after: shown(employee, key) }))
      const audit = await record(client, state, auth, { employeeId: employee.id }, 'Employee added', changes)
      return { state: { ...state, employees: [...state.employees ?? [], employee], audit }, result: employee }
    })
  })

  app.put('/employees/:id', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { revision: seen, empId: sentId, ...input } = parse(editPayload, request.body)
    const form = checked(input, false)
    return withLockedState(pool, async (state, _, client) => {
      const { employees, index, employee: before } = find(state, id)
      if (sentId !== undefined && sentId.trim() !== before.empId) throw new DomainError('invalid', 'EMP Id cannot be changed after it is saved.')
      if (before.removedAt) throw new DomainError('conflict', 'This employee was deleted. Restore them before editing.')
      assertRevision(before, seen)
      const after = withFields({ ...before, revision: seen + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }, form)
      const changes: Change[] = FIELDS.filter(([key]) => shown(before, key) !== shown(after, key)).map(([key, label]) => ({ field: label, before: shown(before, key), after: shown(after, key) }))
      if (!changes.length) throw new DomainError('invalid', 'Nothing changed.')
      const entry = entryOf(state, id)
      assertKeepsDirector(state, auth, before, after)
      if (before.role === 'machinist' && after.role !== 'machinist') assertNoRunningWork(state, before, 'change their role')
      if (after.role === 'machinist' && after.status === 'Active') assertMachinistNameFree(state, after.name, [entry?.id])
      const parts = entry && after.role === 'machinist' ? carryRename(state, before.name, after.name, changes) : state.parts
      employees[index] = after
      const audit = await record(client, state, auth, { employeeId: id }, 'Employee edited', changes)
      const login = await follow(request, auth, before, after)
      return { state: { ...state, parts, employees, audit }, result: { ...after, loginChange: login } }
    })
  })

  // On hold keeps the record and its details; Make active returns it.
  app.post('/employees/:id/status', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { status, revision: seen } = parse(statusPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const { employees, index, employee: before } = find(state, id)
      if (before.removedAt) throw new DomainError('conflict', 'This employee was deleted. Restore them first.')
      assertRevision(before, seen)
      if (before.status === status) throw new DomainError('conflict', `${before.name} is already ${status === 'Active' ? 'active' : 'on hold'}.`)
      if (status === 'On hold') assertNoRunningWork(state, before, 'put them on hold')
      else if (before.role === 'machinist') assertMachinistNameFree(state, before.name, [entryOf(state, id)?.id])
      const at = new Date().toISOString()
      const { heldAt: _at, heldBy: _by, ...rest } = before
      const after: EmployeeRecord = status === 'On hold' ? { ...before, status, heldAt: at, heldBy: auth.displayName, revision: seen + 1 } : { ...rest, status, revision: seen + 1 }
      assertKeepsDirector(state, auth, before, after)
      employees[index] = after
      const audit = await record(client, state, auth, { employeeId: id }, status === 'On hold' ? 'Employee put on hold' : 'Employee made active', [{ field: 'Status', before: before.status, after: status }])
      const login = await follow(request, auth, before, after)
      return { state: { ...state, employees, audit }, result: { ...after, loginChange: login } }
    })
  })

  // Deleting keeps the record and its history, and the EMP Id stays taken; the employee can be restored.
  app.delete('/employees/:id', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { revision: seen } = parse(revisionPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const { employees, index, employee: before } = find(state, id)
      if (before.removedAt) throw new DomainError('conflict', 'This employee was already deleted.')
      assertRevision(before, seen)
      assertKeepsDirector(state, auth, before, null)
      assertNoRunningWork(state, before, 'delete them')
      const after: EmployeeRecord = { ...before, removedAt: new Date().toISOString(), removedBy: auth.displayName, revision: seen + 1 }
      employees[index] = after
      const audit = await record(client, state, auth, { employeeId: id }, 'Employee deleted', [{ field: 'Status', before: before.status, after: 'Deleted' }])
      const login = await follow(request, auth, before, after)
      return { state: { ...state, employees, audit }, result: { ...after, loginChange: login } }
    })
  })

  app.post('/employees/:id/restore', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { revision: seen } = parse(revisionPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const { employees, index, employee: before } = find(state, id)
      if (!before.removedAt) throw new DomainError('conflict', 'This employee is not deleted.')
      assertRevision(before, seen)
      if (before.role === 'machinist' && before.status === 'Active') assertMachinistNameFree(state, before.name, [entryOf(state, id)?.id])
      const { removedAt: _at, removedBy: _by, ...rest } = before
      // A restored employee returns with the status they had: active, or still on hold.
      const after: EmployeeRecord = { ...rest, restoredAt: new Date().toISOString(), restoredBy: auth.displayName, revision: seen + 1 }
      employees[index] = after
      const audit = await record(client, state, auth, { employeeId: id }, 'Employee restored', [{ field: 'Status', before: 'Deleted', after: after.status }])
      const login = await follow(request, auth, before, after)
      return { state: { ...state, employees, audit }, result: { ...after, loginChange: login } }
    })
  })

  /**
   * A machinist from PPC's older list joins the directory: as a new record (the EMP Id typed now), or as the same
   * person as a Machinist already in it. Either way the older entry keeps its id, so the machines and work
   * recorded for it stay; its skills are kept (merged with the record's own, if any).
   */
  app.post('/employees/from-machinist/:machinistId', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { machinistId } = request.params as { machinistId: string }
    const body = parse(movePayload, request.body)
    const form = body.mode === 'new' ? checked(body, true) : undefined
    return withLockedState(pool, async (state, _, client) => {
      const machinists = [...state.machinists ?? []]
      const older = machinists.find((entry) => entry.id === machinistId)
      if (!older) throw new DomainError('not_found', 'Machinist not found.')
      if (older.employeeRef) throw new DomainError('conflict', `${older.name} is already in the directory.`)
      if (older.removedAt) throw new DomainError('conflict', `${older.name} was deleted from PPC's list and is not in use.`)
      const employees = [...state.employees ?? []]
      let employee: EmployeeRecord
      let changes: Change[]
      let reason: string
      let skills = older.skills
      if (body.mode === 'new' && form) {
        if (form.role !== 'machinist') throw new DomainError('invalid', 'A machinist moves into the directory with the role Machinist.')
        assertEmpIdFree(state, form.empId)
        employee = withFields({ id: randomUUID(), empId: form.empId, status: 'Active', revision: 0, addedAt: new Date().toISOString(), addedBy: auth.displayName }, form)
        assertMachinistNameFree(state, employee.name, [older.id])
        employees.push(employee)
        changes = [{ field: 'Machinist', before: `${older.name} (${older.code})`, after: `${employee.name} (${employee.empId})` }, ...FIELDS.filter(([key]) => shown(employee, key)).map(([key, label]) => ({ field: label, before: null, after: shown(employee, key) }))]
        reason = 'Employee added from PPC\'s machinist list'
      } else {
        if (body.mode !== 'link') throw new DomainError('invalid', 'Choose a new record or an employee.')
        const { employee: target } = find(state, body.employeeId)
        if (target.removedAt) throw new DomainError('conflict', `${target.name} was deleted. Restore them first.`)
        if (target.role !== 'machinist') throw new DomainError('conflict', `${target.name} is not a Machinist. Change their role first.`)
        assertRevision(target, body.revision)
        const own = machinists.find((entry) => entry.employeeRef === target.id)
        if (own && hasMachineWork(state, own.id)) throw new DomainError('conflict', `${target.name} (${target.empId}) already has machine work of their own, so ${older.name} (${older.code}) can't be joined to them.`)
        if (own) machinists.splice(machinists.indexOf(own), 1)
        if (target.status === 'Active') assertMachinistNameFree({ ...state, machinists }, target.name, [older.id])
        employee = { ...target, revision: target.revision + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }
        employees[employees.findIndex((person) => person.id === target.id)] = employee
        changes = [{ field: 'Machinist', before: `${older.name} (${older.code})`, after: `${employee.name} (${employee.empId})` }]
        reason = 'Machinist joined to their record'
        skills = orderedSkills([...older.skills, ...own?.skills ?? []])
      }
      machinists[machinists.indexOf(older)] = { ...older, skills, employeeRef: employee.id, revision: (older.revision ?? 0) + 1 }
      const parts = carryRename(state, older.name, employee.name, changes)
      const audit = await record(client, state, auth, { employeeId: employee.id, machinistId: older.id }, reason, changes)
      return { state: { ...state, parts, employees, machinists, audit }, result: employee }
    })
  })
}
