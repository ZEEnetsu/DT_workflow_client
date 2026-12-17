import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { notify } from '../../notifications/application/notify.js'
import type { WorkActor } from '../application/machine-work.js'
import { isQuickType } from '../application/operation-plan.js'
import { applyFloorDone, CALL_REASONS, floorNotice, floorPerson, shopFloorView, takeQuickJob, undoWorkEvent } from '../application/shop-floor.js'
import { autoStartReady } from '../application/auto-machine-work.js'
import { readState, withLockedState } from '../application/state.js'

const id = z.string().min(1).max(200)
const doneBody = z.object({ key: id, machinistId: id, expectedStatus: z.enum(['Queued', 'Running', 'Paused', 'Stopped', 'Finished']) }).strict()
const takeBody = z.object({ key: id, machinistId: id, expectedStatus: z.enum(['Queued', 'Running', 'Paused', 'Stopped', 'Finished']) }).strict()
const undoBody = z.object({ eventId: z.string().uuid() }).strict()
const callBody = z.object({ machinistId: id, reason: z.enum(CALL_REASONS) }).strict()

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (!result.success) throw new DomainError('invalid', result.error.issues[0]?.message ?? 'Invalid request.')
  return result.data
}

/** The shared Job Floor screen records quick-job take and every operation's completion. */
export const shopFloorRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  const actorFor = (auth: ReturnType<typeof requireAuth>, name: string): WorkActor => ({ userId: auth.userId, name: `${name} · shop floor`, role: 'Shop floor' })

  app.get('/shop-floor', { preHandler: requirePermission('shopfloor:read') }, async () => {
    const { state, version } = await readState(pool)
    return shopFloorView(state, version)
  })

  app.post('/shop-floor/take', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(takeBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const person = floorPerson(state, body.machinistId)
      const applied = await takeQuickJob(state, version, client, { key: body.key, machinistId: person.id, expectedStatus: body.expectedStatus, actor: actorFor(auth, person.name) })
      return { state: applied.state, result: { ...applied.result, view: shopFloorView(applied.state, version + 1) } }
    }, undefined, { autoStart: false })
  })

  app.post('/shop-floor/done', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(doneBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const person = floorPerson(state, body.machinistId)
      const applied = await applyFloorDone(state, version, client, { key: body.key, machinistId: person.id, expectedStatus: body.expectedStatus, actor: actorFor(auth, person.name) })
      const automatic = await autoStartReady(applied.state, version + 1, client)
      return { state: automatic.state, result: { eventId: applied.result.eventId, undoable: applied.result.undoable && !automatic.started, view: shopFloorView(automatic.state, version + 1) } }
    }, undefined, { autoStart: false })
  })

  app.post('/shop-floor/undo', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const auth = requireAuth(request), body = parse(undoBody, request.body)
    return withLockedState(pool, async (state, version, client) => {
      const applied = await undoWorkEvent(state, version, client, { eventId: body.eventId, actor: { userId: auth.userId, name: 'Shop-floor screen', role: 'Shop floor' } })
      return { state: applied.state, result: { view: shopFloorView(applied.state, version + 1) } }
    }, undefined, { autoStart: false })
  })

  app.post('/shop-floor/call', { preHandler: requirePermission('shopfloor:write') }, async (request) => {
    const body = parse(callBody, request.body)
    const { state } = await readState(pool)
    const person = floorPerson(state, body.machinistId)
    // The machines the caller runs, so PPC knows where to go.
    const codes = (state.shopMachines ?? []).filter((machine) => machine.machinistId === person.id && !isQuickType(machine.type)).map((machine) => machine.code)
    await notify(pool, floorNotice(body.reason, person.name, codes.length ? `At ${codes.join(', ')}` : 'Quick jobs'))
    return { ok: true }
  })
}
