import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { MACHINIST_SKILLS, orderedSkills } from '../application/machinists.js'
import { readState, withLockedState, type MachinistRecord, type WorkflowState } from '../application/state.js'

const skills = z.array(z.string()).max(MACHINIST_SKILLS.length * 2).superRefine((list, context) => {
  if (!list.length) context.addIssue({ code: 'custom', message: 'Choose at least one skill.' })
  const unknown = list.find((skill) => !(MACHINIST_SKILLS as readonly string[]).includes(skill))
  if (unknown !== undefined) context.addIssue({ code: 'custom', message: `"${unknown}" is not a listed skill.` })
}).transform(orderedSkills)
const skillsPayload = z.object({ skills, revision: z.number().int().nonnegative() }).strict()

const parse = <T extends z.ZodType>(schema: T, body: unknown): z.output<T> => {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}
const visible = (machinist: MachinistRecord) => ({ ...machinist, revision: machinist.revision ?? 0 })

async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, machinist: MachinistRecord, reason: string, changes: { field: string; before: unknown; after: unknown }[]) {
  const event = { id: randomUUID(), partId: null, machinistId: machinist.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}

/**
 * PPC's machinists: the employees with the role Machinist (and older entries not yet in the directory). People are
 * added, edited, held and deleted in the Director's employee directory; PPC sets what each machinist can run.
 */
export const machinistRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/machinists', { preHandler: requirePermission('machinists:read') }, async () => {
    const { state } = await readState(pool)
    return { machinists: (state.machinists ?? []).map(visible), history: state.audit.filter((event) => typeof event.machinistId === 'string') }
  })

  // Skills need no reason; the history records who changed them.
  app.put('/machinists/:id/skills', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { skills: next, revision } = parse(skillsPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const machinists = [...state.machinists ?? []]
      const index = machinists.findIndex((person) => person.id === id)
      const before = machinists[index]
      if (!before) throw new DomainError('not_found', 'Machinist not found.')
      if (before.removedAt) throw new DomainError('conflict', `${before.name} is ${before.inactive === 'On hold' ? 'on hold' : before.inactive === 'Not a machinist' ? 'no longer a machinist' : 'deleted'}, so their skills can't be changed.`)
      if ((before.revision ?? 0) !== revision) throw new DomainError('conflict', `${before.name} changed after you opened it. Refresh the list.`)
      const was = before.skills.join(', '), now = next.join(', ')
      if (was === now) throw new DomainError('invalid', 'Nothing changed.')
      const after: MachinistRecord = { ...before, skills: next, revision: revision + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }
      machinists[index] = after
      const audit = await record(client, state, auth, after, 'Skills changed', [{ field: 'skills', before: was || null, after: now }])
      return { state: { ...state, machinists, audit }, result: visible(after) }
    })
  })
}
