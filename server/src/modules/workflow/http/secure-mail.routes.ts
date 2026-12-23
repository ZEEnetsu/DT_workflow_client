import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { dayIssue, emailIssue, moneyIssue } from '../../../shared/domain/input-rules.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { parsePayload, type MailDeps } from '../../procurement/application/send-mail.js'
import { assertOrderActive, readState, type PartRecord, type WorkflowState } from '../application/state.js'
import { batchMailRoutes, termsSchema } from './batch-mail.routes.js'
import { sendBatch, type BatchResponse } from '../application/batch-mail.js'

interface VendorFlow { sourcing?: 'RFQ' | 'Direct'; selectedVendorCodes: string[]; rfqSentAt?: string; rfqSentTo?: Record<string, string>; quotes: { vendorCode: string; price: string; expectedDate: string }[]; winningVendorCode?: string; orderSentAt?: string; orderDate: string; deliveryStatus: string }
const flowOf = (part: PartRecord): VendorFlow => {
  const flow = part.ppc.vendor as VendorFlow | undefined
  if (part.kind !== 'MFG' || part.ppc.route !== 'Vendor' || !part.drawing || !flow) throw new DomainError('invalid', 'This MFG part is not ready for vendor mail.')
  return flow
}
const checkVendor = (vendors: Record<string, unknown>[], code: string) => {
  const vendor = vendors.find((item) => item.code === code)
  if (vendor?.deletedAt) throw new DomainError('invalid', `Vendor ${String(vendor.name ?? code)} was deleted.`)
  if (!vendor || typeof vendor.email !== 'string' || !vendor.email.trim() || emailIssue(vendor.email)) throw new DomainError('invalid', `Vendor ${String(vendor?.name ?? code)} has no valid email. The Director can add it in the vendor directory.`)
}
/** A row's Send: `requestId` lets a retry after a lost reply find the same send instead of starting another. */
const singlePayload = z.object({ partId: z.string().trim().min(1, 'Part ID is required.').max(120), requestId: z.uuid().optional(), termsByVendor: termsSchema.optional() }).strict()

/** Why the part cannot be emailed now, in the words the row shows; the send itself goes through the combined dispatch. */
function checkSingle(state: WorkflowState, part: PartRecord, kind: 'RFQ' | 'ORDER') {
  assertOrderActive(state, part.machineCode)
  const flow = flowOf(part)
  if (kind === 'RFQ') {
    if (flow.sourcing === 'Direct') throw new DomainError('invalid', 'Direct orders do not send RFQs.')
    const codes = flow.selectedVendorCodes.filter((code) => code && !flow.rfqSentTo?.[code])
    if (!codes.length || codes.length > 5 || new Set(codes).size !== codes.length) throw new DomainError('invalid', 'Choose one to five unsent vendors.')
    for (const code of codes) checkVendor(state.vendors, code)
    return
  }
  if (flow.orderSentAt) throw new DomainError('conflict', 'The order was already sent.')
  const winner = flow.winningVendorCode
  const quote = flow.quotes.find((item) => item.vendorCode === winner)
  // A direct order goes to its one vendor; otherwise the winner must have had the RFQ. Every PO carries its unit price.
  if (!winner || !quote?.expectedDate || (flow.sourcing !== 'Direct' && (!flow.rfqSentTo?.[winner] || !quote.price))) throw new DomainError('invalid', flow.sourcing === 'Direct' ? 'Choose the vendor and delivery date first.' : 'Choose an RFQ recipient with a priced quotation and delivery date.')
  if (!quote.price?.trim()) throw new DomainError('invalid', `${part.partNo}: record the agreed unit price in the part’s details on Get quotation before sending the purchase order.`)
  const problem = (quote.price && moneyIssue(quote.price, { label: 'Unit price' })) || dayIssue(quote.expectedDate, 'Delivery date')
  if (problem) throw new DomainError('invalid', `${part.partNo}: ${problem} Correct it on Get quotation.`)
  checkVendor(state.vendors, winner)
}

export const secureMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps; fromName: string }> = async (app, { pool, deps, fromName }) => {
  await app.register(batchMailRoutes, { pool, deps })
  app.get('/status', { preHandler: requirePermission('rfq:send') }, async () => ({ mode: deps.mode, from: fromName, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true, requiresAuth: true }))

  /**
   * One part's RFQ or purchase order uses the same dispatch protection as Send all pending: a retry reuses the
   * failed email and its PO number, an email whose delivery is uncertain is never resent automatically, and a
   * failed combined PO that includes the part is retried whole.
   */
  const send = async (body: unknown, kind: 'RFQ' | 'ORDER', auth: AuthContext): Promise<BatchResponse & { poNumber?: string }> => {
    const { partId, requestId, termsByVendor } = parsePayload(singlePayload, body)
    const { state } = await readState(pool)
    const part = state.parts.find((item) => item.id === partId)
    if (!part) throw new DomainError('not_found', 'Part not found.')
    // A retry of a request that already ran reports its outcome, whatever the part looks like now.
    try { checkSingle(state, part, kind) } catch (error) {
      if (!requestId || !(await pool.query('select * from workflow_mail_batches where id=$1', [requestId])).rows.length) throw error
    }
    const response = await sendBatch(pool, deps, kind, { machineCode: part.machineCode, requestId: requestId ?? randomUUID(), excludedPartIds: [], onlyPartIds: [partId], termsByVendor }, auth)
    const poNumber = response.results.find((result) => result.partIds.includes(partId))?.poNumber
    return poNumber ? { ...response, poNumber } : response
  }

  app.post('/rfq', { preHandler: requirePermission('rfq:send') }, async (request) => send(request.body, 'RFQ', requireAuth(request)))
  app.post('/order', { preHandler: requirePermission('orders:send') }, async (request) => send(request.body, 'ORDER', requireAuth(request)))
}
