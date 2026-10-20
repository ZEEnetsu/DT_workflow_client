import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { sendOrderEmail, sendRfqEmails, type MailDeps, type SendResponse } from '../../procurement/application/send-mail.js'
import { nextPoNumber, readState, withLockedState, withWorkflowLock, type PartRecord } from '../application/state.js'
import { batchMailRoutes } from './batch-mail.routes.js'
import { assertNoPendingDispatch, emailFacts } from '../application/batch-mail.js'
import { orderQuantity } from '../application/quality.js'
import { getPrivate } from '../infrastructure/private-files.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'

interface VendorFlow { sourcing?: 'RFQ' | 'Direct'; selectedVendorCodes: string[]; rfqSentAt?: string; rfqSentTo?: Record<string, string>; quotes: { vendorCode: string; price: string; expectedDate: string }[]; winningVendorCode?: string; orderSentAt?: string; orderDate: string; deliveryStatus: string }
const flowOf = (part: PartRecord): VendorFlow => {
  const flow = part.ppc.vendor as VendorFlow | undefined
  if (part.kind !== 'MFG' || part.ppc.route !== 'Vendor' || !part.drawing || !flow) throw new DomainError('invalid', 'This MFG part is not ready for vendor mail.')
  return flow
}
const vendorOf = (vendors: Record<string, unknown>[], code: string) => {
  const vendor = vendors.find((item) => item.code === code)
  if (vendor?.deletedAt) throw new DomainError('invalid', `Vendor ${String(vendor.name ?? code)} was deleted.`)
  if (!vendor || typeof vendor.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.email)) throw new DomainError('invalid', `Vendor ${code} has no valid email.`)
  return { vendorCode: code, name: String(vendor.name), email: vendor.email }
}
const senderOf = (name: string) => ({ name, role: 'PPC' })
/** A re-order asks the vendor only for the replaced pieces (orderQuantity), not the part's full quantity. */
const partOf = (part: PartRecord) => ({ machineCode: part.machineCode, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: orderQuantity(part), material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment })
const filesOf = (part: PartRecord) => ({ drawing: { name: part.drawing!.name, fileId: part.drawing!.driveFileId }, step: part.step ? { name: part.step.name, fileId: part.step.driveFileId } : undefined })
// A missing preview picture never blocks a send; the email then shows a neutral tile.
// Only a purchase order carries the STEP model.
const uploadsOf = async (part: PartRecord, kind: 'RFQ' | 'ORDER') => ({
  drawing: await getPrivate(`attachments/${part.drawing!.id}`),
  step: kind === 'ORDER' && part.step ? await getPrivate(`attachments/${part.step.id}`) : undefined,
  preview: part.preview ? await getPrivate(`attachments/${part.preview.id}`).catch(() => undefined) : undefined,
})

export const secureMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: MailDeps; fromName: string }> = async (app, { pool, deps, fromName }) => {
  await app.register(batchMailRoutes, { pool, deps })
  app.get('/status', { preHandler: requirePermission('rfq:send') }, async () => ({ mode: deps.mode, from: fromName, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true, requiresAuth: true }))

  const send = async (partId: string, kind: 'RFQ' | 'ORDER', auth: AuthContext): Promise<SendResponse> => withWorkflowLock(pool, async (connection) => {
    await assertNoPendingDispatch(connection, partId, kind)
    const { state } = await readState(connection)
    const part = state.parts.find((item) => item.id === partId)
    if (!part) throw new DomainError('not_found', 'Part not found.')
    const flow = flowOf(part)
    const uploads = await uploadsOf(part, kind)
    let response: SendResponse
    let poNumber: string | undefined
    if (kind === 'RFQ') {
      if (flow.sourcing === 'Direct') throw new DomainError('invalid', 'Direct orders do not send RFQs.')
      const codes = flow.selectedVendorCodes.filter((code) => code && !flow.rfqSentTo?.[code])
      if (!codes.length || codes.length > 5 || new Set(codes).size !== codes.length) throw new DomainError('invalid', 'Choose one to five unsent vendors.')
      response = await sendRfqEmails(deps, { part: partOf(part), files: filesOf(part), sender: senderOf(auth.displayName), recipients: codes.map((code) => vendorOf(state.vendors, code)) }, uploads)
    } else {
      if (flow.orderSentAt) throw new DomainError('conflict', 'The order was already sent.')
      const winner = flow.winningVendorCode
      const quote = flow.quotes.find((item) => item.vendorCode === winner)
      // A direct order goes to its one vendor at the agreed price; otherwise the winner must have had the RFQ.
      if (!winner || (flow.sourcing !== 'Direct' && !flow.rfqSentTo?.[winner]) || !quote?.price || !quote.expectedDate) throw new DomainError('invalid', flow.sourcing === 'Direct' ? 'Choose the vendor, unit price and delivery date first.' : 'Choose an RFQ recipient with a priced quotation and delivery date.')
      const recipient = vendorOf(state.vendors, winner)
      // The number is held for this part until the order is sent, so a failed send retries with the same number.
      poNumber = await withLockedState(pool, async (latest) => {
        const held = latest.poReservations?.[partId]
        if (held) return { state: latest, result: held }
        const issued = nextPoNumber(latest)
        return { state: { ...issued.state, poReservations: { ...latest.poReservations, [partId]: issued.poNumber } }, result: issued.poNumber }
      }, connection)
      response = await sendOrderEmail(deps, { part: partOf(part), files: filesOf(part), sender: senderOf(auth.displayName), recipient, order: { poNumber, price: quote.price, expectedDate: quote.expectedDate, quantity: orderQuantity(part) } }, uploads)
    }
    const successes = response.results.filter((result) => result.ok)
    const failures = response.results.filter((result) => !result.ok)
    if (failures.length) await notify(connection, handoffs.sendFailed(kind, part.machineCode, part.partNo, failures.map((result) => String(state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode)), failures[0].error ?? 'Delivery failed.'))
    if (!successes.length) return response
    await withLockedState(pool, async (latest, _, client) => {
      const index = latest.parts.findIndex((item) => item.id === partId)
      if (index < 0) throw new DomainError('not_found', 'Part was removed during sending.')
      const current = latest.parts[index]
      const currentFlow = flowOf(current)
      // A purchase order keeps the quantity it asked for, so a later change to the part's quantity does not rewrite the order.
      const nextFlow = kind === 'RFQ'
        ? { ...currentFlow, rfqSentAt: currentFlow.rfqSentAt ?? successes[0].sentAt, rfqSentTo: { ...currentFlow.rfqSentTo, ...Object.fromEntries(successes.map((result) => [result.vendorCode, result.sentAt])) } }
        : { ...currentFlow, poNumber, orderSentAt: successes[0].sentAt, orderDate: new Date().toISOString().slice(0, 10), deliveryStatus: 'Ordered', orderQty: orderQuantity(part) }
      const next = { ...current, drawing: current.drawing && { ...current.drawing, driveFileId: response.links.drawing.fileId }, step: current.step && response.links.step ? { ...current.step, driveFileId: response.links.step.fileId } : current.step, ppc: { ...current.ppc, vendor: nextFlow }, revision: (current.revision ?? 0) + 1 }
      const parts = [...latest.parts]; parts[index] = next
      const vendorName = (code: string) => String(latest.vendors.find((vendor) => vendor.code === code)?.name ?? code)
      const orderQuote = kind === 'ORDER' ? flow.quotes.find((item) => item.vendorCode === flow.winningVendorCode) : undefined
      const emails = successes.map((result) => ({ id: result.messageId ?? randomUUID(), partId, vendorCode: result.vendorCode,
        ...emailFacts(kind, part.machineCode, vendorName(result.vendorCode), [{ partId, part: partOf(part), price: orderQuote?.price, expectedDate: orderQuote?.expectedDate }], response.redirectedTo), kind, ...(poNumber ? { poNumber } : {}), subject: result.subject, body: result.text, attachmentNames: [part.drawing?.name, response.links.step ? part.step?.name : undefined].filter(Boolean), actor: auth.displayName, at: result.sentAt, to: result.to, messageId: result.messageId, mode: response.mode, links: [{ label: 'Drawing (PDF)', url: response.links.drawing.url }, ...(response.links.step ? [{ label: '3D model (STEP)', url: response.links.step.url }] : [])] }))
      // Readable in the sheet history: vendor names, and the PO number for orders.
      const names = successes.map((result) => vendorName(result.vendorCode)).join(', ')
      const changes = [{ field: kind === 'RFQ' ? 'RFQ sent to' : 'Order sent', before: null, after: kind === 'RFQ' ? names : `${poNumber} · ${names}` }]
      const event = { id: randomUUID(), partId, actor: auth.displayName, role: 'PPC', at: new Date().toISOString(), reason: `${kind} ${deps.mode === 'simulated' ? 'simulated sent' : 'sent'}`, changes }
      await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, partId, auth.userId, auth.displayName, event.role, event.reason, JSON.stringify(changes), event.at])
      const machine = latest.machines.find((item) => item.code === current.machineCode)
      if (kind === 'ORDER' && machine) await notify(client, handoffs.orderSent(machine, String(latest.vendors.find((vendor) => vendor.code === successes[0].vendorCode)?.name ?? successes[0].vendorCode), poNumber, 1, auth.displayName))
      const poReservations = { ...latest.poReservations }
      delete poReservations[partId]
      return { state: { ...latest, parts, poReservations, emails: [...emails, ...latest.emails], audit: [event, ...latest.audit] }, result: undefined }
    }, connection)
    return poNumber ? { ...response, poNumber } : response
  })

  app.post('/rfq', { preHandler: requirePermission('rfq:send') }, async (request) => {
    const auth = requireAuth(request)
    const partId = (request.body as { partId?: string })?.partId
    if (!partId || typeof partId !== 'string') throw new DomainError('invalid', 'Part ID is required.')
    return send(partId, 'RFQ', auth)
  })
  app.post('/order', { preHandler: requirePermission('orders:send') }, async (request) => {
    const auth = requireAuth(request)
    const partId = (request.body as { partId?: string })?.partId
    if (!partId || typeof partId !== 'string') throw new DomainError('invalid', 'Part ID is required.')
    return send(partId, 'ORDER', auth)
  })
}
