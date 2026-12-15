import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { cleanLine, reasonIssue } from '../../../shared/domain/input-rules.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { applyPartAssignments } from '../application/machine-assignments.js'
import { isQuickType, MAX_OPERATIONS, OPERATION_TYPES } from '../application/operation-plan.js'
import { recordMachineChange, shopMachineList } from '../application/shop-machines.js'
import { machinePlan, MAX_SETUP_MINUTES, type MachinePlanView } from '../application/machine-plan.js'
import { applyWorkAction, WORK_ACTIONS } from '../application/machine-work.js'
import { readState, saveParts, withLockedState, type MachineJobRecord, type MachinePriority, type WorkflowState } from '../application/state.js'

const revision = z.number().int().nonnegative()
const setup = z.number().int().min(0).max(MAX_SETUP_MINUTES)
const machineBody = z.object({ code: z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9][A-Za-z0-9 -]*$/), type: z.enum(OPERATION_TYPES), setupMinutes: setup.optional() }).strict()
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter times as HH:MM.')
const calendarBody = z.object({ start: clock, end: clock, days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }).strict()
  .refine((value) => value.end > value.start, 'The shift must end after it starts.')
  .refine((value) => new Set(value.days).size === value.days.length, 'Choose each working day once.')
// `revision` is accepted from pages opened before queue tokens and ignored: a move is checked against its machine's queue.
const moveBody = z.object({ revision: revision.optional(), token: z.string().max(20_000), key: z.string().min(3).max(200), before: z.string().min(3).max(200).nullable() }).strict()
const jobStatus = z.enum(['Queued', 'Running', 'Paused', 'Stopped', 'Finished'])
// The job's own status guards an action, so unrelated writes elsewhere never refuse it; `revision` is ignored.
const actionBody = z.object({ revision: revision.optional(), expectedStatus: jobStatus.optional(),
  key: z.string().min(3).max(200), action: z.enum(WORK_ACTIONS), completedPieces: z.number().int().nonnegative().optional() }).strict()
/** PPC stepping in for a machinist in an emergency: start or stop one job, with a reason. */
const overrideBody = z.object({ key: z.string().min(3).max(200), action: z.enum(['Start', 'Stop']), expectedStatus: jobStatus,
  completedPieces: z.number().int().nonnegative().optional(), reason: z.string().max(1000) }).strict()
/** One operation's physical machine, checked against the part revision the planner saw. Its machinist is the machine's. */
const assignBody = z.object({ key: z.string().min(3).max(200), partRevision: revision, machineId: z.string().min(1).max(100).nullable() }).strict()
/** PPC's Machine settings: who runs the machine, its setup time and whether it is available. Code and type are the Director's. */
const settingsBody = z.object({ revision, machinistId: z.string().uuid().nullable(), setupMinutes: setup, status: z.enum(['Active', 'Out of service']) }).strict()
const resetBody = z.object({ machineId: z.string().min(1).max(100), token: z.string().max(20_000) }).strict()
const operationSheetBody = z.object({ revision: revision.optional(), parts: z.array(z.object({ partId: z.string().uuid(), partRevision: revision,
  steps: z.array(z.object({ id: z.string().min(1).max(40).optional(), type: z.enum(OPERATION_TYPES), hoursPerPiece: z.string().max(30),
    machineId: z.string().uuid().nullable() }).strict()).max(MAX_OPERATIONS),
  /** PPC reviewed that this save withdraws the part's lot from Quality, at this Quality revision. */
  reinspect: z.object({ qualityRevision: revision }).strict().optional(),
}).strict()).min(1).max(500) }).strict()

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new DomainError('invalid', result.error.issues[0]?.message ?? 'Invalid request.')
  return result.data
}
function ownWork(state: WorkflowState, loginId: string) {
  const person = (state.machinists ?? []).find((item) => !item.removedAt && item.accountLoginId?.toLowerCase() === loginId.toLowerCase())
  if (!person) throw new DomainError('forbidden', 'Your account is not linked to an active machinist. Ask PPC to link your login ID in the machinist directory.')
  return person
}
const active = (status?: MachineJobRecord['status']) => status === 'Running' || status === 'Paused'
/** Waiting work PPC can reorder: not running, paused, finished or blocked. */
const movable = (job: MachinePlanView['jobs'][number]) => !job.blocker && (job.status === 'Queued' || job.status === 'Stopped')

function movePreview(state: WorkflowState, version: number, key: string, before: string | null, token: string, actor: string) {
  const current = machinePlan(state, version)
  const moved = current.jobs.find((item) => item.key === key)
  if (!moved?.machineId || !movable(moved)) throw new DomainError('invalid', 'Only ready waiting jobs can move.')
  if (current.machines.find((machine) => machine.id === moved.machineId)?.queueToken !== token) throw new DomainError('conflict', 'This machine queue changed. Refresh and review it again.')
  if (before === key) throw new DomainError('invalid', 'Choose another position.')
  const target = before ? current.jobs.find((item) => item.key === before) : undefined
  if (before && (!target || target.machineId !== moved.machineId || !movable(target)))
    throw new DomainError('invalid', 'Active and blocked work stays where it is. Move among ready waiting jobs on the same physical machine.')
  const ordered = current.jobs.filter((item) => item.machineId === moved.machineId && item.status !== 'Finished' && !item.blocker)
    .sort((a, b) => (a.startMinutes ?? Number.MAX_SAFE_INTEGER) - (b.startMinutes ?? Number.MAX_SAFE_INTEGER) || a.partNo.localeCompare(b.partNo))
    .map((item) => item.key).filter((item) => item !== key)
  const index = before ? ordered.indexOf(before) : ordered.length
  ordered.splice(index, 0, key)
  const priorities = { ...state.machinePriorities, [moved.machineId]: { edges: ordered.slice(1).map((after, i) => ({ before: ordered[i], after })), updatedAt: new Date().toISOString(), updatedBy: actor } satisfies MachinePriority }
  const next = machinePlan(state, version, new Date(), priorities)
  if (next.issue || next.jobs.find((item) => item.key === key)?.blocker) throw new DomainError('conflict', next.issue ?? 'This move conflicts with operation precedence.')
  return { current, next, priorities }
}

/** The machine back on the automatic ranking: PPC's saved sequence on it removed. */
function resetPreview(state: WorkflowState, version: number, machineId: string, token: string) {
  const current = machinePlan(state, version)
  const machine = current.machines.find((item) => item.id === machineId)
  if (!machine) throw new DomainError('not_found', 'Physical machine not found.')
  if (machine.queueToken !== token) throw new DomainError('conflict', 'This machine queue changed. Refresh and review it again.')
  if (!state.machinePriorities?.[machineId]) throw new DomainError('invalid', 'This machine already follows the automatic ranking.')
  const { [machineId]: _cleared, ...priorities } = state.machinePriorities
  return { current, next: machinePlan(state, version, new Date(), priorities), priorities }
}

/** Cross-order physical-machine plan and the machinist's own work clock. */
export const machinePlanRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.post('/operation-sheet/save', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(operationSheetBody, request.body)
    if (new Set(body.parts.map((item) => item.partId)).size !== body.parts.length) throw new DomainError('invalid', 'Each part can appear only once.')
    const { state } = await readState(pool)
    const parts = body.parts.map((item) => {
      const part = state.parts.find((candidate) => candidate.id === item.partId)
      if (!part) throw new DomainError('not_found', 'Part no longer exists.')
      return { ...part, revision: item.partRevision, ppc: { ...part.ppc,
        operations: item.steps.map(({ id, type, hoursPerPiece }) => ({ ...(id ? { id } : {}), type, hoursPerPiece })) } }
    })
    // Each part's revision guards its route and its assignments; writes elsewhere in the shop do not refuse the save.
    const saved = await saveParts(pool, auth, { sheet: 'PPC', parts, reason: '',
      operationAssignments: body.parts.map((item) => ({ partId: item.partId, assignments: item.steps.map((step, index) => ({ index, machineId: step.machineId })) })),
      reinspect: body.parts.flatMap((item) => item.reinspect ? [{ partId: item.partId, qualityRevision: item.reinspect.qualityRevision }] : []) })
    const latest = await readState(pool)
    return { ...saved, plan: machinePlan(latest.state, latest.version) }
  })
  app.get('/machine-plan', { preHandler: requirePermission('parts.planning:write') }, async () => {
    const { state, version } = await readState(pool)
    return machinePlan(state, version)
  })

  // The Director's machine directory: the machines with who runs them and their open work, no part data.
  app.get('/shop-machines', { preHandler: requirePermission('shopmachines:write') }, async () => shopMachineList((await readState(pool)).state))

  // Only the Director adds a machine, or changes its code, type or setup time. A new planned machine has no machinist until PPC picks one.
  app.post('/machine-plan/machines', { preHandler: requirePermission('shopmachines:write') }, async (request) => {
    const auth = requireAuth(request), fields = parse(machineBody, request.body)
    return withLockedState(pool, async (state, _version, client) => {
      if ((state.shopMachines ?? []).some((item) => item.code.toLowerCase() === fields.code.toLowerCase())) throw new DomainError('conflict', 'This physical machine code already exists.')
      const machine = { ...fields, setupMinutes: fields.setupMinutes ?? 0, workedSeconds: 0, id: randomUUID(), status: 'Active' as const, machinistId: null, revision: 0, createdAt: new Date().toISOString(), createdBy: auth.displayName }
      const audit = await recordMachineChange(client, state, auth, 'Director', machine, 'Machine added', [{ field: 'Machine', before: null, after: `${machine.code} · ${machine.type} · ${machine.setupMinutes} min setup` }])
      const next = { ...state, shopMachines: [...state.shopMachines ?? [], machine], audit }
      return { state: next, result: { ...shopMachineList(next), id: machine.id } }
    })
  })

  app.put('/machine-plan/machines/:id', { preHandler: requirePermission('shopmachines:write') }, async (request) => {
    const auth = requireAuth(request)
    const fields = parse(machineBody.extend({ revision }), request.body)
    const { id } = request.params as { id: string }
    return withLockedState(pool, async (state, _version, client) => {
      const machines = [...state.shopMachines ?? []], index = machines.findIndex((item) => item.id === id)
      if (index < 0) throw new DomainError('not_found', 'Physical machine not found.')
      const old = machines[index]
      if (fields.revision !== old.revision) throw new DomainError('conflict', 'This machine changed. Refresh and review it again.')
      if (machines.some((item) => item.id !== id && item.code.toLowerCase() === fields.code.toLowerCase())) throw new DomainError('conflict', 'This machine code already exists.')
      const own = machinePlan(state).jobs.filter((item) => item.machineId === id)
      if (fields.type !== old.type && own.some((item) => item.status !== 'Finished')) throw new DomainError('conflict', 'Move the open jobs before changing machine type.')
      const setupMinutes = fields.setupMinutes ?? old.setupMinutes ?? 0
      const changes = [['Code', old.code, fields.code], ['Type', old.type, fields.type], ['Setup time', `${old.setupMinutes ?? 0} min`, `${setupMinutes} min`]]
        .filter(([, before, after]) => before !== after).map(([field, before, after]) => ({ field, before, after }))
      if (!changes.length) throw new DomainError('invalid', 'Nothing changed.')
      // A new type needs a machinist with that skill: the old one stays only if they have it.
      const person = (state.machinists ?? []).find((item) => item.id === old.machinistId)
      const keeps = !isQuickType(fields.type) && (fields.type === old.type || !!person?.skills.includes(fields.type))
      const machinistId = keeps ? old.machinistId : null
      if (old.machinistId && !machinistId) changes.push({ field: 'Machinist', before: person?.name ?? 'None', after: 'None' })
      machines[index] = { ...old, code: fields.code, type: fields.type, setupMinutes, machinistId, revision: old.revision + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }
      const audit = await recordMachineChange(client, state, auth, 'Director', machines[index], 'Machine edited', changes)
      const next = { ...state, shopMachines: machines, audit }
      return { state: next, result: shopMachineList(next) }
    })
  })

  // PPC's Machine settings. A new machinist takes over every operation on the machine, the running one included.
  app.put('/machine-plan/machines/:id/settings', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request), fields = parse(settingsBody, request.body)
    const { id } = request.params as { id: string }
    return withLockedState(pool, async (state, version, client) => {
      const machines = [...state.shopMachines ?? []], index = machines.findIndex((item) => item.id === id)
      if (index < 0) throw new DomainError('not_found', 'Physical machine not found.')
      const old = machines[index]
      if (fields.revision !== old.revision) throw new DomainError('conflict', 'This machine changed. Refresh and review it again.')
      const quick = isQuickType(old.type)
      if (quick && fields.machinistId) throw new DomainError('invalid', 'Quick machines have no fixed machinist: whoever is free does the work.')
      const plan = machinePlan(state, version)
      const own = plan.jobs.filter((item) => item.machineId === id)
      if (fields.status !== 'Active' && own.some((item) => active(item.status))) throw new DomainError('conflict', 'Stop the current work before marking this machine out of service.')
      const people = state.machinists ?? []
      const machinistId = quick ? null : fields.machinistId
      if (machinistId && machinistId !== old.machinistId) {
        const person = people.find((item) => item.id === machinistId && !item.removedAt)
        if (!person) throw new DomainError('invalid', 'Choose an active machinist from the directory.')
        if (!person.skills.includes(old.type)) throw new DomainError('invalid', `${person.name} is not skilled in ${old.type}. Add the skill in the machinist directory first.`)
        const elsewhere = plan.jobs.find((item) => item.machineId !== id && item.machinistId === person.id && active(item.status))
        if (elsewhere && own.some((item) => active(item.status)))
          throw new DomainError('conflict', `${person.name} has work running or on hold on ${plan.machines.find((machine) => machine.id === elsewhere.machineId)?.code ?? 'another machine'}. Stop or finish one of the two jobs first.`)
      }
      const name = (person?: string | null) => people.find((item) => item.id === person)?.name ?? 'None'
      const changes = [['Machinist', name(old.machinistId), name(machinistId)], ['Setup time', `${old.setupMinutes ?? 0} min`, `${fields.setupMinutes} min`], ['Availability', old.status, fields.status]]
        .filter(([, before, after]) => before !== after).map(([field, before, after]) => ({ field, before, after }))
      if (!changes.length && (old.machinistId ?? null) === machinistId) throw new DomainError('invalid', 'Nothing changed.')
      machines[index] = { ...old, machinistId, setupMinutes: fields.setupMinutes, status: fields.status, revision: old.revision + 1, updatedAt: new Date().toISOString(), updatedBy: auth.displayName }
      const audit = await recordMachineChange(client, state, auth, 'PPC', machines[index], 'Machine settings', changes)
      const next = { ...state, shopMachines: machines, audit }
      return { state: next, result: machinePlan(next, version + 1) }
    })
  })

  app.put('/machine-plan/calendar', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const fields = parse(calendarBody, request.body)
    return withLockedState(pool, async (state, version) => {
      const next = { ...state, shopCalendar: { start: fields.start, end: fields.end, days: [...fields.days].sort() } }
      return { state: next, result: machinePlan(next, version + 1) }
    })
  })

  app.post('/machine-plan/preview', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const body = parse(moveBody, request.body), { state, version } = await readState(pool)
    const { current, next } = movePreview(state, version, body.key, body.before, body.token, requireAuth(request).displayName)
    return { before: current, after: next }
  })
  app.post('/machine-plan/move', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const body = parse(moveBody, request.body), auth = requireAuth(request)
    return withLockedState(pool, async (state, version) => {
      const { next, priorities } = movePreview(state, version + 1, body.key, body.before, body.token, auth.displayName)
      return { state: { ...state, machinePriorities: priorities }, result: next }
    })
  })

  app.post('/machine-plan/reset/preview', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const body = parse(resetBody, request.body), { state, version } = await readState(pool)
    const { current, next } = resetPreview(state, version, body.machineId, body.token)
    return { before: current, after: next }
  })
  app.post('/machine-plan/reset', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const body = parse(resetBody, request.body)
    return withLockedState(pool, async (state, version) => {
      const { next, priorities } = resetPreview(state, version + 1, body.machineId, body.token)
      return { state: { ...state, machinePriorities: priorities }, result: next }
    })
  })

  // An emergency: PPC starts or stops one job for its machinist, under the same rules as the shop floor, with a reason in the part's history.
  app.post('/machine-plan/override', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(overrideBody, request.body)
    const problem = reasonIssue(body.reason)
    if (problem) throw new DomainError('invalid', problem)
    return withLockedState(pool, async (state, version, client) => {
      const applied = await applyWorkAction(state, version, client, { key: body.key, action: body.action, expectedStatus: body.expectedStatus,
        completedPieces: body.completedPieces, reason: cleanLine(body.reason), actor: { userId: auth.userId, name: auth.displayName, role: 'PPC' } })
      return { state: applied.state, result: machinePlan(applied.state, version + 1) }
    })
  })

  // One operation's machine from the plan, with the operation sheet's checks; the part revision guards it.
  app.post('/machine-plan/assign', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(assignBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const plan = machinePlan(state, version)
      const job = plan.jobs.find((item) => item.key === body.key)
      if (!job) throw new DomainError('not_found', 'This operation is no longer in the plan.')
      const index = state.parts.findIndex((item) => item.id === job.partId), part = state.parts[index]
      if ((part.revision ?? 0) !== body.partRevision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Refresh and review it again.`)
      const assignments = plan.jobs.filter((item) => item.partId === job.partId).map((item) => item.key === job.key
        ? { stepId: item.stepId, machineId: body.machineId }
        : { stepId: item.stepId, machineId: item.machineId ?? null })
      const machineJobs = { ...state.machineJobs }
      if (!applyPartAssignments(state, part.id, assignments, auth.displayName, machineJobs, plan).length) throw new DomainError('invalid', 'Choose a different machine.')
      const label = (machineId?: string | null) => state.shopMachines?.find((machine) => machine.id === machineId)?.code ?? 'No machine'
      const at = new Date().toISOString()
      const event = { id: randomUUID(), batchId: randomUUID(), partId: part.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason: '',
        changes: [{ field: `Operation ${job.index + 1} machine`, before: label(job.machineId), after: label(body.machineId) }] }
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, event.role, '', JSON.stringify(event.changes), at])
      const parts = state.parts.map((item, position) => position === index ? { ...item, revision: (item.revision ?? 0) + 1 } : item)
      const next = { ...state, parts, machineJobs, audit: [event, ...state.audit] }
      return { state: next, result: machinePlan(next, version + 1) }
    })
  })

  app.get('/my-work', { preHandler: requirePermission('machine.work:read') }, async (request) => {
    const auth = requireAuth(request), { state, version } = await readState(pool)
    const person = ownWork(state, auth.loginId), view = machinePlan(state, version)
    const jobs = view.jobs.filter((item) => item.machinistId === person.id)
    const machineIds = new Set(jobs.map((item) => item.machineId))
    return { revision: version, asOf: view.asOf, person: { id: person.id, code: person.code, name: person.name },
      machines: view.machines.filter((machine) => machineIds.has(machine.id)).map((machine) => ({ id: machine.id, code: machine.code, type: machine.type, status: machine.status })), jobs }
  })

  app.post('/my-work/action', { preHandler: requirePermission('machine.work:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(actionBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const person = ownWork(state, auth.loginId)
      return applyWorkAction(state, version, client, { key: body.key, action: body.action, expectedStatus: body.expectedStatus, completedPieces: body.completedPieces,
        machinistId: person.id, actor: { userId: auth.userId, name: auth.displayName, role: 'Mechanist' } })
    })
  })
}
