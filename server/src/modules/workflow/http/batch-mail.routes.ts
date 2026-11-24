import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { MATERIAL_UNITS, instructionWords } from '../../../shared/domain/vendor-terms.js'
import { line } from '../../../shared/domain/input-schemas.js'
import { ORDER_KEY } from '../../../shared/domain/orders.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { parsePayload, type MailDeps } from '../../procurement/application/send-mail.js'
import { reconcileDispatch, sendBatch } from '../application/batch-mail.js'

export const termsSchema = z.record(z.string(), z.object({
  instruction: z.string().trim().min(1).refine((value) => instructionWords(value) <= 250, 'Instruction must be 250 words or fewer.'),
  materials: z.record(z.string(), z.discriminatedUnion('source', [
    // Accept older clients that still send vendor material details, then discard those unused fields.
    z.object({ source: z.literal('vendor'), specification: z.string().optional(), quantity: z.number().optional(), unit: z.enum(MATERIAL_UNITS).optional(), sizeNote: z.string().optional(), expectedReturn: z.number().optional() }).strict(),
    z.object({ source: z.literal('house'), specification: z.string().trim().min(1).max(500),
      quantity: z.number().finite().nonnegative(), unit: z.enum(MATERIAL_UNITS),
      sizeNote: z.string().trim().max(500).optional(), expectedReturn: z.number().finite().nonnegative(),
    }).strict(),
  ]).transform((material) => material.source === 'vendor' ? { source: 'vendor' as const } : material)),
}).strict())
const payload = z.object({ machineCode: z.string().regex(ORDER_KEY), requestId: z.uuid(), excludedPartIds: z.array(z.string().min(1).max(120)).max(20000).default([]), onlyPartIds: z.array(z.string().min(1).max(120)).max(500).optional(), termsByVendor: termsSchema.optional() }).strict()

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
