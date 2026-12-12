import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { notify } from '../../notifications/application/notify.js'
import { machinePlan } from '../application/machine-plan.js'
import { applyWorkAction, type WorkActor } from '../application/machine-work.js'
import { ALERT_HOLD_REASONS, applyQuickAction, CALL_REASONS, floorNotice, floorPerson, HOLD_REASONS, shopFloorView, undoWorkEvent } from '../application/shop-floor.js'
import { readState, withLockedState } from '../application/state.js'

const id = z.string().min(1).max(200)
const actionBody = z.object({ key: id, machinistId: id, action: z.enum(['Start', 'Pause', 'Resume', 'Record', 'Finish']),
  expectedStatus: z.enum(['Queued', 'Running', 'Paused', 'Stopped', 'Finished']), completedPieces: z.number().int().nonnegative().optional(), holdReason: z.enum(HOLD_REASONS).optional() }).strict()
  .refine((body) => body.action !== 'Pause' || !!body.holdReason, 'Choose why the machine is stopping.')
const quickBody = z.object({ key: id, machinistId: id, action: z.enum(['Take', 'Leave', 'Done']) }).strict()
const undoBody = z.object({ eventId: z.string().uuid() }).strict()
const callBody = z.object({ machinistId: id, reason: z.enum(CALL_REASONS) }).strict()

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new DomainError('invalid', result.error.issues[0]?.message ?? 'Invalid request.')
  return result.data
}

/**
 * The shop-floor screen: one account on one screen, where each machinist taps their name to start, hold and finish their
 * own planned work, and anyone marks quick jobs done. Every action is checked against the machinist it is for.
 */
export const shopFloorRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  const actorFor = (auth: ReturnType<typeof requireAuth>, name: string): WorkActor => ({ userId: auth.userId, name: `${name} · shop floor`, role: 'Shop floor' })

  app.get('/shop-floor', { preHandler: requirePermission('shopfloor:read') }, async () => {
    const { state, version } = await readState(pool)
    return shopFloorView(state, version)
  })

  app.post('/shop-floor/action', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(actionBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const person = floorPerson(state, body.machinistId)
      const applied = await applyWorkAction(state, version, client, { key: body.key, action: body.action, expectedStatus: body.expectedStatus, completedPieces: body.completedPieces,
        machinistId: person.id, holdReason: body.holdReason, actor: actorFor(auth, person.name) })
      if (body.action === 'Pause' && body.holdReason && ALERT_HOLD_REASONS.includes(body.holdReason)) {
        const job = applied.result.job, machine = state.shopMachines?.find((item) => item.id === job?.machineId)
        await notify(client, floorNotice('hold', body.holdReason, person.name, `${machine?.code ?? 'Machine'}${job ? ` · ${job.partNo} OP ${job.index + 1}` : ''}`))
      }
      return { state: applied.state, result: { eventId: applied.result.eventId, undoable: applied.result.undoable, view: shopFloorView(applied.state, version + 1) } }
    })
  })

  app.post('/shop-floor/quick', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(quickBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const person = floorPerson(state, body.machinistId)
      const applied = await applyQuickAction(state, version, client, { key: body.key, action: body.action, machinistId: person.id, actor: actorFor(auth, person.name) })
      return { state: applied.state, result: { eventId: applied.result.eventId, undoable: applied.result.undoable, view: shopFloorView(applied.state, version + 1) } }
    })
  })

  app.post('/shop-floor/undo', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(undoBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const applied = await undoWorkEvent(state, version, client, { eventId: body.eventId, actor: { userId: auth.userId, name: 'Shop-floor screen', role: 'Shop floor' } })
      return { state: applied.state, result: { view: shopFloorView(applied.state, version + 1) } }
    })
  })

  app.post('/shop-floor/call', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const body = parse(callBody, request.body)
    const { state, version } = await readState(pool)
    const person = floorPerson(state, body.machinistId)
    // Where the caller is working now, so PPC knows where to go.
    const job = machinePlan(state, version).jobs.find((item) => item.machinistId === person.id && (item.status === 'Running' || item.status === 'Paused'))
    const machine = state.shopMachines?.find((item) => item.id === job?.machineId)
    await notify(pool, floorNotice('call', body.reason, person.name, job ? `At ${machine?.code ?? 'the machine'} · ${job.partNo} OP ${job.index + 1}` : `${person.name} is not on a machine job`))
    return { ok: true }
  })
}
