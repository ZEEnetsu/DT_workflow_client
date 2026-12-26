import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAny, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { istDay } from '../../notifications/domain/time.js'
import { parsePayload, type MailDeps } from '../../procurement/application/send-mail.js'
import { hasUncertainDispatch } from '../application/batch-mail.js'
import { insertNotice, noticeKindOf, prepareNotice, reconcileNoticeDispatch, sendNoticeDispatch, supersedeUnsent } from '../application/cancel-mail.js'
import { activeOrder, applyCancellation, cancellableFlow, CANCEL_KINDS, vendorOrdersView, type CancelKind } from '../application/cancellation.js'
import { declineRequests, openOrderRequestOf, requestCancellations, syncRequestNotices } from '../application/cancel-request.js'
import { vendorRegister } from '../application/vendor-register.js'
import { deliveryStage, pendingPieces, type ChangeRow } from '../application/quality.js'
import { readState, withLockedState, withWorkflowLock } from '../application/state.js'
import { issuesText } from '../application/projects.js'
import { LIMITS } from '../../../shared/domain/input-rules.js'
import { optionalReason, text } from '../../../shared/domain/input-schemas.js'

const INSERT_EVENT = 'insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)'
const codeParams = z.object({ code: z.string().min(1).max(20) })
// The note goes into the vendor's email; the reason stays in the history.
const note = text('Note to the vendor', { max: LIMITS.note }).optional()
// A part may have several purchase orders with one vendor (partial ordering): `poNumber` names the one meant.
const poNumber = z.string().min(1).max(60).optional()
const previewPayload = z.object({ kind: z.enum(CANCEL_KINDS), vendorCode: z.string().min(1).max(60), poNumber, partIds: z.array(z.string().min(1).max(120)).min(1).max(500), note }).strict()
const cancelPayload = z.object({
  kind: z.enum(CANCEL_KINDS), vendorCode: z.string().min(1).max(60), poNumber,
  lines: z.array(z.object({ partId: z.string().min(1).max(120), revision: z.number().int().nonnegative() }).strict()).min(1).max(500),
  // The Director may leave the internal reason out; one given is still checked.
  reason: optionalReason().optional(), note,
}).strict()
/** A body checked against `schema`; field messages name their field. */
function bodyOf<T>(schema: z.ZodType<T, unknown>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new DomainError('invalid', issuesText(parsed.error))
  return parsed.data
}
const linesPayload = z.array(z.object({ partId: z.string().min(1).max(120), revision: z.number().int().nonnegative() }).strict()).min(1).max(500)
const requestPayload = z.object({ machineCode: z.string().min(1).max(20), kind: z.enum(CANCEL_KINDS), vendorCode: z.string().min(1).max(60), poNumber, lines: linesPayload, reason: z.string().max(2000) }).strict()
const declinePayload = z.object({ kind: z.enum(CANCEL_KINDS), vendorCode: z.string().min(1).max(60), poNumber, partIds: z.array(z.string().min(1).max(120)).min(1).max(500) }).strict()
const WHAT: Record<CancelKind, string> = { PO: 'Order cancelled', Winner: 'Selection cancelled', RFQ: 'RFQ withdrawn' }

/**
 * The Director's Vendor orders on an order page: what each vendor holds, cancelling it (with the vendor's email),
 * declining PPC's cancellation requests, and retrying or reviewing a cancellation email that did not go out.
 */
export const cancellationRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps }> = async (app, { pool, deps }) => {
  const view = async (code: string) => vendorOrdersView((await readState(pool)).state, code)

  // The PO and RFQ registers: every purchase order and RFQ of the published batches, for PPC and the Director.
  app.get('/vendor-register', { preHandler: requireAny('parts:read', 'orders:cancel') }, async () => vendorRegister((await readState(pool)).state))

  // PPC asks the Director to cancel a purchase order or chosen vendor, or to withdraw an RFQ, for the parts it picked.
  app.post('/cancel-requests', { preHandler: requirePermission('parts.planning:write') }, async (request) => {
    const body = bodyOf(requestPayload, request.body)
    await requestCancellations(pool, requireAuth(request), body)
    return vendorRegister((await readState(pool)).state)
  })

  app.get('/projects/:code/vendor-orders', { preHandler: requirePermission('orders:cancel') }, async (request) => view(parsePayload(codeParams, request.params).code))

  // The exact email the vendor would get, so the Director reads it before confirming.
  app.post('/projects/:code/vendor-orders/preview', { preHandler: requirePermission('orders:cancel') }, async (request) => {
    const { code } = parsePayload(codeParams, request.params)
    const body = bodyOf(previewPayload, request.body)
    const { state } = await readState(pool)
    const { content } = prepareNotice(state, code, body, requireAuth(request).displayName)
    return { subject: content.subject, html: content.html, text: content.text }
  })

  app.post('/projects/:code/vendor-orders/cancel', { preHandler: requirePermission('orders:cancel') }, async (request) => {
    const auth = requireAuth(request)
    const { code } = parsePayload(codeParams, request.params)
    const body = bodyOf(cancelPayload, request.body)
    const partIds = body.lines.map((line) => line.partId)
    if (new Set(partIds).size !== partIds.length) throw new DomainError('invalid', 'Each part may be listed once.')
    const dispatchId = await withWorkflowLock(pool, async (client) => {
      // A combined RFQ or PO whose delivery is unknown may already be with the vendor: settle it first.
      for (const partId of partIds) if (await hasUncertainDispatch(client, partId)) throw new DomainError('conflict', 'An RFQ or purchase order email for these parts may already have reached the vendor. PPC must check the sending mailbox first.')
      return withLockedState(pool, async (state, _, transaction) => {
        const order = activeOrder(state, code)
        const parts = [...state.parts]
        for (const line of body.lines) {
          const part = parts.find((item) => item.id === line.partId && item.machineCode === code)
          if (!part) throw new DomainError('not_found', 'Part not found on this order.')
          if ((part.revision ?? 0) !== line.revision) throw new DomainError('conflict', `${part.partNo} changed after you opened it. Reload the vendor orders.`)
        }
        const notice = noticeKindOf(body.kind) ? prepareNotice(state, code, { kind: body.kind, vendorCode: body.vendorCode, poNumber: body.poNumber, partIds, note: body.note }, auth.displayName) : undefined
        const cancellationId = randomUUID()
        const dispatchId = notice ? randomUUID() : undefined
        const at = new Date().toISOString()
        const today = istDay(new Date(at))
        const vendorName = String(state.vendors.find((vendor) => vendor.code === body.vendorCode)?.name ?? body.vendorCode)
        const events: Record<string, unknown>[] = []
        let poNumber: string | undefined
        for (const line of body.lines) {
          const index = parts.findIndex((item) => item.id === line.partId)
          const before = parts[index]
          const flow = cancellableFlow(before, body.kind, body.vendorCode, body.poNumber)
          const { part, archived } = applyCancellation(before, { kind: body.kind, vendorCode: body.vendorCode, poRef: body.poNumber, reason: body.reason, note: body.note, id: cancellationId, dispatchId }, { id: auth.userId, name: auth.displayName }, at)
          parts[index] = part
          poNumber ??= body.kind === 'PO' ? flow.poNumber : undefined
          const changes: ChangeRow[] = [
            ...(body.kind === 'PO' ? [{ field: 'Purchase order', before: `${flow.poNumber ?? 'Order'} · ${deliveryStage(flow, today)}`, after: 'Cancelled' }] : []),
            { field: 'Vendor', before: vendorName, after: WHAT[body.kind] },
            { field: 'Cancelled parts', before: '', after: `${before.partNo} · ${before.partName} · ${body.kind === 'PO' ? pendingPieces(before, flow) : archived.flow.orderQty ?? part.quantity * (part.units ?? 1)} pcs` },
            { field: 'Email', before: '', after: notice ? `${body.kind === 'PO' ? 'Cancellation' : 'Withdrawal'} email to ${vendorName}` : 'None: the order had not gone out' },
          ]
          const event = { id: randomUUID(), batchId: cancellationId, partId: before.id, machineCode: code, actor: auth.displayName, actorId: auth.userId, role: 'Director', at, reason: body.reason ?? '', changes, cancellation: { id: cancellationId, kind: body.kind } }
          events.push(event)
          await transaction.query(INSERT_EVENT, [event.id, before.id, auth.userId, auth.displayName, 'Director', body.reason ?? '', JSON.stringify(changes), at])
        }
        // PPC's request on these parts is answered; one that also named other parts stays open for them.
        await syncRequestNotices(transaction, state, { ...state, parts })
        // A number held for an unsent single order is released; a later order takes a new one.
        const poReservations = { ...state.poReservations }
        for (const partId of partIds) delete poReservations[partId]
        // Unsent combined emails with these parts are obsolete; their other parts need a fresh send (and PO number).
        await supersedeUnsent(transaction, code, partIds)
        if (notice && dispatchId) await insertNotice(transaction, dispatchId, code, notice, cancellationId, auth, at)
        await notify(transaction, handoffs.orderCancelled(order, { kind: body.kind, vendorName, poNumber, partNos: body.lines.map((line) => parts.find((item) => item.id === line.partId)!.partNo), reason: body.reason ?? '', actor: auth.displayName }))
        return { state: { ...state, parts, ...(state.poReservations ? { poReservations } : {}), audit: [...events, ...state.audit] }, result: dispatchId }
      }, client)
    })
    // The cancellation stands even if the email fails; the failure is reported and retried.
    const email = dispatchId ? await sendNoticeDispatch(pool, deps, dispatchId) : undefined
    return { ...await view(code), ...(email ? { email } : {}) }
  })

  /** The Director keeps the vendor work PPC asked to cancel, for these parts; PPC hears it stays. */
  const decline = async (auth: ReturnType<typeof requireAuth>, code: string, input: { kind: CancelKind; vendorCode: string; poNumber?: string; partIds: string[] }) => {
    await withLockedState(pool, async (state, _, client) => {
      const order = state.machines.find((item) => item.code === code)
      if (!order) throw new DomainError('not_found', 'Project not found.')
      const { state: next, declined } = declineRequests(state, code, input)
      const at = new Date().toISOString()
      const events: Record<string, unknown>[] = []
      for (const { part, request } of declined) {
        const changes = [{ field: input.kind === 'RFQ' ? 'RFQ withdrawal request' : 'Cancellation request', before: request.reason, after: 'Declined' }]
        const event = { id: randomUUID(), partId: part.id, machineCode: code, actor: auth.displayName, actorId: auth.userId, role: 'Director', at, reason: 'Cancellation request declined', changes }
        events.push(event)
        await client.query(INSERT_EVENT, [event.id, part.id, auth.userId, auth.displayName, 'Director', event.reason, JSON.stringify(changes), at])
      }
      await syncRequestNotices(client, state, next)
      await notify(client, handoffs.cancelRequestDeclined(order, declined.map(({ part }) => part.partNo), auth.displayName, input.kind))
      return { state: { ...next, audit: [...events, ...state.audit] }, result: undefined }
    })
  }

  app.post('/projects/:code/vendor-orders/requests/dismiss', { preHandler: requirePermission('orders:cancel') }, async (request) => {
    const { code } = parsePayload(codeParams, request.params)
    await decline(requireAuth(request), code, bodyOf(declinePayload, request.body))
    return view(code)
  })

  // One part's request for its purchase order or chosen vendor (older clients).
  app.post('/projects/:code/vendor-orders/requests/:partId/dismiss', { preHandler: requirePermission('orders:cancel') }, async (request) => {
    const { code, partId } = parsePayload(codeParams.extend({ partId: z.string().min(1).max(120) }), request.params)
    // `poNumber` names the purchase order when the part has several (partial ordering).
    const body = parsePayload(z.object({ poNumber }).strict(), request.body ?? {})
    const { state } = await readState(pool)
    const part = state.parts.find((item) => item.id === partId && item.machineCode === code)
    if (!part) throw new DomainError('not_found', 'Part not found on this order.')
    const open = openOrderRequestOf(part, body.poNumber)
    if (!open) throw new DomainError('conflict', 'There is no open cancellation request on this part.')
    await decline(requireAuth(request), code, { kind: open.kind, vendorCode: open.vendorCode, ...(open.kind === 'PO' && open.flow.poNumber ? { poNumber: open.flow.poNumber } : {}), partIds: [partId] })
    return view(code)
  })

  // PPC retries from Receiving's Cancelled tab, the Director from Vendor orders.
  app.post('/cancellations/dispatches/:id/retry', { preHandler: requireAny('orders:cancel', 'orders:send') }, async (request) => {
    const { id } = parsePayload(z.object({ id: z.uuid() }), request.params)
    return sendNoticeDispatch(pool, deps, id)
  })
  app.post('/cancellations/dispatches/:id/reconcile', { preHandler: requirePermission('orders:cancel') }, async (request) => {
    const { id } = parsePayload(z.object({ id: z.uuid() }), request.params)
    const body = parsePayload(z.object({ outcome: z.enum(['sent', 'not-sent']), messageId: z.string().trim().min(1).max(255).optional() }).strict(), request.body)
    return reconcileNoticeDispatch(pool, id, body.outcome, requireAuth(request), body.messageId)
  })
}
