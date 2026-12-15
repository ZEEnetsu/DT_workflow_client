import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { LIMITS } from '../../../shared/domain/input-rules.js'
import { email, empId, issuesText, line, phone, text } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { readState, withLockedState, type EmployeeRecord, type WorkflowState } from '../application/state.js'

// EMP Id, name and role are required; email, phone and address are optional and checked once filled in.
const details = {
  name: line('Name', { min: 1, max: LIMITS.name }),
  role: line('Role', { min: 2, max: LIMITS.role }),
  email: email().default(''),
  phone: phone().default(''),
  address: text('Address', { max: LIMITS.address }).default(''),
}
const revision = z.number().int().nonnegative()
const createPayload = z.object({ empId: empId(), ...details }).strict()
// The EMP Id may be sent back unchanged; a different one is refused with its own message.
const editPayload = z.object({ ...details, empId: z.string().optional(), revision }).strict()
const statusPayload = z.object({ status: z.enum(['Active', 'On hold']), revision }).strict()
const revisionPayload = z.object({ revision }).strict()

/** Fields as the history names them. */
const FIELDS = [['empId', 'EMP Id'], ['name', 'Name'], ['role', 'Role'], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address']] as const
type Change = { field: string; before: unknown; after: unknown }

const parse = <T extends z.ZodType>(schema: T, body: unknown): z.output<T> => {
  const parsed = schema.safeParse(body ?? {})
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, employee: EmployeeRecord, reason: string, changes: Change[]) {
  const event = { id: randomUUID(), partId: null, employeeId: employee.id, actor: auth.displayName, actorId: auth.userId, role: 'Director', at: new Date().toISOString(), reason, changes }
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
/** Optional fields are kept only when filled in. */
function withOptional(employee: EmployeeRecord, fields: { email: string; phone: string; address: string }) {
  const next = { ...employee }
  for (const key of ['email', 'phone', 'address'] as const) { if (fields[key]) next[key] = fields[key]; else delete next[key] }
  return next
}

/** The Director's employee records: add, edit, put on hold, delete (kept on record) and restore. */
export const employeeRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/employees', { preHandler: requirePermission('employees:read') }, async () => {
    const { state } = await readState(pool)
    return { employees: state.employees ?? [], history: state.audit.filter((event) => typeof event.employeeId === 'string') }
  })

  app.post('/employees', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const fields = parse(createPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      // An EMP Id is used once, deleted records included, so the history of one ID is always one person.
      const taken = (state.employees ?? []).find((person) => sameId(person.empId, fields.empId))
      if (taken) throw new DomainError('conflict', `EMP Id ${taken.empId} already belongs to ${taken.name}${taken.removedAt ? ' (deleted)' : ''}. Each EMP Id is used once.`)
      const employee = withOptional({ id: randomUUID(), empId: fields.empId, name: fields.name, role: fields.role, status: 'Active', revision: 0, addedAt: new Date().toISOString(), addedBy: auth.displayName }, fields)
      const changes: Change[] = FIELDS.filter(([key]) => employee[key]).map(([key, label]) => ({ field: label, before: null, after: employee[key] }))
      const audit = await record(client, state, auth, employee, 'Employee added', changes)
      return { state: { ...state, employees: [...state.employees ?? [], employee], audit }, result: employee }
    })
  })

  app.put('/employees/:id', { preHandler: requirePermission('employees:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { revision: seen, empId: sentId, ...fields } = parse(editPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const { employees, index, employee: before } = find(state, id)
      if (sentId !== undefined && sentId.trim() !== before.empId) throw new DomainError('invalid', 'EMP Id cannot be changed after it is saved.')
      if (before.removedAt) throw new DomainError('conflict', 'This employee was deleted. Restore them before editing.')
      assertRevision(before, seen)
      const after = withOptional({ ...before, name: fields.name, role: fields.role, revision: seen + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }, fields)
      const changes: Change[] = FIELDS.filter(([key]) => (before[key] ?? '') !== (after[key] ?? '')).map(([key, label]) => ({ field: label, before: before[key] ?? null, after: after[key] ?? null }))
      if (!changes.length) throw new DomainError('invalid', 'Nothing changed.')
      employees[index] = after
      const audit = await record(client, state, auth, after, 'Employee edited', changes)
      return { state: { ...state, employees, audit }, result: after }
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
      const at = new Date().toISOString()
      const { heldAt: _at, heldBy: _by, ...rest } = before
      const after: EmployeeRecord = status === 'On hold' ? { ...before, status, heldAt: at, heldBy: auth.displayName, revision: seen + 1 } : { ...rest, status, revision: seen + 1 }
      employees[index] = after
      const audit = await record(client, state, auth, after, status === 'On hold' ? 'Employee put on hold' : 'Employee made active', [{ field: 'Status', before: before.status, after: status }])
      return { state: { ...state, employees, audit }, result: after }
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
      const after: EmployeeRecord = { ...before, removedAt: new Date().toISOString(), removedBy: auth.displayName, revision: seen + 1 }
      employees[index] = after
      const audit = await record(client, state, auth, after, 'Employee deleted', [{ field: 'Status', before: before.status, after: 'Deleted' }])
      return { state: { ...state, employees, audit }, result: after }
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
      const { removedAt: _at, removedBy: _by, ...rest } = before
      // A restored employee returns with the status they had: active, or still on hold.
      const after: EmployeeRecord = { ...rest, restoredAt: new Date().toISOString(), restoredBy: auth.displayName, revision: seen + 1 }
      employees[index] = after
      const audit = await record(client, state, auth, after, 'Employee restored', [{ field: 'Status', before: 'Deleted', after: after.status }])
      return { state: { ...state, employees, audit }, result: after }
    })
  })
}
