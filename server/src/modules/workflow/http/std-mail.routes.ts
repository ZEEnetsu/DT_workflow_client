import { createHash, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { combinedEmail, vendorNoticeEmail } from '../../procurement/domain/email-templates.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { knownRejection } from '../application/batch-mail.js'
import { logMailFailure, type MailDeps } from '../../procurement/application/send-mail.js'
import { assertOrderActive, nextPoNumber, withLockedState, type StdCatalogPart, type StdDispatch, type StdOrderLine, type WorkflowState } from '../application/state.js'

const requestSchema = z.object({ requestId: z.uuid().optional(), revision: z.number().int().nonnegative(), reason: z.string().trim().max(1000).optional() }).strict()
const reconcileSchema = z.object({ mailboxChecked: z.literal(true), delivery: z.enum(['sent', 'not-sent']), messageId: z.string().max(250).optional() }).strict()
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const lineOf = (state: WorkflowState, id: string) => {
  const line = (state.stdLines ?? []).find((item) => item.id === id)
  if (!line || line.archivedAt) throw new DomainError('not_found', 'STD part not found.')
  return line
}
const catalogOf = (state: WorkflowState, line: StdOrderLine) => {
  const part = (state.stdCatalog ?? []).find((item) => item.id === line.catalogId)
  if (!part) throw new DomainError('conflict', 'STD catalogue item is missing.')
  return part
}
const supplier = (state: WorkflowState, code: string) => {
  const vendor = state.vendors.find((item) => item.code === code)
  if (!vendor || vendor.deletedAt || typeof vendor.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.email)) throw new DomainError('invalid', 'The selected vendor needs an active account and valid email.')
  return { code, name: String(vendor.name), email: vendor.email }
}
const displayAt = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso))
const record = async (client: pg.PoolClient, state: WorkflowState, actor: AuthContext, line: StdOrderLine, field: string, after: string) => {
  const at = new Date().toISOString(), role = actor.permissions.includes('std:cancel') ? 'Director' : 'Purchase'
  const changes = [{ field, before: null, after }]
  const event = { id: randomUUID(), partId: line.id, actor: actor.displayName, actorId: actor.userId, role, at, reason: field, changes, std: true }
  await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, line.id, actor.userId, actor.displayName, role, field, JSON.stringify(changes), at])
  return { ...state, audit: [event, ...state.audit] }
}
const contentFor = (kind: StdDispatch['kind'], part: StdCatalogPart, line: StdOrderLine, vendorName: string, sender: string, poNumber?: string, reason?: string) => {
  if (kind === 'CANCEL') return vendorNoticeEmail({ kind: 'CANCEL', machineCode: line.orderCode, vendorName, lines: [{ partNo: part.partNo, partName: part.description, assemblyName: part.assemblyName, quantity: line.orderQty }], sender: { name: sender, role: 'Director' }, poNumber, note: reason })
  const quote = (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)
  return combinedEmail(kind, line.orderCode, vendorName, [{ part: { machineCode: line.orderCode, partNo: part.partNo, partName: part.description, assemblyName: part.assemblyName, quantity: line.orderQty, material: '', modelNo: part.modelNo, make: part.make }, links: [], ...(kind === 'ORDER' ? { price: quote?.price || undefined, expectedDate: quote?.expectedAt } : {}) }], { name: sender, role: 'Purchase' }, poNumber)
}

export const stdMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps }> = async (app, { pool, deps }) => {
  app.get('/std/mail/status', { preHandler: requirePermission('std:purchase') }, async () => ({ mode: deps.mode, redirectTo: deps.redirectTo ?? null, ready: true }))
  const send = async (id: string, kind: StdDispatch['kind'], vendorCode: string | undefined, auth: AuthContext, revision: number, reason?: string) => {
    type Prepared = { kind: 'prior'; prior?: StdDispatch } | { kind: 'ready'; dispatch: StdDispatch; line: StdOrderLine; part: StdCatalogPart; vendor: { code: string; name: string; email: string }; sender: string }
    const prepared = await withLockedState<Prepared>(pool, async (state) => {
      const line = lineOf(state, id), part = catalogOf(state, line)
      const alreadySent = kind === 'ORDER' ? !!line.poSentAt : kind === 'CANCEL' ? !!line.cancelledAt && !line.poSentAt : !!vendorCode && !!line.rfqSentTo?.[vendorCode]
      if (line.revision !== revision && !alreadySent) throw new DomainError('conflict', 'STD part changed. Refresh before sending vendor mail.')
      if (kind === 'CANCEL') {
        if (!auth.permissions.includes('std:cancel')) throw new DomainError('forbidden', 'Only Director may cancel a STD PO.')
        if (line.cancelledAt && !line.poSentAt) return { state, result: { kind: 'prior', prior: [...state.stdDispatches ?? []].reverse().find((item) => item.lineId === id && item.kind === 'CANCEL' && item.status === 'sent') } }
        if (!line.poSentAt || !line.poNumber || (line.receipts ?? []).length) throw new DomainError('conflict', 'Only an unreceived sent PO can be cancelled.')
      } else {
        if (!auth.permissions.includes('std:purchase') || line.assigneeId !== auth.userId) throw new DomainError('forbidden', 'This STD part is assigned to another Purchase account.')
        assertOrderActive(state, line.orderCode)
        if (!line.approvedAt || !line.orderQty || line.cancelledAt) throw new DomainError('conflict', 'This STD part is not ready for vendor mail.')
      }
      const code = kind === 'RFQ' ? vendorCode : kind === 'CANCEL' ? line.chosenVendorCode : line.chosenVendorCode
      if (!code) throw new DomainError('invalid', 'Choose a vendor first.')
      if (kind === 'RFQ' && line.poSentAt && !line.rfqSentTo?.[code]) throw new DomainError('conflict', 'The purchase order is already sent.')
      if (kind === 'RFQ' && (line.sourcing !== 'RFQ' || !line.rfqVendorCodes?.includes(code))) throw new DomainError('invalid', 'Save this RFQ vendor before sending.')
      if (kind === 'ORDER') {
        const quote = (line.quotes ?? []).find((item) => item.vendorCode === code)
        if (!quote?.expectedAt || !quote.price || line.sourcing === 'RFQ' && !line.rfqSentTo?.[code]) throw new DomainError('invalid', 'Choose a vendor with an agreed price and expected delivery time.')
        if (line.poSentAt) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.status === 'sent') } }
      }
      if (kind === 'RFQ' && line.rfqSentTo?.[code]) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status === 'sent') } }
      if (kind === 'CANCEL' && line.cancelledAt) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.status === 'sent') } }
      const vendor = supplier(state, code)
      if ((state.stdDispatches ?? []).some((item) => item.lineId === id && (item.status === 'sending' || item.status === 'uncertain'))) throw new DomainError('conflict', 'A vendor email is pending. Check the sending mailbox before another message.')
      const signature = hash({ kind, line: { ...line, revision: undefined }, part, vendor, reason: kind === 'CANCEL' ? reason : undefined })
      const dispatches = [...state.stdDispatches ?? []]
      const prior = [...dispatches].reverse().find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status !== 'superseded' && item.status !== 'sent')
      if (prior?.status === 'sending' || prior?.status === 'uncertain') throw new DomainError('conflict', 'Email delivery may have succeeded. Check the sending mailbox before retrying.')
      let nextState = state, poNumber = kind === 'CANCEL' ? line.poNumber : prior?.signature === signature ? prior.poNumber : undefined
      if (kind === 'ORDER' && !poNumber) { const numbered = nextPoNumber(state); nextState = numbered.state; poNumber = numbered.poNumber }
      const retry = prior?.status === 'failed' && prior.signature === signature
      if (prior && !retry) dispatches[dispatches.indexOf(prior)] = { ...prior, status: 'superseded' }
      const dispatch: StdDispatch = { id: retry ? prior.id : randomUUID(), lineId: id, kind, vendorCode: code, status: 'sending', signature, to: deps.redirectTo ?? vendor.email, ...(poNumber ? { poNumber } : {}) }
      if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
      return { state: { ...nextState, stdDispatches: dispatches }, result: { kind: 'ready', dispatch, line, part, vendor, sender: auth.displayName } }
    })
    if (prepared.kind === 'prior') return prepared.prior ? { status: prepared.prior.status, poNumber: prepared.prior.poNumber, mode: deps.mode } : { status: 'sent', mode: deps.mode }
    const { dispatch, line, part, vendor, sender } = prepared
    let sentAt: string, messageId: string
    try {
      const content = contentFor(kind, part, line, vendor.name, sender, dispatch.poNumber, reason)
      if (deps.redirectTo) content.subject = `[TEST for ${vendor.email}] ${content.subject}`
      const sent = await deps.mailer.send({ to: dispatch.to, ...content, images: referencedImages(content.html, [logoImage()]) })
      sentAt = new Date().toISOString(); messageId = sent.messageId
    } catch (error) {
      logMailFailure(`STD ${kind} ${dispatch.id}`, error)
      const status: 'failed' | 'uncertain' = knownRejection(error) ? 'failed' : 'uncertain'
      await withLockedState(pool, async (state, _, client) => {
        const changed = { ...state, stdDispatches: (state.stdDispatches ?? []).map((item) => item.id === dispatch.id && item.status === 'sending' ? { ...item, status, error: status === 'uncertain' ? 'Check the sending mailbox before retrying.' : 'Mail service refused the message.' } : item) }
        return { state: await record(client, changed, auth, line, `STD ${kind} email ${status}`, vendor.name), result: undefined }
      })
      return { status, poNumber: dispatch.poNumber, mode: deps.mode, error: status === 'uncertain' ? 'Delivery is uncertain. Check the sending mailbox.' : 'Mail service refused the message.' }
    }
    return withLockedState<{ status: string; messageId?: string }>(pool, async (state, _, client) => {
      const actual = lineOf(state, id), saved = (state.stdDispatches ?? []).find((item) => item.id === dispatch.id)
      if (!saved || saved.status !== 'sending') throw new DomainError('conflict', 'Email was sent but its record needs mailbox review.')
      const next: StdOrderLine = kind === 'RFQ'
        ? { ...actual, revision: actual.revision + 1, rfqSentTo: { ...actual.rfqSentTo, [dispatch.vendorCode]: sentAt } }
        : kind === 'ORDER'
          ? { ...actual, revision: actual.revision + 1, poNumber: dispatch.poNumber, poSentAt: sentAt, expectedAt: (actual.quotes ?? []).find((item) => item.vendorCode === actual.chosenVendorCode)!.expectedAt, cancelledAt: undefined, cancelledBy: undefined }
          : { ...actual, revision: actual.revision + 1, poNumber: undefined, poSentAt: undefined, expectedAt: undefined, revisedExpectedAt: undefined, approvedAt: undefined, approvedBy: undefined, approvedById: undefined, cancelledAt: sentAt, cancelledBy: auth.displayName }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === id ? next : item), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
      const recorded = await record(client, changed, auth, next, kind === 'RFQ' ? 'RFQ sent' : kind === 'ORDER' ? 'ORDER sent' : 'ORDER cancelled', kind === 'ORDER' || kind === 'CANCEL' ? `${dispatch.poNumber} · ${vendor.name}` : vendor.name)
      return { state: recorded, result: { status: 'sent', poNumber: dispatch.poNumber, sentAt, messageId, mode: deps.mode, redirectedTo: deps.redirectTo ?? null } }
    })
  }
  app.post('/std/lines/:id/rfq/:vendorCode/send', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    return send((request.params as { id: string }).id, 'RFQ', (request.params as { vendorCode: string }).vendorCode, requireAuth(request), input.revision)
  })
  app.post('/std/lines/:id/order/send', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    return send((request.params as { id: string }).id, 'ORDER', undefined, requireAuth(request), input.revision)
  })
  app.post('/std/lines/:id/cancel', { preHandler: requirePermission('std:cancel') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    if (!input.reason) throw new DomainError('invalid', 'Give a cancellation reason.')
    return send((request.params as { id: string }).id, 'CANCEL', undefined, requireAuth(request), input.revision, input.reason)
  })
  app.post('/std/dispatches/:id/reconcile', { preHandler: async (request) => { requireAuth(request) } }, async (request) => {
    const auth = requireAuth(request), input = reconcileSchema.parse(request.body), id = (request.params as { id: string }).id
    return withLockedState<{ status: string; messageId?: string }>(pool, async (state, _, client) => {
      const dispatch = (state.stdDispatches ?? []).find((item) => item.id === id)
      if (!dispatch || !['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'There is no uncertain STD email to reconcile.')
      const line = lineOf(state, dispatch.lineId)
      if (dispatch.kind === 'CANCEL' ? !auth.permissions.includes('std:cancel') : !auth.permissions.includes('std:purchase') || line.assigneeId !== auth.userId) throw new DomainError('forbidden', 'This account cannot reconcile the vendor email.')
      if (input.delivery === 'not-sent') {
        const changed = { ...state, stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'failed' as const } : item) }
        return { state: await record(client, changed, auth, line, 'Mailbox confirmed STD email not sent', dispatch.kind), result: { status: 'failed' } }
      }
      const at = new Date().toISOString()
      const next: StdOrderLine = dispatch.kind === 'RFQ' ? { ...line, revision: line.revision + 1, rfqSentTo: { ...line.rfqSentTo, [dispatch.vendorCode]: at } } : dispatch.kind === 'ORDER' ? { ...line, revision: line.revision + 1, poNumber: dispatch.poNumber, poSentAt: at, expectedAt: (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)?.expectedAt } : { ...line, revision: line.revision + 1, poNumber: undefined, poSentAt: undefined, expectedAt: undefined, revisedExpectedAt: undefined, approvedAt: undefined, approvedBy: undefined, approvedById: undefined, cancelledAt: at, cancelledBy: auth.displayName }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === line.id ? next : item), stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'sent' as const, sentAt: at } : item) }
      return { state: await record(client, changed, auth, line, 'Mailbox confirmed STD email sent', `${dispatch.kind} · ${displayAt(at)}`), result: { status: 'sent', messageId: input.messageId } }
    })
  })
}
