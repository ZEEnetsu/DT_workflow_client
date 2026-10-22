import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { line } from '../../../shared/domain/input-schemas.js'
import { ORDER_KEY } from '../../../shared/domain/orders.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { parsePayload, type MailDeps } from '../../procurement/application/send-mail.js'
import { reconcileDispatch, sendBatch } from '../application/batch-mail.js'

const payload = z.object({ machineCode: z.string().regex(ORDER_KEY), requestId: z.uuid(), excludedPartIds: z.array(z.string().min(1).max(120)).max(20000).default([]), onlyPartIds: z.array(z.string().min(1).max(120)).max(500).optional() }).strict()

export const batchMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps }> = async (app, { pool, deps }) => {
  for (const [path, kind, permission] of [['/rfq/batch', 'RFQ', 'rfq:send'], ['/order/batch', 'ORDER', 'orders:send']] as const) {
    app.post(path, { preHandler: requirePermission(permission) }, async (request) => sendBatch(pool, deps, kind, parsePayload(payload, request.body), requireAuth(request)))
  }
  app.post('/dispatches/:id/reconcile', { preHandler: requirePermission('rfq:send') }, async (request) => {
    const { id } = parsePayload(z.object({ id: z.uuid() }), request.params)
    const body = parsePayload(z.object({ delivery: z.enum(['sent', 'not-sent']), mailboxChecked: z.literal(true), messageId: line('Message reference', { min: 1, max: 255 }).optional() }).strict(), request.body)
    return reconcileDispatch(pool, id, body.delivery, body.messageId, requireAuth(request))
  })
}
