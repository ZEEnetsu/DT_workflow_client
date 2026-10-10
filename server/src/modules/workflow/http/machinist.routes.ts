import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { readState, withLockedState, type MachinistRecord, type WorkflowState } from '../application/state.js'

const addPayload = z.object({ employeeId: z.string().trim().min(1, 'Enter the employee ID.').max(40), name: z.string().trim().min(1, 'Enter the machinist name.').max(120) }).strict()

async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, machinist: MachinistRecord, reason: string, changes: { field: string; before: unknown; after: unknown }[]) {
  const event = { id: randomUUID(), partId: null, machinistId: machinist.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}

/** The PPC machinist roster. Parts store the machinist's name, so active names stay unique too. */
export const machinistRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/machinists', { preHandler: requirePermission('machinists:read') }, async () => {
    const { state } = await readState(pool)
    return { machinists: state.machinists ?? [], history: state.audit.filter((event) => typeof event.machinistId === 'string') }
  })

  app.post('/machinists', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const parsed = addPayload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', parsed.error.issues[0]?.message ?? 'Invalid machinist.')
    const { employeeId, name } = parsed.data
    return withLockedState(pool, async (state, _, client) => {
      const active = (state.machinists ?? []).filter((person) => !person.removedAt)
      if (active.some((person) => person.employeeId.toLowerCase() === employeeId.toLowerCase())) throw new DomainError('conflict', `Employee ID ${employeeId} is already on the roster.`)
      if (active.some((person) => person.name.toLowerCase() === name.toLowerCase())) throw new DomainError('conflict', `${name} is already on the roster. Add a detail to tell them apart, such as a shift.`)
      const machinist: MachinistRecord = { id: randomUUID(), employeeId, name, addedAt: new Date().toISOString(), addedBy: auth.displayName }
      const audit = await record(client, state, auth, machinist, 'Machinist added', [{ field: 'name', before: null, after: name }, { field: 'employeeId', before: null, after: employeeId }])
      return { state: { ...state, machinists: [...state.machinists ?? [], machinist], audit }, result: machinist }
    })
  })

  // Removal keeps the record: parts already assigned still show the name, but it can no longer be picked.
  app.delete('/machinists/:id', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    return withLockedState(pool, async (state, _, client) => {
      const machinists = [...state.machinists ?? []]
      const index = machinists.findIndex((person) => person.id === id)
      if (index < 0) throw new DomainError('not_found', 'Machinist not found.')
      if (machinists[index].removedAt) throw new DomainError('conflict', 'This machinist was already removed.')
      const machinist = { ...machinists[index], removedAt: new Date().toISOString(), removedBy: auth.displayName }
      machinists[index] = machinist
      const audit = await record(client, state, auth, machinist, 'Machinist removed', [{ field: 'status', before: 'Active', after: 'Removed' }])
      return { state: { ...state, machinists, audit }, result: machinist }
    })
  })
}
