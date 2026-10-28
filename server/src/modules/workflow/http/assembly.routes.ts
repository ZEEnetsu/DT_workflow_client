import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { isOrderKey } from '../../../shared/domain/orders.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { assemblyCodeOf, assemblySummary, changeBuild, raiseIssue, serialsOf } from '../application/quality.js'
import { assemblyBoard, assemblyView } from '../application/quality-views.js'
import { readState, withLockedState, type WorkflowState } from '../application/state.js'
import { blockedReason, isPublished } from '../application/order-status.js'
import { INSERT_EVENT, parseBody } from './quality.routes.js'

const revision = z.number().int().nonnegative()
const buildPayload = z.object({ action: z.enum(['start', 'complete']), revision }).strict()
// Piece bounds and the trimmed remark length are checked against the part by raiseIssue.
const issuePayload = z.object({ qualityRevision: revision, pieces: z.number().int(), remark: z.string().max(4000), serial: z.number().int().positive().optional() }).strict()

/** The machine whose assemblies change: published (Draft projects are not on the board) and still active. */
function activeMachine(state: WorkflowState, code: string) {
  const machine = state.machines.find((item) => item.code === code && isPublished(item))
  if (!machine) throw new DomainError('not_found', 'Machine not found.')
  if (machine.status === 'On hold') throw new DomainError('conflict', blockedReason(machine, 'built')!)
  if (machine.status !== 'Active') throw new DomainError('conflict', 'This project is not active, so its assemblies can no longer change.')
  return machine
}

/** Assembly: the build board, Start build / Complete, and part issues that send approved pieces back to Quality. */
export const assemblyRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.get('/assembly/board', { preHandler: requirePermission('assembly:read') }, async () => {
    const { state } = await readState(pool)
    return assemblyBoard(state)
  })

  // One machine's build. The older route without a machine stands for an order's only machine.
  for (const path of ['/assembly/builds/:machineCode/:assemblyCode/:serial', '/assembly/builds/:machineCode/:assemblyCode']) app.post(path, { preHandler: requirePermission('assembly:write') }, async (request) => {
    const auth = requireAuth(request)
    const { machineCode, assemblyCode, serial: serialParam } = request.params as { machineCode: string; assemblyCode: string; serial?: string }
    const input = parseBody(buildPayload, request.body, 'build change')
    if (!isOrderKey(machineCode) || !/^\d{3}$/.test(assemblyCode) || (serialParam !== undefined && !/^[1-9]\d{0,5}$/.test(serialParam))) throw new DomainError('not_found', 'Assembly not found.')
    return withLockedState(pool, async (state, _, client) => {
      const machine = activeMachine(state, machineCode)
      const serials = serialsOf(state, machine.code)
      if (serialParam === undefined && serials.length !== 1) throw new DomainError('conflict', 'This order builds several machines. Refresh the board.')
      const serial = serialParam === undefined ? serials[0] : Number(serialParam)
      const at = new Date().toISOString()
      const outcome = changeBuild(state, machine.code, assemblyCode, serial, input, { id: auth.userId, name: auth.displayName }, at)
      // A build belongs to an assembly, not a part: the event has no part id and its row names the machine.
      const event = { id: randomUUID(), partId: null, machineCode: machine.code, assemblyCode, serial, actor: auth.displayName, actorId: auth.userId, role: 'Assembly', at, reason: '', changes: outcome.changes }
      await client.query(INSERT_EVENT, [event.id, null, auth.userId, auth.displayName, event.role, '', JSON.stringify(outcome.changes), at])
      const next: WorkflowState = { ...state, assemblyBuilds: outcome.assemblyBuilds, audit: [event, ...state.audit] }
      return { state: next, result: { assembly: assemblyView(next, machine.code, assemblyCode) } }
    })
  })

  app.post('/assembly/parts/:partId/issues', { preHandler: requirePermission('assembly:write') }, async (request) => {
    const auth = requireAuth(request)
    const { partId } = request.params as { partId: string }
    const input = parseBody(issuePayload, request.body, 'issue')
    return withLockedState(pool, async (state, _, client) => {
      const index = state.parts.findIndex((part) => part.id === partId)
      const part = state.parts[index]
      if (!part || part.kind !== 'MFG') throw new DomainError('not_found', 'Part not found.')
      const machine = activeMachine(state, part.machineCode)
      const code = assemblyCodeOf(part.partNo)
      const now = new Date(), at = now.toISOString()
      const summary = assemblySummary(state, machine.code, code)
      const { serial, ...issue } = input
      const cell = serial === undefined ? undefined : summary.serials.find((item) => item.serial === serial)
      if (serial !== undefined && !cell) throw new DomainError('not_found', 'This machine is not part of the order.')
      // The pieces leave OK and go back to Quality as a new lot; a machine in build stays in build, flagged.
      const outcome = raiseIssue(part, issue, { id: auth.userId, name: auth.displayName }, at, {
        ...(serial !== undefined ? { serial, serialStatus: cell?.build?.status ?? 'Not started' } : {}),
        allCompleted: summary.completed === summary.units,
      })
      const parts = [...state.parts]; parts[index] = outcome.part
      const event = { id: randomUUID(), partId: part.id, actor: auth.displayName, actorId: auth.userId, role: 'Assembly', at, reason: '', changes: outcome.changes }
      await client.query(INSERT_EVENT, [event.id, part.id, auth.userId, auth.displayName, event.role, '', JSON.stringify(outcome.changes), at])
      const next: WorkflowState = { ...state, parts, audit: [event, ...state.audit] }
      // One notice per machine and IST day for Quality, listing the parts sent back today.
      const day = istDay(now)
      const raised = parts.filter((item) => item.machineCode === machine.code && item.quality?.issues.some((issue) => dayOf(issue.raisedAt) === day)).map((item) => item.partNo)
      await notify(client, handoffs.assemblyIssue(machine, raised, auth.displayName, day), { refresh: true })
      return { state: next, result: { assembly: assemblyView(next, machine.code, code) } }
    })
  })
}
