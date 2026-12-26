import { createHash, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { stdPoQty, withPlacedLines } from '../application/std-split.js'
import { LIMITS, moneyIssue, reasonIssue } from '../../../shared/domain/input-rules.js'
import { text } from '../../../shared/domain/input-schemas.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { canPurchaseStdLine } from '../application/std-access.js'
import { requireAny, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { vendorNoticeEmail, type PoTextTerms, type RfqTextTerms } from '../../procurement/domain/email-templates.js'
import type { DocVendor } from '../../procurement/domain/vendor-mail/frame.js'
import { stdPoEmail, stdRfqEmail, type StdLine } from '../../procurement/domain/vendor-mail/std.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { knownRejection, vendorBlock } from '../application/batch-mail.js'
import { logMailFailure, type PurchaseMailDeps } from '../../procurement/application/send-mail.js'
import { assertOrderActive, nextPoNumber, nextRfqNumber, readState, withLockedState, type StdCatalogPart, type StdDispatch, type StdOrderLine, type WorkflowState } from '../application/state.js'
import { dispatchHasLine, dispatchLineIds } from '../application/std-dispatch.js'
import { applyStdCancel, cancellableStdLines, remainingOnPo, stdRegister } from '../application/std-cancel.js'
import { poDates, quoteHasLead } from '../application/std-lead.js'
import { istDay } from '../../notifications/domain/time.js'

const poTerm = z.string().trim().refine((value) => !value || value.split(/\s+/u).length <= 50, 'Use 50 words or fewer.').optional()
const poTermsSchema = z.object({ paymentTerms: poTerm, freight: poTerm, delivery: poTerm, warranty: poTerm, packingAndForwarding: poTerm }).strict()
const cleanPoTerms = (terms?: PoTextTerms): PoTextTerms => Object.fromEntries(Object.entries(terms ?? {}).filter(([, value]) => !!value?.trim()))
// Remarks are what an RFQ asks now; the other keys are accepted so older requests still parse.
const rfqTermsSchema = z.object({ remarks: z.string().trim().max(500, 'Keep the remarks to 500 characters.').optional(), price: poTerm, freight: poTerm, packingAndForwarding: poTerm, delivery: poTerm, payment: poTerm, validity: poTerm, insurance: poTerm }).strict()
const cleanRfqTerms = (terms?: RfqTextTerms): RfqTextTerms => Object.fromEntries(Object.entries(terms ?? {}).filter(([, value]) => !!value?.trim()))
const requestSchema = z.object({ requestId: z.uuid().optional(), revision: z.number().int().nonnegative(), reason: z.string().trim().max(1000).optional(), poTerms: poTermsSchema.optional(), rfqTerms: rfqTermsSchema.optional() }).strict()
const reconcileSchema = z.object({ mailboxChecked: z.literal(true), delivery: z.enum(['sent', 'not-sent']), messageId: z.string().max(250).optional() }).strict()
const cancelLines = z.array(z.object({ id: z.string().min(1).max(120), revision: z.number().int().nonnegative() }).strict()).min(1).max(500)
// The reason stays in the history; the note goes into the vendor's email.
const cancelSchema = z.object({ kind: z.enum(['PO', 'RFQ']), vendorCode: z.string().min(1).max(60), offSystem: z.boolean().optional(), lines: cancelLines, reason: z.string().max(2000), note: text('Note to the vendor', { max: LIMITS.note }).optional(), requestId: z.uuid() }).strict()
const cancelPreviewSchema = z.object({ kind: z.enum(['PO', 'RFQ']), vendorCode: z.string().min(1).max(60), lines: cancelLines, note: text('Note to the vendor', { max: LIMITS.note }).optional() }).strict()
const batchSchema = z.object({ kind: z.enum(['RFQ', 'ORDER']), rows: z.array(z.object({ id: z.string().min(1), revision: z.number().int().nonnegative() }).strict()).min(1).max(500), requestId: z.uuid(), poTermsByVendor: z.record(z.string(), poTermsSchema).optional(), rfqTermsByVendor: z.record(z.string(), rfqTermsSchema).optional() }).strict()
/** Every STD purchase order carries a unit price for each part. */
const assertPriced = (price?: string) => {
  if (!price?.trim() || moneyIssue(price.trim(), { label: 'Unit price' })) throw new DomainError('invalid', 'Every part on a PO needs a unit price.')
}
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
  const vendor = state.vendors.find((item) => item.code === code) ?? state.stdExternalVendors?.find((item) => item.code === code)
  if (!vendor || 'deletedAt' in vendor && vendor.deletedAt || typeof vendor.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.email)) throw new DomainError('invalid', 'The selected vendor needs an active account and valid email.')
  // The email's Vendor box: the vendor record's address, GSTIN and phone; a vendor added for one order has a phone only.
  const block: DocVendor = 'gstNumber' in vendor ? vendorBlock(vendor as unknown as Record<string, unknown>) : { name: String(vendor.name), addressLines: [], ...(String(vendor.phone ?? '').trim() ? { phone: String(vendor.phone).trim() } : {}) }
  return { code, name: String(vendor.name), email: vendor.email, block }
}
const displayAt = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso))
const record = async (client: pg.PoolClient, state: WorkflowState, actor: AuthContext, line: StdOrderLine, field: string, after: string) => {
  const at = new Date().toISOString(), role = 'Purchase'
  const changes = [{ field, before: null, after }]
  const event = { id: randomUUID(), partId: line.id, actor: actor.displayName, actorId: actor.userId, role, at, reason: field, changes, std: true }
  await client.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, line.id, actor.userId, actor.displayName, role, field, JSON.stringify(changes), at])
  return { ...state, audit: [event, ...state.audit] }
}
/** Purchase's notice to a vendor: these lines cancelled from the PO, or the RFQ for them withdrawn. Never the internal reason. */
const noticeFor = (state: WorkflowState, kind: 'PO' | 'RFQ', lines: StdOrderLine[], vendorName: string, sender: string, note?: string, remaining = 0) => vendorNoticeEmail({
  kind: kind === 'PO' ? 'CANCEL' : 'WITHDRAW', machineCode: lines[0].orderCode, vendorName, sender: { name: sender, role: 'Purchase' }, poNumber: kind === 'PO' ? lines[0].poNumber : undefined, note: note?.trim() || undefined, remaining, std: true,
  lines: lines.map((line) => { const part = catalogOf(state, line); return { partNo: part.partNo, partName: part.description || part.modelNo || part.partNo, modelNo: part.modelNo, description: part.description, quantity: line.orderQty } }),
})
/** The line once its CANCEL or WITHDRAW email went out: the cancellation it carries is applied and recorded. */
const applyNotice = (line: StdOrderLine, dispatch: StdDispatch, at: string, auth: AuthContext) => applyStdCancel(line, {
  id: dispatch.cancellationId ?? dispatch.id, kind: dispatch.kind === 'WITHDRAW' ? 'RFQ' : 'PO', vendorCode: dispatch.vendorCode, vendorName: dispatch.vendorName ?? dispatch.vendorCode,
  offSystem: false, at, by: auth.displayName, byId: auth.userId, reason: dispatch.reason ?? '', ...(dispatch.note ? { note: dispatch.note } : {}), dispatchId: dispatch.id,
})
/** An STD part as its vendor email shows it: by Model No., description and make; the assembly is not mentioned. */
const stdMailLine = (kind: 'RFQ' | 'ORDER', line: StdOrderLine, part: StdCatalogPart, vendorCode: string): StdLine => {
  const quote = (line.quotes ?? []).find((item) => item.vendorCode === vendorCode)
  // The PO asks the vendor for its own commitment, the dispatch day; our transit to the plant stays internal.
  const dates = kind === 'ORDER' && quote ? poDates(quote, istDay(new Date())) : undefined
  // A PO may ask for part of the line (partial ordering); an RFQ asks for all of it.
  return { partNo: part.partNo, partName: part.description || part.modelNo || part.partNo, modelNo: part.modelNo, description: part.description, make: part.make, quantity: kind === 'ORDER' ? stdPoQty(line) : line.orderQty, ...(kind === 'ORDER' ? { price: quote?.price || undefined, ...(dates?.dispatchDueAt ? { dispatchDate: dates.dispatchDueAt } : { expectedDate: dates?.expectedAt }) } : {}) }
}
/** The RFQ or purchase order for one vendor's STD parts, signed by the Purchase account that sends it. */
const contentFor = (kind: 'RFQ' | 'ORDER', entries: { line: StdOrderLine; part: StdCatalogPart }[], vendor: DocVendor, senderName: string, dispatch: StdDispatch, fromAddress?: string) => {
  const sender = { name: senderName, role: 'Purchase', ...(fromAddress ? { email: fromAddress } : {}) }
  const lines = entries.map(({ line, part }) => stdMailLine(kind, line, part, dispatch.vendorCode))
  if (kind === 'RFQ') return stdRfqEmail({ number: dispatch.rfqNumber ?? '', vendor, sender, lines, terms: dispatch.rfqTerms })
  const quotationRefs = entries.map(({ line }) => (line.quotes ?? []).find((item) => item.vendorCode === dispatch.vendorCode)?.reference ?? '')
  return stdPoEmail({ number: dispatch.poNumber ?? '', vendor, sender, lines, terms: dispatch.poTerms, quotationRefs })
}

export const stdMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: PurchaseMailDeps }> = async (app, { pool, deps }) => {
  app.get('/std/mail/status', { preHandler: requireAny('std:purchase', 'std:cancel') }, async () => ({ mode: deps.mode, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true }))
  const send = async (id: string, kind: 'RFQ' | 'ORDER', vendorCode: string | undefined, auth: AuthContext, revision: number, poTerms?: PoTextTerms, rfqTerms?: RfqTextTerms) => {
    const terms = kind === 'ORDER' ? cleanPoTerms(poTerms) : undefined
    const requestedTerms = kind === 'RFQ' ? cleanRfqTerms(rfqTerms) : undefined
    type Prepared = { kind: 'prior'; prior?: StdDispatch } | { kind: 'ready'; dispatch: StdDispatch; line: StdOrderLine; part: StdCatalogPart; vendor: { code: string; name: string; email: string; block: DocVendor }; sender: string }
    const prepared = await withLockedState<Prepared>(pool, async (state) => {
      const line = lineOf(state, id), part = catalogOf(state, line)
      if (kind === 'ORDER' && line.poSource === 'manual' || kind === 'RFQ' && vendorCode && line.rfqSource?.[vendorCode] === 'manual') throw new DomainError('conflict', 'This event was already recorded off-system. Do not send a duplicate.')
      const alreadySent = kind === 'ORDER' ? !!line.poSentAt : !!vendorCode && !!line.rfqSentTo?.[vendorCode]
      if (line.revision !== revision && !alreadySent) throw new DomainError('conflict', 'STD part changed. Refresh before sending vendor mail.')
      if (!canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute)) throw new DomainError('forbidden', 'This STD part is assigned to another Purchase account.')
      assertOrderActive(state, line.orderCode)
      if (!line.approvedAt || !line.orderQty || line.cancelledAt) throw new DomainError('conflict', 'This STD part is not ready for vendor mail.')
      const code = kind === 'RFQ' ? vendorCode : line.chosenVendorCode
      if (!code) throw new DomainError('invalid', 'Choose a vendor first.')
      if (kind === 'RFQ' && line.poSentAt && !line.rfqSentTo?.[code]) throw new DomainError('conflict', 'The purchase order is already sent.')
      if (kind === 'RFQ' && (line.sourcing !== 'RFQ' || !line.rfqVendorCodes?.includes(code))) throw new DomainError('invalid', 'Save this RFQ vendor before sending.')
      if (kind === 'ORDER') {
        const quote = (line.quotes ?? []).find((item) => item.vendorCode === code)
        if (!quote || !quoteHasLead(quote) || line.sourcing !== 'Direct' && (!quote.price || !line.rfqSentTo?.[code])) throw new DomainError('invalid', 'Choose a vendor with a quoted lead time and, for RFQ, a price.')
        if (line.poSentAt) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.status === 'sent') } }
        assertPriced(quote.price)
      }
      if (kind === 'RFQ' && line.rfqSentTo?.[code]) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status === 'sent') } }
      const vendor = supplier(state, code)
      if ((state.stdDispatches ?? []).some((item) => dispatchHasLine(item, id) && (item.status === 'sending' || item.status === 'uncertain'))) throw new DomainError('conflict', 'A vendor email is pending. Check the sending mailbox before another message.')
      const signature = hash({ kind, line: { ...line, revision: undefined }, part, vendor, poTerms: terms, rfqTerms: requestedTerms })
      const dispatches = [...state.stdDispatches ?? []]
      const prior = [...dispatches].reverse().find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status !== 'superseded' && item.status !== 'sent')
      if (prior?.status === 'sending' || prior?.status === 'uncertain') throw new DomainError('conflict', 'Email delivery may have succeeded. Check the sending mailbox before retrying.')
      let nextState = state, poNumber = prior?.signature === signature ? prior.poNumber : undefined, rfqNumber = prior?.signature === signature ? prior.rfqNumber : undefined
      if (kind === 'ORDER' && !poNumber) { const numbered = nextPoNumber(state); nextState = numbered.state; poNumber = numbered.poNumber }
      if (kind === 'RFQ' && !rfqNumber) { const numbered = nextRfqNumber(nextState); nextState = numbered.state; rfqNumber = numbered.rfqNumber }
      const retry = prior?.status === 'failed' && prior.signature === signature
      if (prior && !retry) dispatches[dispatches.indexOf(prior)] = { ...prior, status: 'superseded' }
      const dispatch: StdDispatch = { id: retry ? prior.id : randomUUID(), lineId: id, kind, vendorCode: code, vendorName: vendor.name, status: 'sending', signature, to: deps.redirectTo ?? vendor.email, senderMailbox: deps.fromAddress ?? 'purchase@preview.local', ...(poNumber ? { poNumber } : {}), ...(rfqNumber ? { rfqNumber } : {}), ...(terms ? { poTerms: terms } : {}), ...(requestedTerms ? { rfqTerms: requestedTerms } : {}) }
      if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
      return { state: { ...nextState, stdDispatches: dispatches }, result: { kind: 'ready', dispatch, line, part, vendor, sender: auth.displayName } }
    })
    if (prepared.kind === 'prior') return prepared.prior ? { status: prepared.prior.status, poNumber: prepared.prior.poNumber, mode: deps.mode } : { status: 'sent', mode: deps.mode }
    const { dispatch, line, part, vendor, sender } = prepared
    let sentAt: string, messageId: string
    try {
      const content = contentFor(kind, [{ line, part }], vendor.block, sender, dispatch, deps.fromAddress)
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
        : { ...actual, revision: actual.revision + 1, poNumber: dispatch.poNumber, poSentAt: sentAt, ...poDates((actual.quotes ?? []).find((item) => item.vendorCode === actual.chosenVendorCode)!, istDay(new Date(sentAt))), sentUnitPrice: (actual.quotes ?? []).find((item) => item.vendorCode === actual.chosenVendorCode)?.price ?? '', cancelledAt: undefined, cancelledBy: undefined }
      // A PO for part of the line leaves the rest on a new line of the part (partial ordering).
      const changed = { ...state, stdLines: withPlacedLines(state.stdLines!, new Map([[id, next]])), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
      const recorded = await record(client, changed, auth, next, kind === 'RFQ' ? 'RFQ sent' : 'ORDER sent', kind === 'ORDER' ? `${dispatch.poNumber} · ${vendor.name}` : vendor.name)
      return { state: recorded, result: { status: 'sent', poNumber: dispatch.poNumber, sentAt, messageId, mode: deps.mode, redirectedTo: deps.redirectTo ?? null } }
    })
  }
  app.post('/std/orders/:code/mail/batch', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = batchSchema.parse(request.body), orderCode = (request.params as { code: string }).code
    if (input.kind === 'RFQ' && input.poTermsByVendor) throw new DomainError('invalid', 'PO terms apply only to purchase orders.')
    if (input.kind === 'ORDER' && input.rfqTermsByVendor) throw new DomainError('invalid', 'RFQ terms apply only to quotation requests.')
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'Choose each STD part once.')
    type Entry = { line: StdOrderLine; part: StdCatalogPart }
    type Prepared = { dispatch: StdDispatch; entries: Entry[]; vendor: { code: string; name: string; email: string; block: DocVendor } }
    const prepared = await withLockedState<Prepared[]>(pool, async (state) => {
      assertOrderActive(state, orderCode)
      const catalog = new Map((state.stdCatalog ?? []).map((part) => [part.id, part]))
      const groups = new Map<string, Entry[]>()
      for (const row of input.rows) {
        const line = lineOf(state, row.id), part = catalog.get(line.catalogId)
        if (!part) throw new DomainError('conflict', 'STD catalogue item is missing.')
        if (line.orderCode !== orderCode || !canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute) || !line.approvedAt || !line.orderQty || line.cancelledAt) throw new DomainError('forbidden', 'The selected STD part is not ready for this Purchase account.')
        if (input.kind === 'ORDER' && line.poSource === 'manual') throw new DomainError('conflict', 'This PO was already recorded off-system.')
        const alreadyDone = input.kind === 'ORDER' ? !!line.poSentAt : !!line.rfqVendorCodes?.length && line.rfqVendorCodes.every((code) => !!line.rfqSentTo?.[code])
        if (line.revision !== row.revision && !alreadyDone) throw new DomainError('conflict', 'STD part changed. Refresh before sending vendor mail.')
        const codes = input.kind === 'RFQ' ? (line.rfqVendorCodes ?? []).filter((code) => !line.rfqSentTo?.[code]) : line.poSentAt ? [] : line.chosenVendorCode ? [line.chosenVendorCode] : []
        if (input.kind === 'RFQ' && (line.sourcing !== 'RFQ' || !line.rfqVendorCodes?.length)) throw new DomainError('invalid', 'Save RFQ vendors before sending.')
        if (input.kind === 'ORDER' && !line.poSentAt && !line.chosenVendorCode) throw new DomainError('invalid', 'Choose a vendor before sending a PO.')
        for (const code of codes) {
          if (input.kind === 'ORDER') {
            const quote = line.quotes?.find((item) => item.vendorCode === code)
            if (!quote || !quoteHasLead(quote) || line.sourcing !== 'Direct' && (!quote.price || !line.rfqSentTo?.[code])) throw new DomainError('invalid', 'Choose a lead time and, for RFQ, a priced winning quote before sending a PO.')
            assertPriced(quote.price)
          }
          const current = groups.get(code) ?? []
          current.push({ line, part }); groups.set(code, current)
        }
      }
      if (input.poTermsByVendor && Object.keys(input.poTermsByVendor).some((code) => !groups.has(code))) throw new DomainError('invalid', 'PO terms include a vendor without a pending order.')
      if (input.rfqTermsByVendor && Object.keys(input.rfqTermsByVendor).some((code) => !groups.has(code))) throw new DomainError('invalid', 'RFQ terms include a vendor without a pending request.')
      let working = state
      const dispatches = [...state.stdDispatches ?? []]
      const ready: Prepared[] = []
      for (const [code, entries] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
        const vendor = supplier(state, code)
        const poTerms = input.kind === 'ORDER' ? cleanPoTerms(input.poTermsByVendor?.[code]) : undefined
        const rfqTerms = input.kind === 'RFQ' ? cleanRfqTerms(input.rfqTermsByVendor?.[code]) : undefined
        const ids = entries.map(({ line }) => line.id).sort()
        if ((state.stdDispatches ?? []).some((item) => (item.status === 'sending' || item.status === 'uncertain') && ids.some((id) => dispatchHasLine(item, id)))) throw new DomainError('conflict', 'A vendor email is pending. Check the sending mailbox before another message.')
        const signature = hash({ kind: input.kind, orderCode, code, vendor, poTerms, rfqTerms, entries: entries.map(({ line, part }) => ({ line: { ...line, revision: undefined }, part })).sort((a, b) => a.part.partNo.localeCompare(b.part.partNo)) })
        const prior = [...dispatches].reverse().find((item) => item.kind === input.kind && item.vendorCode === code && item.status === 'failed' && dispatchLineIds(item).length === ids.length && ids.every((id) => dispatchHasLine(item, id)))
        const retry = prior?.signature === signature
        if (prior && !retry) dispatches[dispatches.indexOf(prior)] = { ...prior, status: 'superseded' }
        let poNumber = retry ? prior.poNumber : undefined, rfqNumber = retry ? prior.rfqNumber : undefined
        if (input.kind === 'ORDER' && !poNumber) { const numbered = nextPoNumber(working); working = numbered.state; poNumber = numbered.poNumber }
        if (input.kind === 'RFQ' && !rfqNumber) { const numbered = nextRfqNumber(working); working = numbered.state; rfqNumber = numbered.rfqNumber }
        const dispatch: StdDispatch = { id: retry ? prior.id : randomUUID(), lineId: ids[0], lineIds: ids, kind: input.kind, vendorCode: code, vendorName: vendor.name, status: 'sending', signature, to: deps.redirectTo ?? vendor.email, senderMailbox: deps.fromAddress ?? 'purchase@preview.local', requestId: input.requestId, ...(poNumber ? { poNumber } : {}), ...(rfqNumber ? { rfqNumber } : {}), ...(poTerms ? { poTerms } : {}), ...(rfqTerms ? { rfqTerms } : {}) }
        if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
        ready.push({ dispatch, entries, vendor })
      }
      return { state: { ...working, stdDispatches: dispatches }, result: ready }
    })
    const results: { vendorCode: string; lineIds: string[]; status: string; poNumber?: string; error?: string }[] = []
    for (const { dispatch, entries, vendor } of prepared) {
      let sentAt: string
      try {
        const content = contentFor(input.kind, entries, vendor.block, auth.displayName, dispatch, deps.fromAddress)
        if (deps.redirectTo) content.subject = `[TEST for ${vendor.email}] ${content.subject}`
        await deps.mailer.send({ to: dispatch.to, ...content, images: referencedImages(content.html, [logoImage()]) })
        sentAt = new Date().toISOString()
      } catch (error) {
        logMailFailure(`STD ${input.kind} ${dispatch.id}`, error)
        const status = knownRejection(error) ? 'failed' : 'uncertain'
        await withLockedState(pool, async (state, _, client) => {
          let changed: WorkflowState = { ...state, stdDispatches: (state.stdDispatches ?? []).map((item) => item.id === dispatch.id && item.status === 'sending' ? { ...item, status, error: status === 'uncertain' ? 'Check the sending mailbox before retrying.' : 'Mail service refused the message.' } : item) }
          for (const { line } of entries) changed = await record(client, changed, auth, line, `STD ${input.kind} email ${status}`, vendor.name)
          return { state: changed, result: undefined }
        })
        results.push({ vendorCode: vendor.code, lineIds: dispatchLineIds(dispatch), status, poNumber: dispatch.poNumber, error: status === 'uncertain' ? 'Check the sending mailbox before retrying.' : 'Mail service refused the message.' })
        continue
      }
      await withLockedState(pool, async (state, _, client) => {
        const saved = (state.stdDispatches ?? []).find((item) => item.id === dispatch.id)
        if (!saved || saved.status !== 'sending') throw new DomainError('conflict', 'Email was sent but its record needs mailbox review.')
        const updates = new Map(entries.map(({ line }) => {
          const actual = lineOf(state, line.id)
          const quote = actual.quotes?.find((item) => item.vendorCode === vendor.code)
          const next: StdOrderLine = input.kind === 'RFQ'
            ? { ...actual, revision: actual.revision + 1, rfqSentTo: { ...actual.rfqSentTo, [vendor.code]: sentAt } }
            : { ...actual, revision: actual.revision + 1, poNumber: dispatch.poNumber, poSentAt: sentAt, ...(quote ? poDates(quote, istDay(new Date(sentAt))) : {}), sentUnitPrice: quote?.price ?? '', cancelledAt: undefined, cancelledBy: undefined }
          return [line.id, next] as const
        }))
        let changed: WorkflowState = { ...state, stdLines: withPlacedLines(state.stdLines!, updates), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
        for (const { line } of entries) changed = await record(client, changed, auth, line, input.kind === 'RFQ' ? 'RFQ sent' : 'ORDER sent', `${dispatch.poNumber ?? ''} · ${vendor.name}`)
        return { state: changed, result: undefined }
      })
      results.push({ vendorCode: vendor.code, lineIds: dispatchLineIds(dispatch), status: 'sent', poNumber: dispatch.poNumber })
    }
    return { results, mode: deps.mode }
  })
  app.post('/std/lines/:id/rfq/:vendorCode/send', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    if (input.poTerms) throw new DomainError('invalid', 'PO terms apply only to purchase orders.')
    return send((request.params as { id: string }).id, 'RFQ', (request.params as { vendorCode: string }).vendorCode, requireAuth(request), input.revision, undefined, input.rfqTerms)
  })
  app.post('/std/lines/:id/order/send', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    if (input.rfqTerms) throw new DomainError('invalid', 'RFQ terms apply only to quotation requests.')
    return send((request.params as { id: string }).id, 'ORDER', undefined, requireAuth(request), input.revision, input.poTerms)
  })
  // The PO and RFQ registers of the STD parts this Purchase account buys.
  app.get('/std/register', { preHandler: requirePermission('std:purchase') }, async (request) => stdRegister((await readState(pool)).state, requireAuth(request)))

  // The exact email the vendor would get, so Purchase reads it before cancelling.
  app.post('/std/orders/:code/cancel-preview', { preHandler: requirePermission('std:cancel') }, async (request) => {
    const auth = requireAuth(request), input = cancelPreviewSchema.parse(request.body), orderCode = (request.params as { code: string }).code
    const { state } = await readState(pool)
    const lines = cancellableStdLines(state, auth, orderCode, { ...input, offSystem: false })
    const content = noticeFor(state, input.kind, lines, supplier(state, input.vendorCode).name, auth.displayName, input.note, input.kind === 'PO' ? remainingOnPo(state, lines) : 0)
    return { subject: content.subject, html: content.html, text: content.text }
  })

  /**
   * Purchase cancels picked lines of one PO, or withdraws one vendor's RFQ for picked lines, with no Director. Emailed
   * work gets one notice for all the lines and changes once it went out (a failed send changes nothing; an uncertain
   * one waits for the mailbox check); off-system work is recorded at once.
   */
  app.post('/std/orders/:code/cancel', { preHandler: requirePermission('std:cancel') }, async (request) => {
    const auth = requireAuth(request), input = cancelSchema.parse(request.body), orderCode = (request.params as { code: string }).code
    const problem = reasonIssue(input.reason)
    if (problem) throw new DomainError('invalid', problem)
    const reason = input.reason.trim(), note = input.note?.trim() || undefined
    const what = input.kind === 'PO' ? 'ORDER cancelled' : 'RFQ withdrawn'
    if (input.offSystem) {
      return withLockedState(pool, async (state, _, client) => {
        const lines = cancellableStdLines(state, auth, orderCode, { ...input, offSystem: true })
        const at = new Date().toISOString(), vendorName = String(state.vendors.find((item) => item.code === input.vendorCode)?.name ?? state.stdExternalVendors?.find((item) => item.code === input.vendorCode)?.name ?? input.vendorCode)
        const entry = { id: randomUUID(), kind: input.kind, vendorCode: input.vendorCode, vendorName, offSystem: true, at, by: auth.displayName, byId: auth.userId, reason }
        const updates = new Map(lines.map((line) => [line.id, applyStdCancel(line, entry)]))
        let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line) }
        for (const line of lines) changed = await record(client, changed, auth, updates.get(line.id)!, `Off-system ${what}`, `${[line.poNumber, vendorName].filter(Boolean).join(' · ')} · ${reason}`)
        return { state: changed, result: { status: 'recorded', mode: deps.mode } }
      })
    }
    type Prepared = { kind: 'prior'; status: string } | { kind: 'ready'; dispatch: StdDispatch; lines: StdOrderLine[]; vendor: { code: string; name: string; email: string; block: DocVendor }; remaining: number }
    const prepared = await withLockedState<Prepared>(pool, async (state) => {
      // The same request again (a double click, a retry after a lost answer) answers with the first one's outcome.
      const repeat = (state.stdDispatches ?? []).find((item) => item.requestId === input.requestId && (item.kind === 'CANCEL' || item.kind === 'WITHDRAW'))
      if (repeat) return { state, result: { kind: 'prior', status: repeat.status } }
      const lines = cancellableStdLines(state, auth, orderCode, { ...input, offSystem: false })
      const vendor = supplier(state, input.vendorCode)
      const kind = input.kind === 'PO' ? 'CANCEL' as const : 'WITHDRAW' as const
      const ids = lines.map((line) => line.id).sort()
      const signature = hash({ kind, orderCode, vendor, note, lines: lines.map((line) => ({ ...line, revision: undefined })) })
      const dispatches = [...state.stdDispatches ?? []]
      const prior = [...dispatches].reverse().find((item) => item.kind === kind && item.vendorCode === vendor.code && item.status === 'failed' && dispatchLineIds(item).length === ids.length && ids.every((id) => dispatchHasLine(item, id)))
      const retry = prior?.signature === signature
      if (prior && !retry) dispatches[dispatches.indexOf(prior)] = { ...prior, status: 'superseded' }
      const dispatch: StdDispatch = {
        id: retry ? prior.id : randomUUID(), lineId: ids[0], lineIds: ids, kind, vendorCode: vendor.code, vendorName: vendor.name, status: 'sending', signature,
        to: deps.redirectTo ?? vendor.email, senderMailbox: deps.fromAddress ?? 'purchase@preview.local', requestId: input.requestId,
        ...(kind === 'CANCEL' && lines[0].poNumber ? { poNumber: lines[0].poNumber } : {}), reason, ...(note ? { note } : {}), cancellationId: retry ? prior.cancellationId ?? prior.id : randomUUID(),
      }
      if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
      return { state: { ...state, stdDispatches: dispatches }, result: { kind: 'ready', dispatch, lines, vendor, remaining: input.kind === 'PO' ? remainingOnPo(state, lines) : 0 } }
    })
    if (prepared.kind === 'prior') return { status: prepared.status, mode: deps.mode }
    const { dispatch, lines, vendor, remaining } = prepared
    try {
      const { state } = await readState(pool)
      const content = noticeFor(state, input.kind, lines, vendor.name, auth.displayName, note, remaining)
      if (deps.redirectTo) content.subject = `[TEST for ${vendor.email}] ${content.subject}`
      await deps.mailer.send({ to: dispatch.to, ...content, images: referencedImages(content.html, [logoImage()]) })
    } catch (error) {
      logMailFailure(`STD ${dispatch.kind} ${dispatch.id}`, error)
      const status = knownRejection(error) ? 'failed' : 'uncertain'
      await withLockedState(pool, async (state, _, client) => {
        let changed: WorkflowState = { ...state, stdDispatches: (state.stdDispatches ?? []).map((item) => item.id === dispatch.id && item.status === 'sending' ? { ...item, status, error: status === 'uncertain' ? 'Check the sending mailbox before retrying.' : 'Mail service refused the message.' } : item) }
        for (const line of lines) changed = await record(client, changed, auth, line, `STD ${dispatch.kind} email ${status}`, vendor.name)
        return { state: changed, result: undefined }
      })
      return { status, mode: deps.mode, dispatchId: dispatch.id, error: status === 'uncertain' ? 'Delivery is uncertain. Check the sending mailbox.' : 'Mail service refused the message.' }
    }
    return withLockedState(pool, async (state, _, client) => {
      const saved = (state.stdDispatches ?? []).find((item) => item.id === dispatch.id)
      if (!saved || saved.status !== 'sending') throw new DomainError('conflict', 'Email was sent but its record needs mailbox review.')
      const sentAt = new Date().toISOString()
      const updates = new Map(lines.map((line) => [line.id, applyNotice(lineOf(state, line.id), saved, sentAt, auth)]))
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
      for (const line of lines) changed = await record(client, changed, auth, updates.get(line.id)!, what, `${[line.poNumber, vendor.name].filter(Boolean).join(' · ')} · ${reason}`)
      return { state: changed, result: { status: 'sent', mode: deps.mode, to: dispatch.to } }
    })
  })
  app.post('/std/dispatches/:id/reconcile', { preHandler: async (request) => { requireAuth(request) } }, async (request) => {
    const auth = requireAuth(request), input = reconcileSchema.parse(request.body), id = (request.params as { id: string }).id
    return withLockedState<{ status: string; messageId?: string }>(pool, async (state, _, client) => {
      const dispatch = (state.stdDispatches ?? []).find((item) => item.id === id)
      if (!dispatch || !['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'There is no uncertain STD email to reconcile.')
      const lines = dispatchLineIds(dispatch).map((lineId) => lineOf(state, lineId))
      const notice = dispatch.kind === 'CANCEL' || dispatch.kind === 'WITHDRAW'
      if ((notice && !auth.permissions.includes('std:cancel')) || lines.some((line) => !canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))) throw new DomainError('forbidden', 'This account cannot reconcile the vendor email.')
      if (input.delivery === 'not-sent') {
        const changed = { ...state, stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'failed' as const } : item) }
        let recorded: WorkflowState = changed
        for (const line of lines) recorded = await record(client, recorded, auth, line, 'Mailbox confirmed STD email not sent', dispatch.kind)
        return { state: recorded, result: { status: 'failed' } }
      }
      const at = new Date().toISOString()
      const nextLines = new Map(lines.map((line) => [line.id, dispatch.kind === 'RFQ' ? { ...line, revision: line.revision + 1, rfqSentTo: { ...line.rfqSentTo, [dispatch.vendorCode]: at } } : dispatch.kind === 'ORDER' ? { ...line, revision: line.revision + 1, poNumber: dispatch.poNumber, poSentAt: at, expectedAt: (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)?.expectedAt, sentUnitPrice: (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)?.price ?? '' } : applyNotice(line, dispatch, at, auth)] as const))
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((item) => nextLines.get(item.id) ?? item), stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'sent' as const, sentAt: at } : item) }
      for (const line of lines) changed = await record(client, changed, auth, line, 'Mailbox confirmed STD email sent', `${dispatch.kind} · ${displayAt(at)}`)
      return { state: changed, result: { status: 'sent', messageId: input.messageId } }
    })
  })
}
