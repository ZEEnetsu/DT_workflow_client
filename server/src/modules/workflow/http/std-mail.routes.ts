import { createHash, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { DomainError } from '../../../shared/domain/errors.js'
import { moneyIssue } from '../../../shared/domain/input-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { canPurchaseStdLine } from '../application/std-access.js'
import { requireAny, requireAuth, requirePermission } from '../../identity/http/auth-plugin.js'
import { combinedEmail, vendorNoticeEmail, type PoTextTerms, type RfqTextTerms } from '../../procurement/domain/email-templates.js'
import { logoImage, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { knownRejection } from '../application/batch-mail.js'
import { logMailFailure, type PurchaseMailDeps } from '../../procurement/application/send-mail.js'
import { assertOrderActive, nextPoNumber, withLockedState, type StdCatalogPart, type StdDispatch, type StdOrderLine, type WorkflowState } from '../application/state.js'
import { dispatchHasLine, dispatchLineIds } from '../application/std-dispatch.js'

const poTerm = z.string().trim().refine((value) => !value || value.split(/\s+/u).length <= 50, 'Use 50 words or fewer.').optional()
const poTermsSchema = z.object({ paymentTerms: poTerm, freight: poTerm, delivery: poTerm, warranty: poTerm, packingAndForwarding: poTerm }).strict()
const cleanPoTerms = (terms?: PoTextTerms): PoTextTerms => Object.fromEntries(Object.entries(terms ?? {}).filter(([, value]) => !!value?.trim()))
// Remarks are what an RFQ asks now; the other keys are accepted so older requests still parse.
const rfqTermsSchema = z.object({ remarks: z.string().trim().max(500, 'Keep the remarks to 500 characters.').optional(), price: poTerm, freight: poTerm, packingAndForwarding: poTerm, delivery: poTerm, payment: poTerm, validity: poTerm, insurance: poTerm }).strict()
const cleanRfqTerms = (terms?: RfqTextTerms): RfqTextTerms => Object.fromEntries(Object.entries(terms ?? {}).filter(([, value]) => !!value?.trim()))
const requestSchema = z.object({ requestId: z.uuid().optional(), revision: z.number().int().nonnegative(), reason: z.string().trim().max(1000).optional(), poTerms: poTermsSchema.optional(), rfqTerms: rfqTermsSchema.optional() }).strict()
const reconcileSchema = z.object({ mailboxChecked: z.literal(true), delivery: z.enum(['sent', 'not-sent']), messageId: z.string().max(250).optional() }).strict()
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
/** An STD part as its vendor email shows it: by Model No., description and make; the assembly is not mentioned. */
const stdMailPart = (line: StdOrderLine, part: StdCatalogPart) => ({ machineCode: line.orderCode, partNo: part.partNo, partName: part.description || part.modelNo || part.partNo, assemblyName: part.assemblyName, quantity: line.orderQty, material: '', modelNo: part.modelNo, make: part.make, description: part.description })
const contentFor = (kind: StdDispatch['kind'], part: StdCatalogPart, line: StdOrderLine, vendorName: string, sender: string, poNumber?: string, reason?: string, remaining = 0, poTerms?: PoTextTerms, rfqTerms?: RfqTextTerms) => {
  if (kind === 'CANCEL') return vendorNoticeEmail({ kind: 'CANCEL', machineCode: line.orderCode, vendorName, lines: [{ partNo: part.partNo, partName: part.description || part.modelNo || part.partNo, modelNo: part.modelNo, description: part.description, quantity: line.orderQty }], sender: { name: sender, role: 'Director' }, poNumber, note: reason, remaining, std: true })
  const quote = (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)
  return combinedEmail(kind, line.orderCode, vendorName, [{ part: stdMailPart(line, part), links: [], ...(kind === 'ORDER' ? { price: quote?.price || undefined, expectedDate: quote?.expectedAt } : {}) }], { name: sender, role: 'Purchase' }, poNumber, undefined, undefined, kind === 'ORDER' ? poTerms ?? {} : undefined, kind === 'RFQ' ? rfqTerms ?? {} : undefined, { std: true })
}

export const stdMailRoutes: FastifyPluginAsync<{ pool: pg.Pool; deps: PurchaseMailDeps }> = async (app, { pool, deps }) => {
  app.get('/std/mail/status', { preHandler: requireAny('std:purchase', 'std:cancel') }, async () => ({ mode: deps.mode, redirectTo: deps.redirectTo ?? null, fromAddress: deps.fromAddress ?? null, account: await deps.sender?.() ?? null, ready: true }))
  const send = async (id: string, kind: StdDispatch['kind'], vendorCode: string | undefined, auth: AuthContext, revision: number, reason?: string, poTerms?: PoTextTerms, rfqTerms?: RfqTextTerms) => {
    const terms = kind === 'ORDER' ? cleanPoTerms(poTerms) : undefined
    const requestedTerms = kind === 'RFQ' ? cleanRfqTerms(rfqTerms) : undefined
    type Prepared = { kind: 'prior'; prior?: StdDispatch } | { kind: 'ready'; dispatch: StdDispatch; line: StdOrderLine; part: StdCatalogPart; vendor: { code: string; name: string; email: string }; sender: string; remaining: number }
    const prepared = await withLockedState<Prepared>(pool, async (state) => {
      const line = lineOf(state, id), part = catalogOf(state, line)
      if (kind === 'ORDER' && line.poSource === 'manual' || kind === 'RFQ' && vendorCode && line.rfqSource?.[vendorCode] === 'manual') throw new DomainError('conflict', 'This event was already recorded off-system. Do not send a duplicate.')
      const alreadySent = kind === 'ORDER' ? !!line.poSentAt : kind === 'CANCEL' ? !!line.cancelledAt && !line.poSentAt : !!vendorCode && !!line.rfqSentTo?.[vendorCode]
      if (line.revision !== revision && !alreadySent) throw new DomainError('conflict', 'STD part changed. Refresh before sending vendor mail.')
      if (kind === 'CANCEL') {
        if (!auth.permissions.includes('std:cancel')) throw new DomainError('forbidden', 'Only Director may cancel a STD PO.')
        if (line.cancelledAt && !line.poSentAt) return { state, result: { kind: 'prior', prior: [...state.stdDispatches ?? []].reverse().find((item) => item.lineId === id && item.kind === 'CANCEL' && item.status === 'sent') } }
        if (!line.poSentAt || !line.poNumber || (line.receipts ?? []).length) throw new DomainError('conflict', 'Only an unreceived sent PO can be cancelled.')
      } else {
        if (!canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute)) throw new DomainError('forbidden', 'This STD part is assigned to another Purchase account.')
        assertOrderActive(state, line.orderCode)
        if (!line.approvedAt || !line.orderQty || line.cancelledAt) throw new DomainError('conflict', 'This STD part is not ready for vendor mail.')
      }
      const code = kind === 'RFQ' ? vendorCode : kind === 'CANCEL' ? line.chosenVendorCode : line.chosenVendorCode
      if (!code) throw new DomainError('invalid', 'Choose a vendor first.')
      if (kind === 'RFQ' && line.poSentAt && !line.rfqSentTo?.[code]) throw new DomainError('conflict', 'The purchase order is already sent.')
      if (kind === 'RFQ' && (line.sourcing !== 'RFQ' || !line.rfqVendorCodes?.includes(code))) throw new DomainError('invalid', 'Save this RFQ vendor before sending.')
      if (kind === 'ORDER') {
        const quote = (line.quotes ?? []).find((item) => item.vendorCode === code)
        if (!quote?.expectedAt || line.sourcing !== 'Direct' && (!quote.price || !line.rfqSentTo?.[code])) throw new DomainError('invalid', 'Choose a vendor with an agreed delivery date and, for RFQ, a price.')
        if (line.poSentAt) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.status === 'sent') } }
        assertPriced(quote.price)
      }
      if (kind === 'RFQ' && line.rfqSentTo?.[code]) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status === 'sent') } }
      if (kind === 'CANCEL' && line.cancelledAt) return { state, result: { kind: 'prior', prior: (state.stdDispatches ?? []).find((item) => item.lineId === id && item.kind === kind && item.status === 'sent') } }
      const vendor = supplier(state, code)
      if ((state.stdDispatches ?? []).some((item) => dispatchHasLine(item, id) && (item.status === 'sending' || item.status === 'uncertain'))) throw new DomainError('conflict', 'A vendor email is pending. Check the sending mailbox before another message.')
      const signature = hash({ kind, line: { ...line, revision: undefined }, part, vendor, reason: kind === 'CANCEL' ? reason : undefined, poTerms: terms, rfqTerms: requestedTerms })
      const dispatches = [...state.stdDispatches ?? []]
      const prior = [...dispatches].reverse().find((item) => item.lineId === id && item.kind === kind && item.vendorCode === code && item.status !== 'superseded' && item.status !== 'sent')
      if (prior?.status === 'sending' || prior?.status === 'uncertain') throw new DomainError('conflict', 'Email delivery may have succeeded. Check the sending mailbox before retrying.')
      let nextState = state, poNumber = kind === 'CANCEL' ? line.poNumber : prior?.signature === signature ? prior.poNumber : undefined
      if (kind === 'ORDER' && !poNumber) { const numbered = nextPoNumber(state); nextState = numbered.state; poNumber = numbered.poNumber }
      const retry = prior?.status === 'failed' && prior.signature === signature
      if (prior && !retry) dispatches[dispatches.indexOf(prior)] = { ...prior, status: 'superseded' }
      const dispatch: StdDispatch = { id: retry ? prior.id : randomUUID(), lineId: id, kind, vendorCode: code, vendorName: vendor.name, status: 'sending', signature, to: deps.redirectTo ?? vendor.email, senderMailbox: deps.fromAddress ?? 'purchase@preview.local', ...(poNumber ? { poNumber } : {}), ...(terms ? { poTerms: terms } : {}), ...(requestedTerms ? { rfqTerms: requestedTerms } : {}) }
      if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
      const remaining = kind === 'CANCEL' ? (state.stdLines ?? []).filter((item) => item.id !== line.id && !item.archivedAt && item.poNumber === line.poNumber && !!item.poSentAt).length : 0
      return { state: { ...nextState, stdDispatches: dispatches }, result: { kind: 'ready', dispatch, line, part, vendor, sender: auth.displayName, remaining } }
    })
    if (prepared.kind === 'prior') return prepared.prior ? { status: prepared.prior.status, poNumber: prepared.prior.poNumber, mode: deps.mode } : { status: 'sent', mode: deps.mode }
    const { dispatch, line, part, vendor, sender, remaining } = prepared
    let sentAt: string, messageId: string
    try {
      const content = contentFor(kind, part, line, vendor.name, sender, dispatch.poNumber, reason, remaining, dispatch.poTerms, dispatch.rfqTerms)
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
          ? { ...actual, revision: actual.revision + 1, poNumber: dispatch.poNumber, poSentAt: sentAt, expectedAt: (actual.quotes ?? []).find((item) => item.vendorCode === actual.chosenVendorCode)!.expectedAt, sentUnitPrice: (actual.quotes ?? []).find((item) => item.vendorCode === actual.chosenVendorCode)?.price ?? '', cancelledAt: undefined, cancelledBy: undefined }
          : { ...actual, revision: actual.revision + 1, poNumber: undefined, poSentAt: undefined, expectedAt: undefined, revisedExpectedAt: undefined, approvedAt: undefined, approvedBy: undefined, approvedById: undefined, approvalSource: undefined, cancelledAt: sentAt, cancelledBy: auth.displayName }
      const changed = { ...state, stdLines: state.stdLines!.map((item) => item.id === id ? next : item), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
      const recorded = await record(client, changed, auth, next, kind === 'RFQ' ? 'RFQ sent' : kind === 'ORDER' ? 'ORDER sent' : 'ORDER cancelled', kind === 'ORDER' || kind === 'CANCEL' ? `${dispatch.poNumber} · ${vendor.name}` : vendor.name)
      return { state: recorded, result: { status: 'sent', poNumber: dispatch.poNumber, sentAt, messageId, mode: deps.mode, redirectedTo: deps.redirectTo ?? null } }
    })
  }
  app.post('/std/orders/:code/mail/batch', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const auth = requireAuth(request), input = batchSchema.parse(request.body), orderCode = (request.params as { code: string }).code
    if (input.kind === 'RFQ' && input.poTermsByVendor) throw new DomainError('invalid', 'PO terms apply only to purchase orders.')
    if (input.kind === 'ORDER' && input.rfqTermsByVendor) throw new DomainError('invalid', 'RFQ terms apply only to quotation requests.')
    if (new Set(input.rows.map((row) => row.id)).size !== input.rows.length) throw new DomainError('invalid', 'Choose each STD part once.')
    type Entry = { line: StdOrderLine; part: StdCatalogPart }
    type Prepared = { dispatch: StdDispatch; entries: Entry[]; vendor: { code: string; name: string; email: string } }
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
            if (!quote?.expectedAt || line.sourcing !== 'Direct' && (!quote.price || !line.rfqSentTo?.[code])) throw new DomainError('invalid', 'Choose a delivery date and, for RFQ, a priced winning quote before sending a PO.')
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
        let poNumber = retry ? prior.poNumber : undefined
        if (input.kind === 'ORDER' && !poNumber) { const numbered = nextPoNumber(working); working = numbered.state; poNumber = numbered.poNumber }
        const dispatch: StdDispatch = { id: retry ? prior.id : randomUUID(), lineId: ids[0], lineIds: ids, kind: input.kind, vendorCode: code, vendorName: vendor.name, status: 'sending', signature, to: deps.redirectTo ?? vendor.email, senderMailbox: deps.fromAddress ?? 'purchase@preview.local', requestId: input.requestId, ...(poNumber ? { poNumber } : {}), ...(poTerms ? { poTerms } : {}), ...(rfqTerms ? { rfqTerms } : {}) }
        if (retry) dispatches[dispatches.indexOf(prior)] = dispatch; else dispatches.push(dispatch)
        ready.push({ dispatch, entries, vendor })
      }
      return { state: { ...working, stdDispatches: dispatches }, result: ready }
    })
    const results: { vendorCode: string; lineIds: string[]; status: string; poNumber?: string; error?: string }[] = []
    for (const { dispatch, entries, vendor } of prepared) {
      let sentAt: string
      try {
        const lines = entries.map(({ line, part }) => ({ part: stdMailPart(line, part), links: [], ...(input.kind === 'ORDER' ? { price: line.quotes?.find((quote) => quote.vendorCode === vendor.code)?.price || undefined, expectedDate: line.quotes?.find((quote) => quote.vendorCode === vendor.code)?.expectedAt } : {}) }))
        const content = combinedEmail(input.kind, orderCode, vendor.name, lines, { name: auth.displayName, role: 'Purchase' }, dispatch.poNumber, undefined, undefined, input.kind === 'ORDER' ? dispatch.poTerms ?? {} : undefined, input.kind === 'RFQ' ? dispatch.rfqTerms ?? {} : undefined, { std: true })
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
            : { ...actual, revision: actual.revision + 1, poNumber: dispatch.poNumber, poSentAt: sentAt, expectedAt: quote?.expectedAt, sentUnitPrice: quote?.price ?? '', cancelledAt: undefined, cancelledBy: undefined }
          return [line.id, next] as const
        }))
        let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((line) => updates.get(line.id) ?? line), stdDispatches: state.stdDispatches!.map((item) => item.id === dispatch.id ? { ...item, status: 'sent' as const, sentAt } : item) }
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
    return send((request.params as { id: string }).id, 'RFQ', (request.params as { vendorCode: string }).vendorCode, requireAuth(request), input.revision, undefined, undefined, input.rfqTerms)
  })
  app.post('/std/lines/:id/order/send', { preHandler: requirePermission('std:purchase') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    if (input.rfqTerms) throw new DomainError('invalid', 'RFQ terms apply only to quotation requests.')
    return send((request.params as { id: string }).id, 'ORDER', undefined, requireAuth(request), input.revision, undefined, input.poTerms)
  })
  app.post('/std/lines/:id/cancel', { preHandler: requirePermission('std:cancel') }, async (request) => {
    const input = requestSchema.parse(request.body ?? {})
    if (input.poTerms) throw new DomainError('invalid', 'PO terms apply only to purchase orders.')
    if (input.rfqTerms) throw new DomainError('invalid', 'RFQ terms apply only to quotation requests.')
    if (!input.reason) throw new DomainError('invalid', 'Give a cancellation reason.')
    return send((request.params as { id: string }).id, 'CANCEL', undefined, requireAuth(request), input.revision, input.reason)
  })
  app.post('/std/dispatches/:id/reconcile', { preHandler: async (request) => { requireAuth(request) } }, async (request) => {
    const auth = requireAuth(request), input = reconcileSchema.parse(request.body), id = (request.params as { id: string }).id
    return withLockedState<{ status: string; messageId?: string }>(pool, async (state, _, client) => {
      const dispatch = (state.stdDispatches ?? []).find((item) => item.id === id)
      if (!dispatch || !['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'There is no uncertain STD email to reconcile.')
      const lines = dispatchLineIds(dispatch).map((lineId) => lineOf(state, lineId))
      if (dispatch.kind === 'CANCEL' ? !auth.permissions.includes('std:cancel') : lines.some((line) => !canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))) throw new DomainError('forbidden', 'This account cannot reconcile the vendor email.')
      if (input.delivery === 'not-sent') {
        const changed = { ...state, stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'failed' as const } : item) }
        let recorded: WorkflowState = changed
        for (const line of lines) recorded = await record(client, recorded, auth, line, 'Mailbox confirmed STD email not sent', dispatch.kind)
        return { state: recorded, result: { status: 'failed' } }
      }
      const at = new Date().toISOString()
      const nextLines = new Map(lines.map((line) => [line.id, dispatch.kind === 'RFQ' ? { ...line, revision: line.revision + 1, rfqSentTo: { ...line.rfqSentTo, [dispatch.vendorCode]: at } } : dispatch.kind === 'ORDER' ? { ...line, revision: line.revision + 1, poNumber: dispatch.poNumber, poSentAt: at, expectedAt: (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)?.expectedAt, sentUnitPrice: (line.quotes ?? []).find((item) => item.vendorCode === line.chosenVendorCode)?.price ?? '' } : { ...line, revision: line.revision + 1, poNumber: undefined, poSentAt: undefined, expectedAt: undefined, revisedExpectedAt: undefined, approvedAt: undefined, approvedBy: undefined, approvedById: undefined, approvalSource: undefined, cancelledAt: at, cancelledBy: auth.displayName }] as const))
      let changed: WorkflowState = { ...state, stdLines: state.stdLines!.map((item) => nextLines.get(item.id) ?? item), stdDispatches: state.stdDispatches!.map((item) => item.id === id ? { ...item, status: 'sent' as const, sentAt: at } : item) }
      for (const line of lines) changed = await record(client, changed, auth, line, 'Mailbox confirmed STD email sent', `${dispatch.kind} · ${displayAt(at)}`)
      return { state: changed, result: { status: 'sent', messageId: input.messageId } }
    })
  })
}
