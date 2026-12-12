import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { LIMITS } from '../../../shared/domain/input-rules.js'
import { email, issuesText, line, phone } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { MACHINIST_SKILLS, nextMachinistCode, orderedSkills } from '../application/machinists.js'
import { machinePlan } from '../application/machine-plan.js'
import { readState, withLockedState, type MachinistRecord, type MaterialFlow, type WorkflowState } from '../application/state.js'

const skills = z.array(z.string()).max(MACHINIST_SKILLS.length * 2).superRefine((list, context) => {
  if (!list.length) context.addIssue({ code: 'custom', message: 'Choose at least one skill.' })
  const unknown = list.find((skill) => !(MACHINIST_SKILLS as readonly string[]).includes(skill))
  if (unknown !== undefined) context.addIssue({ code: 'custom', message: `"${unknown}" is not a listed skill.` })
}).transform(orderedSkills)
// Name and at least one skill are required; phone and email are optional and checked once filled in.
const details = { name: line('Name', { min: 1, max: LIMITS.name }), skills, phone: phone().default(''), email: email().default(''), accountLoginId: z.string().trim().max(80).regex(/^[A-Za-z0-9._@-]*$/).default('') }
const createPayload = z.object(details).strict()
const editPayload = z.object({ ...details, revision: z.number().int().nonnegative() }).strict()
const FIELDS = ['name', 'skills', 'phone', 'email', 'accountLoginId'] as const

type Change = { field: string; before: unknown; after: unknown }
const parse = <T extends z.ZodType>(schema: T, body: unknown): z.output<T> => {
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}
const valueOf = (machinist: Partial<MachinistRecord>, field: (typeof FIELDS)[number]) => field === 'skills' ? (machinist.skills ?? []).join(', ') : machinist[field] ?? ''
const visible = (machinist: MachinistRecord) => ({ ...machinist, revision: machinist.revision ?? 0 })

async function record(client: pg.PoolClient, state: WorkflowState, auth: AuthContext, machinist: MachinistRecord, reason: string, changes: Change[]) {
  const event = { id: randomUUID(), partId: null, machinistId: machinist.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at: new Date().toISOString(), reason, changes }
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, null, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
  return [event, ...state.audit]
}

/** Active names stay unique: parts store the machinist's name. */
function assertNameFree(state: WorkflowState, name: string, own?: string) {
  const other = (state.machinists ?? []).find((person) => person.id !== own && !person.removedAt && person.name.toLowerCase() === name.toLowerCase())
  if (other) throw new DomainError('conflict', `${other.name} (${other.code}) is already in the directory. Add a detail to tell them apart, such as a shift.`)
}
async function assertAccount(client: pg.PoolClient, state: WorkflowState, loginId: string, own?: string) {
  if (!loginId) return
  if ((state.machinists ?? []).some((person) => person.id !== own && !person.removedAt && person.accountLoginId?.toLowerCase() === loginId.toLowerCase())) throw new DomainError('conflict', 'This account is already linked to a machinist.')
  const found = await client.query('select 1 from users u join user_roles r on r.user_id=u.id where lower(u.login_id)=lower($1) and u.status=$2 and r.role=$3', [loginId, 'active', 'mechanist'])
  if (!found.rowCount) throw new DomainError('invalid', 'Enter an active account login ID with the Mechanist role.')
}

function find(state: WorkflowState, id: string) {
  const machinists = [...state.machinists ?? []]
  const index = machinists.findIndex((person) => person.id === id)
  if (index < 0) throw new DomainError('not_found', 'Machinist not found.')
  return { machinists, index, machinist: machinists[index] }
}

/** PPC's machinist directory: create, edit, delete (kept on record) and restore. */
export const machinistRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/machinists', { preHandler: requirePermission('machinists:read') }, async () => {
    const { state } = await readState(pool)
    return { machinists: (state.machinists ?? []).map(visible), history: state.audit.filter((event) => typeof event.machinistId === 'string') }
  })

  app.post('/machinists', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const fields = parse(createPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      assertNameFree(state, fields.name)
      await assertAccount(client, state, fields.accountLoginId)
      const machinist: MachinistRecord = {
        id: randomUUID(), code: nextMachinistCode(state.machinists ?? []), name: fields.name, skills: fields.skills,
        ...(fields.phone ? { phone: fields.phone } : {}), ...(fields.email ? { email: fields.email } : {}), ...(fields.accountLoginId ? { accountLoginId: fields.accountLoginId } : {}),
        addedAt: new Date().toISOString(), addedBy: auth.displayName, revision: 0,
      }
      const changes: Change[] = [{ field: 'code', before: null, after: machinist.code }, ...FIELDS.filter((field) => valueOf(machinist, field)).map((field) => ({ field, before: null, after: valueOf(machinist, field) }))]
      const audit = await record(client, state, auth, machinist, 'Machinist added', changes)
      return { state: { ...state, machinists: [...state.machinists ?? [], machinist], audit }, result: visible(machinist) }
    })
  })

  // Editing needs no reason; the history records who changed what. A renamed machinist keeps their earlier assignments.
  app.put('/machinists/:id', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    const { revision, ...fields } = parse(editPayload, request.body)
    return withLockedState(pool, async (state, _, client) => {
      const { machinists, index, machinist: before } = find(state, id)
      if (before.removedAt) throw new DomainError('conflict', 'This machinist was deleted. Restore them before editing.')
      if ((before.revision ?? 0) !== revision) throw new DomainError('conflict', 'Machinist changed after you opened it. Refresh the directory.')
      await assertAccount(client, state, fields.accountLoginId, id)
      const after: MachinistRecord = { ...before, name: fields.name, skills: fields.skills, revision: revision + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }
      for (const key of ['phone', 'email', 'accountLoginId'] as const) { if (fields[key]) after[key] = fields[key]; else delete after[key] }
      const changes: Change[] = FIELDS.filter((field) => valueOf(before, field) !== valueOf(after, field)).map((field) => ({ field, before: valueOf(before, field) || null, after: valueOf(after, field) || null }))
      if (!changes.length) throw new DomainError('invalid', 'Nothing changed.')
      let parts = state.parts
      if (after.name !== before.name) {
        assertNameFree(state, after.name, id)
        const assigned = (part: (typeof parts)[number]) => part.ppc.route === 'In-house' && (part.ppc.material as MaterialFlow | undefined)?.assignedMachinist === before.name
        const count = parts.filter(assigned).length
        if (count) {
          parts = parts.map((part) => assigned(part) ? { ...part, ppc: { ...part.ppc, material: { ...(part.ppc.material as MaterialFlow), assignedMachinist: after.name } } } : part)
          changes.push({ field: 'assignments', before: `${count} ${count === 1 ? 'part' : 'parts'} as ${before.name}`, after: `${count} ${count === 1 ? 'part' : 'parts'} as ${after.name}` })
        }
      }
      machinists[index] = after
      const audit = await record(client, state, auth, after, 'Machinist edited', changes)
      return { state: { ...state, parts, machinists, audit }, result: visible(after) }
    })
  })

  // Deleting keeps the record: parts already assigned still show the name, and the machinist can be restored.
  app.delete('/machinists/:id', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    return withLockedState(pool, async (state, _, client) => {
      const { machinists, index, machinist: before } = find(state, id)
      if (before.removedAt) throw new DomainError('conflict', 'This machinist was already deleted.')
      // Only work still in the plan counts: a job stranded on a closed order holds nobody.
      if (machinePlan(state).jobs.some((job) => job.machinistId === id && (job.status === 'Running' || job.status === 'Paused')))
        throw new DomainError('conflict', 'Stop this machinist’s active machine work before deleting the directory entry.')
      const machinist: MachinistRecord = { ...before, removedAt: new Date().toISOString(), removedBy: auth.displayName, revision: (before.revision ?? 0) + 1 }
      machinists[index] = machinist
      const audit = await record(client, state, auth, machinist, 'Machinist deleted', [{ field: 'status', before: 'Active', after: 'Deleted' }])
      return { state: { ...state, machinists, audit }, result: visible(machinist) }
    })
  })

  app.post('/machinists/:id/restore', { preHandler: requirePermission('machinists:write') }, async (request) => {
    const auth = requireAuth(request)
    const { id } = request.params as { id: string }
    return withLockedState(pool, async (state, _, client) => {
      const { machinists, index, machinist: before } = find(state, id)
      if (!before.removedAt) throw new DomainError('conflict', 'This machinist is already active.')
      assertNameFree(state, before.name, id)
      const { removedAt: _at, removedBy: _by, ...rest } = before
      const machinist: MachinistRecord = { ...rest, restoredAt: new Date().toISOString(), restoredBy: auth.displayName, revision: (before.revision ?? 0) + 1 }
      machinists[index] = machinist
      const audit = await record(client, state, auth, machinist, 'Machinist restored', [{ field: 'status', before: 'Deleted', after: 'Active' }])
      return { state: { ...state, machinists, audit }, result: visible(machinist) }
    })
  })
}
