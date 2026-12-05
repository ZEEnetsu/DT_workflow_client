import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { issuesText } from '../../../shared/domain/input-schemas.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { changeOperationQueue } from '../application/operation-queue.js'

const key = z.string().min(3).max(200)
const revision = z.number().int().nonnegative()
const payload = z.discriminatedUnion('action', [
  z.object({ action: z.literal('move'), key, to: z.number().int().min(1).max(100_000), revision }).strict(),
  z.object({ action: z.literal('pin'), key, pin: z.enum(['top', 'bottom']).nullable(), revision }).strict(),
  z.object({ action: z.literal('assign'), key, machinistId: z.string().min(1).max(100).nullable(), revision }).strict(),
])

/** PPC's machinist plan: each move, pin and machinist choice is saved on its own. The plan itself arrives with the workspace. */
export const operationQueueRoutes: FastifyPluginAsync<{ pool: pg.Pool }> = async (app, { pool }) => {
  app.post('/projects/:code/operation-queue', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const parsed = payload.safeParse(request.body)
    if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
    return changeOperationQueue(pool, requireAuth(request), (request.params as { code: string }).code, parsed.data)
  })
}
