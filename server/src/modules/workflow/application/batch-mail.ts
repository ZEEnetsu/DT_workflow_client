import { createHash, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { combinedEmail, type EmailContent, type FileLink, type PartDetails } from '../../procurement/domain/email-templates.js'
import { storeDrawings, type MailDeps, type SendResult } from '../../procurement/application/send-mail.js'
import type { InlineImage, StoredFile } from '../../procurement/application/ports.js'
import { logoImage, partImage, placeholderImage, previewCid, PREVIEW_BUDGET_BYTES, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { getPrivate } from '../infrastructure/private-files.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dispatchReminder } from '../../notifications/domain/reminders.js'
import { allocatePoNumber, readState, withLockedState, withWorkflowLock, type AttachmentRecord, type PartRecord, type WorkflowState } from './state.js'
import { orderQuantity } from './quality.js'

type Kind = 'RFQ' | 'ORDER'
interface Flow {
  sourcing?: 'RFQ' | 'Direct'; selectedVendorCodes: string[]; rfqSentAt?: string; rfqSentTo?: Record<string, string>
  winningVendorCode?: string; quotes: { vendorCode: string; price: string; expectedDate: string }[]
  orderSentAt?: string; orderDate: string; deliveryStatus: string
}
interface Line {
  partId: string; part: PartDetails; drawing: AttachmentRecord; step?: AttachmentRecord; preview?: AttachmentRecord
  price?: string; expectedDate?: string; links?: FileLink[]; stored?: { drawing: StoredFile; step?: StoredFile }
}
interface Snapshot {
  actorId: string; actorName: string; mode: MailDeps['mode']; redirectTo?: string
  recipient: { vendorCode: string; name: string; email: string }; lines: Line[]
  signature: string; content?: EmailContent
}
interface Dispatch { id: string; machine_code: string; kind: Kind; vendor_code: string; status: string; po_number?: string; data: Snapshot; outcome?: BatchResult }
interface Batch { id: string; actor_id: string; machine_code: string; kind: Kind; excluded_ids: string[]; skipped_ids: string[]; dispatch_ids: string[] }
export interface BatchResult extends SendResult { dispatchId: string; partIds: string[]; poNumber?: string; status: string }
export interface BatchResponse { requestId: string; mode: MailDeps['mode']; redirectedTo?: string; results: BatchResult[]; skippedPartIds: string[]; skippedParts: { id: string; partNo: string }[] }
/** `onlyPartIds` limits a send to those parts (a direct bulk order); other parts are left out quietly. */
export interface BatchInput { machineCode: string; requestId: string; excludedPartIds: string[]; onlyPartIds?: string[] }

/** What the email said, kept as data so mail history can show it as a table rather than raw text. */
export function emailFacts(kind: Kind, machineCode: string, vendorName: string, lines: { partId: string; part: PartDetails; price?: string; expectedDate?: string }[], redirectedTo?: string) {
  const items = lines.map(({ partId, part, price, expectedDate }) => ({ partId, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: part.quantity,
    ...(kind === 'ORDER' && price ? { price } : {}), ...(kind === 'ORDER' && expectedDate ? { expectedDate } : {}) }))
  const total = kind === 'ORDER' ? items.reduce((sum, item) => sum + Number(item.price ?? 0) * item.quantity, 0) : undefined
  return { machineCode, vendorName, lines: items, ...(total ? { orderTotal: total } : {}), ...(redirectedTo ? { redirectedTo } : {}) }
}

/** A re-order asks the vendor only for the replaced pieces (orderQuantity), not the part's full quantity. */
const details = (part: PartRecord): PartDetails => ({ machineCode: part.machineCode, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: orderQuantity(part), material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment })
// JSONB changes object-key order on reads; fingerprints must be independent of that order.
// The fingerprint covers each line's part details, order quantity included, so a re-order that grows makes old snapshots stale.
const signature = (recipient: Snapshot['recipient'], lines: Line[], deps: MailDeps) => createHash('sha256').update(JSON.stringify({ recipient, mode: deps.mode, redirectTo: deps.redirectTo, lines: lines.map((line) => ({ partId: line.partId, part: line.part, drawing: { id: line.drawing.id, name: line.drawing.name }, step: line.step && { id: line.step.id, name: line.step.name }, price: line.price, expectedDate: line.expectedDate })) }, (_, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value)).digest('hex')
const resultOf = (dispatch: Dispatch): BatchResult => dispatch.outcome ?? ({ dispatchId: dispatch.id, vendorCode: dispatch.vendor_code, partIds: dispatch.data.lines.map((line) => line.partId), poNumber: dispatch.po_number, to: dispatch.data.redirectTo ?? dispatch.data.recipient.email, ok: false, status: dispatch.status, sentAt: '', subject: dispatch.data.content?.subject ?? '', text: dispatch.data.content?.text ?? '', error: 'Delivery is uncertain. Check the sending mailbox before resending.' })

/** Combined emails of one kind that include the part and are not settled yet. */
async function pendingDispatches(client: pg.PoolClient, partId: string, kind: Kind) {
  const { rows } = await client.query<Dispatch>("select * from workflow_mail_dispatches where kind=$1 and status in ('prepared','sending','uncertain','failed')", [kind])
  return rows.filter((row) => row.data.lines.some((line) => line.partId === partId))
}

/** Individual sends cannot bypass a failed PO's number or an uncertain combined delivery. */
export async function assertNoPendingDispatch(client: pg.PoolClient, partId: string, kind: Kind) {
  if ((await pendingDispatches(client, partId, kind)).length) throw new DomainError('conflict', 'This part has a pending combined email. Use Send all pending to retry; check the sending mailbox if delivery is uncertain.')
}

/** A combined RFQ or PO for the part whose provider response was lost may already be with the vendor, until a mailbox review settles it. */
export async function hasUncertainDispatch(client: pg.PoolClient, partId: string) {
  for (const kind of ['RFQ', 'ORDER'] as const) {
    if ((await pendingDispatches(client, partId, kind)).some((row) => row.status === 'sending' || row.status === 'uncertain')) return true
  }
  return false
}

function candidates(state: WorkflowState, kind: Kind, input: BatchInput) {
  const skipped = new Set<string>()
  const groups = new Map<string, Line[]>()
  const excluded = new Set(input.excludedPartIds)
  const only = input.onlyPartIds?.length ? new Set(input.onlyPartIds) : null
  for (const part of state.parts.filter((part) => part.machineCode === input.machineCode && part.kind === 'MFG' && part.ppc.route === 'Vendor' && (!only || only.has(part.id)))) {
    const flow = part.ppc.vendor as Flow | undefined
    if (!flow || flow.orderSentAt) continue
    // Direct orders never take part in RFQ batches.
    if (kind === 'RFQ' && flow.sourcing === 'Direct') continue
    const codes = kind === 'RFQ' ? (flow.selectedVendorCodes ?? []).filter((code) => !flow.rfqSentTo?.[code]) : flow.winningVendorCode ? [flow.winningVendorCode] : []
    if (kind === 'ORDER' && !codes.length) continue
    if (kind === 'RFQ' && !codes.length && flow.selectedVendorCodes?.length) continue
    if (excluded.has(part.id) || !part.drawing || !codes.length || codes.length > 5 || new Set(codes).size !== codes.length) { skipped.add(part.id); continue }
    for (const code of codes) {
      const vendor = state.vendors.find((vendor) => vendor.code === code)
      const quote = flow.quotes?.find((quote) => quote.vendorCode === code)
      if (!vendor || vendor.deletedAt || typeof vendor.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.email) || (kind === 'ORDER' && ((flow.sourcing !== 'Direct' && !flow.rfqSentTo?.[code]) || !quote?.price || !Number.isFinite(Number(quote.price)) || Number(quote.price) < 0 || !quote.expectedDate || !/^\d{4}-\d{2}-\d{2}$/.test(quote.expectedDate)))) { skipped.add(part.id); continue }
      const line: Line = { partId: part.id, part: details(part), drawing: part.drawing, step: part.step, ...(part.preview ? { preview: part.preview } : {}), ...(kind === 'ORDER' ? { price: quote!.price, expectedDate: quote!.expectedDate } : {}) }
      groups.set(code, [...groups.get(code) ?? [], line])
    }
  }
  for (const lines of groups.values()) lines.sort((a, b) => a.part.partNo.localeCompare(b.part.partNo))
  return { groups, skipped }
}

async function createBatch(client: pg.PoolClient, state: WorkflowState, deps: MailDeps, kind: Kind, input: BatchInput, auth: AuthContext): Promise<Batch> {
  if (!state.machines.some((machine) => machine.code === input.machineCode)) throw new DomainError('not_found', 'Machine not found.')
  const { groups, skipped } = candidates(state, kind, input)
  const pending = await client.query<Dispatch>("select * from workflow_mail_dispatches where machine_code=$1 and kind=$2 and status in ('prepared','failed','sending','uncertain') order by created_at", [input.machineCode, kind])
  const dispatchIds: string[] = []
  for (const [vendorCode, lines] of groups) {
    const vendor = state.vendors.find((vendor) => vendor.code === vendorCode)!
    const recipient = { vendorCode, name: String(vendor.name), email: String(vendor.email) }
    const prior = pending.rows.filter((dispatch) => dispatch.vendor_code === vendorCode && dispatch.data.lines.some((line) => lines.some((current) => current.partId === line.partId)))
    const uncertain = prior.find((dispatch) => ['sending', 'uncertain'].includes(dispatch.status))
    if (uncertain) { dispatchIds.push(uncertain.id); lines.forEach((line) => skipped.add(line.partId)); continue }
    // Reuse a failed snapshot when unchanged. Extra ready lines get a successor snapshot with the same PO.
    const retry = prior.find((dispatch) => {
      const current = lines.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId))
      return current.length === dispatch.data.lines.length && signature(recipient, current, deps) === dispatch.data.signature
    })
    if (retry && retry.data.lines.length === lines.length) {
      dispatchIds.push(retry.id)
      continue
    }
    // Changed terms represent a new order, rather than a retry of the immutable old snapshot.
    for (const old of prior) await client.query('update workflow_mail_dispatches set status=$2 where id=$1', [old.id, 'superseded'])
    const id = randomUUID()
    const poNumber = kind === 'ORDER' ? retry?.po_number ?? await allocatePoNumber(client) : undefined
    const data: Snapshot = { actorId: auth.userId, actorName: auth.displayName, recipient, lines, mode: deps.mode, redirectTo: deps.redirectTo, signature: signature(recipient, lines, deps) }
    await client.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, input.machineCode, kind, vendorCode, 'prepared', poNumber ?? null, JSON.stringify(data)])
    dispatchIds.push(id)
  }
  const batch: Batch = { id: input.requestId, actor_id: auth.userId, machine_code: input.machineCode, kind, excluded_ids: [...new Set(input.excludedPartIds)].sort(), skipped_ids: [...skipped], dispatch_ids: dispatchIds }
  await client.query('insert into workflow_mail_batches(id,actor_id,machine_code,kind,excluded_ids,skipped_ids,dispatch_ids) values($1,$2,$3,$4,$5,$6,$7)', [batch.id, auth.userId, input.machineCode, kind, JSON.stringify(batch.excluded_ids), JSON.stringify(batch.skipped_ids), JSON.stringify(batch.dispatch_ids)])
  return batch
}

async function prepare(client: pg.PoolClient, dispatch: Dispatch, deps: MailDeps, files: Map<string, Promise<{ drawing: StoredFile; step?: StoredFile }>>) {
  // An RFQ snapshot rendered while RFQs still carried STEP models is rebuilt, so that link is never resent.
  if (dispatch.kind === 'RFQ' && dispatch.data.lines.some((line) => line.stored?.step)) dispatch.data.content = undefined
  if (dispatch.data.content) return
  for (const line of dispatch.data.lines) {
    // Only a purchase order carries the STEP model; an RFQ shares the PDF drawing alone.
    const step = dispatch.kind === 'ORDER' ? line.step : undefined
    const key = `${line.drawing.id}:${step?.id ?? ''}`
    let stored = files.get(key)
    if (!stored) {
      stored = (async () => (await storeDrawings(deps, { drawing: { name: line.drawing.name, fileId: line.drawing.driveFileId }, step: step && { name: step.name, fileId: step.driveFileId } }, { drawing: await getPrivate(`attachments/${line.drawing.id}`), step: step ? await getPrivate(`attachments/${step.id}`) : undefined })).stored)()
      files.set(key, stored)
    }
    line.stored = await stored
    line.links = [{ label: 'Drawing (PDF)', name: line.drawing.name, url: line.stored.drawing.url }, ...(step && line.stored.step ? [{ label: '3D model (STEP)', name: step.name, url: line.stored.step.url }] : [])]
  }
  dispatch.data.content = combinedEmail(dispatch.kind, dispatch.machine_code, dispatch.data.recipient.name, dispatch.data.lines.map((line) => ({ part: line.part, links: line.links!, price: line.price, expectedDate: line.expectedDate, previewCid: line.preview && previewCid(line.preview.id) })), { name: dispatch.data.actorName, role: 'PPC' }, dispatch.po_number)
  if (dispatch.data.redirectTo) dispatch.data.content.subject = `[TEST for ${dispatch.data.recipient.email}] ${dispatch.data.content.subject}`
  await client.query('update workflow_mail_dispatches set data=$2 where id=$1', [dispatch.id, JSON.stringify(dispatch.data)])
}

// Part pictures are loaded at send time and never stored in the dispatch snapshot.
async function previewImages(lines: Line[]): Promise<InlineImage[]> {
  const images: InlineImage[] = []
  let budget = PREVIEW_BUDGET_BYTES
  for (const line of lines) {
    if (!line.preview) continue
    const cid = previewCid(line.preview.id)
    if (images.some((image) => image.cid === cid)) continue
    const image = budget > 0 ? partImage(line.preview.id, await getPrivate(`attachments/${line.preview.id}`).catch(() => undefined)) : undefined
    budget -= image?.content.length ?? 0
    images.push(image && budget >= 0 ? image : placeholderImage(cid))
  }
  return images
}

async function recordSuccess(pool: pg.Pool, client: pg.PoolClient, dispatch: Dispatch, outcome: BatchResult, reconciliation?: AuthContext) {
  await withLockedState(pool, async (state, _, transaction) => {
    const parts = [...state.parts]
    const events: Record<string, unknown>[] = []
    for (const line of dispatch.data.lines) {
      const index = parts.findIndex((part) => part.id === line.partId)
      if (index < 0) throw new DomainError('conflict', 'A dispatched part no longer exists.')
      const current = parts[index]
      const flow = current.ppc.vendor as Flow
      // A purchase order keeps the quantity it asked for, so a later change to the part's quantity does not rewrite the order.
      const nextFlow = dispatch.kind === 'RFQ' ? { ...flow, rfqSentAt: flow.rfqSentAt ?? outcome.sentAt, rfqSentTo: { ...flow.rfqSentTo, [dispatch.vendor_code]: outcome.sentAt } } : { ...flow, poNumber: dispatch.po_number, orderSentAt: outcome.sentAt, orderDate: outcome.sentAt.slice(0, 10), deliveryStatus: 'Ordered', orderQty: line.part.quantity }
      parts[index] = { ...current, drawing: current.drawing && { ...current.drawing, driveFileId: line.stored!.drawing.fileId }, step: current.step && line.stored?.step ? { ...current.step, driveFileId: line.stored.step.fileId } : current.step, ppc: { ...current.ppc, vendor: nextFlow }, revision: (current.revision ?? 0) + 1 }
      // Readable in the sheet history: the vendor's name, and the PO number for orders.
      const vendor = dispatch.data.recipient.name || dispatch.vendor_code
      const changes = [{ field: dispatch.kind === 'RFQ' ? 'RFQ sent to' : 'Order sent', before: null, after: dispatch.kind === 'RFQ' ? vendor : `${dispatch.po_number} · ${vendor}` }]
      // Every part of one combined email is one entry in the sheet history.
      const event = { id: randomUUID(), batchId: dispatch.id, partId: line.partId, actor: reconciliation?.displayName ?? dispatch.data.actorName, role: 'PPC', at: outcome.sentAt, reason: reconciliation ? `${dispatch.kind} confirmed sent after mailbox review` : `${dispatch.kind} ${dispatch.data.mode === 'simulated' ? 'simulated sent' : 'sent'}`, changes, emailId: dispatch.id }
      events.push(event)
      await transaction.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, line.partId, reconciliation?.userId ?? dispatch.data.actorId, event.actor, 'PPC', event.reason, JSON.stringify(changes), outcome.sentAt])
    }
    const email = { id: dispatch.id, partIds: dispatch.data.lines.map((line) => line.partId), vendorCode: dispatch.vendor_code, ...emailFacts(dispatch.kind, dispatch.machine_code, dispatch.data.recipient.name, dispatch.data.lines, dispatch.data.redirectTo), kind: dispatch.kind, poNumber: dispatch.po_number, subject: outcome.subject, body: outcome.text, html: dispatch.data.content!.html, attachmentNames: dispatch.data.lines.flatMap((line) => [line.drawing.name, ...(line.step && line.stored?.step ? [line.step.name] : [])]), actor: dispatch.data.actorName, at: outcome.sentAt, to: outcome.to, messageId: outcome.messageId, mode: dispatch.data.mode, links: dispatch.data.lines.flatMap((line) => line.links!.map((link) => ({ label: `${line.part.partNo} · ${link.label}`, url: link.url }))) }
    await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [dispatch.id, 'sent', JSON.stringify(outcome)])
    await resolveNotices(transaction, `mail:${dispatch.id}`)
    const machine = state.machines.find((item) => item.code === dispatch.machine_code)
    if (dispatch.kind === 'ORDER' && machine) await notify(transaction, handoffs.orderSent(machine, dispatch.data.recipient.name, dispatch.po_number, dispatch.data.lines.length, reconciliation?.displayName ?? dispatch.data.actorName))
    return { state: { ...state, parts, emails: [email, ...state.emails], audit: [...events, ...state.audit] }, result: undefined }
  }, client)
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const knownRejection = (error: unknown) => {
  const code = Number((error as { code?: unknown; response?: { status?: number } })?.response?.status ?? (error as { code?: unknown })?.code)
  return code >= 400 && code < 500 && code !== 408
}

export async function sendBatch(pool: pg.Pool, deps: MailDeps, kind: Kind, input: BatchInput, auth: AuthContext): Promise<BatchResponse> {
  return withWorkflowLock(pool, async (client) => {
    const saved = await client.query<Batch>('select * from workflow_mail_batches where id=$1', [input.requestId])
    let batch = saved.rows[0]
    if (batch && (batch.actor_id !== auth.userId || batch.machine_code !== input.machineCode || batch.kind !== kind || JSON.stringify(batch.excluded_ids) !== JSON.stringify([...new Set(input.excludedPartIds)].sort()))) throw new DomainError('conflict', 'This request ID belongs to another send request.')
    if (!batch) {
      const { state } = await readState(client)
      await client.query('begin')
      try { batch = await createBatch(client, state, deps, kind, input, auth); await client.query('commit') }
      catch (error) { await client.query('rollback'); throw error }
    }
    const results: BatchResult[] = []
    const files = new Map<string, Promise<{ drawing: StoredFile; step?: StoredFile }>>()
    for (const id of batch.dispatch_ids) {
      const selected = await client.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])
      const dispatch = selected.rows[0]
      if (!dispatch) throw new DomainError('conflict', 'Dispatch record missing.')
      if (dispatch.data.mode !== deps.mode || dispatch.data.redirectTo !== deps.redirectTo) throw new DomainError('conflict', 'Mail configuration changed. Start a new Send all pending request.')
      if (!['prepared', 'failed'].includes(dispatch.status)) { results.push(resultOf(dispatch)); continue }
      // An old request may not send an obsolete snapshot after a Designer/PPC edit.
      const { state } = await readState(client)
      const current = candidates(state, kind, { ...input, excludedPartIds: batch.excluded_ids }).groups.get(dispatch.vendor_code) ?? []
      const currentLines = current.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId))
      const vendor = state.vendors.find((vendor) => vendor.code === dispatch.vendor_code)
      const recipient = vendor && { vendorCode: dispatch.vendor_code, name: String(vendor.name), email: String(vendor.email) }
      if (!recipient || currentLines.length !== dispatch.data.lines.length || signature(recipient, currentLines, deps) !== dispatch.data.signature) {
        results.push({ ...resultOf(dispatch), status: 'stale', error: 'Parts changed. Start a new Send all pending request.' }); continue
      }
      let invited = false
      let attemptingDelivery = false
      let outcome: BatchResult
      try {
        await prepare(client, dispatch, deps, files)
        const to = dispatch.data.redirectTo ?? dispatch.data.recipient.email
        const ids = new Set(dispatch.data.lines.flatMap((line) => [line.stored!.drawing.fileId, ...(line.stored?.step ? [line.stored.step.fileId] : [])]))
        for (const fileId of ids) invited = (await deps.drive.shareWith(fileId, to)).invited || invited
        await client.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [id, 'sending', null])
        attemptingDelivery = true
        const images = referencedImages(dispatch.data.content!.html, [logoImage(), ...await previewImages(dispatch.data.lines)])
        const { messageId } = await deps.mailer.send({ to, ...dispatch.data.content!, images })
        outcome = { ...resultOf(dispatch), ok: true, status: 'sent', sentAt: new Date().toISOString(), subject: dispatch.data.content!.subject, text: dispatch.data.content!.text, messageId, invited, error: undefined }
      } catch (error) {
        const status = attemptingDelivery && !knownRejection(error) ? 'uncertain' : 'failed'
        outcome = { ...resultOf(dispatch), ok: false, status, error: status === 'uncertain' ? 'Delivery is uncertain. Check the sending mailbox before resending.' : message(error) }
        await client.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [id, status, JSON.stringify(outcome)])
        await notify(client, dispatchReminder({ id, machineCode: dispatch.machine_code, kind: dispatch.kind, vendorName: dispatch.data.recipient.name, status, parts: dispatch.data.lines.length, poNumber: dispatch.po_number }))
        results.push(outcome); continue
      }
      // If this transaction fails after provider acceptance, durable 'sending' prevents an automatic duplicate.
      await recordSuccess(pool, client, dispatch, outcome)
      results.push(outcome)
    }
    const { state } = await readState(client)
    return { requestId: input.requestId, mode: deps.mode, redirectedTo: deps.redirectTo, results, skippedPartIds: batch.skipped_ids, skippedParts: batch.skipped_ids.map((id) => ({ id, partNo: state.parts.find((part) => part.id === id)?.partNo ?? id })) }
  })
}

/** Only a human mailbox review can resolve a send whose provider response was lost. */
export async function reconcileDispatch(pool: pg.Pool, id: string, delivery: 'sent' | 'not-sent', messageId: string | undefined, auth: AuthContext): Promise<BatchResult> {
  return withWorkflowLock(pool, async (client) => {
    const selected = await client.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])
    const dispatch = selected.rows[0]
    if (!dispatch) throw new DomainError('not_found', 'Dispatch not found.')
    if (!auth.permissions.includes(dispatch.kind === 'RFQ' ? 'rfq:send' : 'orders:send')) throw new DomainError('forbidden', 'Missing mail permission.')
    if (!['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'Only uncertain delivery requires mailbox review.')
    const outcome: BatchResult = { ...resultOf(dispatch), status: delivery === 'sent' ? 'sent' : 'failed', ok: delivery === 'sent', sentAt: new Date().toISOString(), subject: dispatch.data.content!.subject, text: dispatch.data.content!.text, ...(delivery === 'sent' ? { messageId, error: undefined } : { error: 'Confirmed not sent after mailbox review. Ready to retry.' }) }
    if (delivery === 'sent') {
      if (!messageId?.trim()) throw new DomainError('invalid', 'Enter the message reference from the sending mailbox.')
      const { state } = await readState(client)
      const lines = candidates(state, dispatch.kind, { machineCode: dispatch.machine_code, requestId: id, excludedPartIds: [] }).groups.get(dispatch.vendor_code)?.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId)) ?? []
      if (lines.length !== dispatch.data.lines.length || signature(dispatch.data.recipient, lines, { mode: dispatch.data.mode, redirectTo: dispatch.data.redirectTo } as MailDeps) !== dispatch.data.signature) throw new DomainError('conflict', 'These parts changed after the send. Restore the original terms before recording confirmed delivery.')
      await recordSuccess(pool, client, dispatch, outcome, auth)
    } else {
      await withLockedState(pool, async (state, _, transaction) => {
        const events: Record<string, unknown>[] = []
        for (const line of dispatch.data.lines) {
          const changes = [{ field: 'Email delivery', before: 'uncertain', after: 'confirmed not sent' }]
          const event = { id: randomUUID(), partId: line.partId, actor: auth.displayName, role: 'PPC', at: outcome.sentAt, reason: 'Sending mailbox checked', changes, emailId: id }
          events.push(event)
          await transaction.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, line.partId, auth.userId, auth.displayName, 'PPC', event.reason, JSON.stringify(changes), outcome.sentAt])
        }
        await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [id, 'failed', JSON.stringify(outcome)])
        return { state: { ...state, audit: [...events, ...state.audit] }, result: undefined }
      }, client)
    }
    return outcome
  })
}
