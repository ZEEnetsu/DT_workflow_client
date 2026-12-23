import { createHash, randomUUID } from 'node:crypto'
import type { MaterialTerms, VendorMailTerms } from '../../../shared/domain/vendor-terms.js'
import { instructionWords } from '../../../shared/domain/vendor-terms.js'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { dayIssue, emailIssue, moneyIssue } from '../../../shared/domain/input-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { COMPANY } from '../../procurement/domain/company.js'
import { combinedEmail, type EmailContent, type FileLink, type PartDetails } from '../../procurement/domain/email-templates.js'
import { logMailFailure, MAIL_FAILURE, shareDrawings, storeDrawings, type MailDeps, type SendResult } from '../../procurement/application/send-mail.js'
import type { InlineImage, StoredFile } from '../../procurement/application/ports.js'
import { logoImage, partImage, placeholderImage, previewCid, PREVIEW_BUDGET_BYTES, referencedImages } from '../../procurement/infrastructure/email-images.js'
import { getPrivate } from '../infrastructure/private-files.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dispatchReminder } from '../../notifications/domain/reminders.js'
import { istDay } from '../../notifications/domain/time.js'
import { allocatePoNumber, assertOrderActive, readState, withLockedState, withWorkflowTransaction, type AttachmentRecord, type PartRecord, type WorkflowState } from './state.js'
import { orderQuantity } from './quality.js'
import { blockedReason } from './order-status.js'

type Kind = 'RFQ' | 'ORDER'
interface Flow {
  sourcing?: 'RFQ' | 'Direct'; selectedVendorCodes: string[]; rfqSentAt?: string; rfqSentTo?: Record<string, string>
  winningVendorCode?: string; quotes: { vendorCode: string; price: string; expectedDate: string }[]
  orderSentAt?: string; orderDate: string; deliveryStatus: string
  rfqTermsByVendor?: Record<string, { instruction: string; material: MaterialTerms }>
}
interface Line {
  partId: string; part: PartDetails; drawing: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord; preview?: AttachmentRecord
  materialTerms?: MaterialTerms
  price?: string; expectedDate?: string; links?: FileLink[]; stored?: { drawing: StoredFile; step?: StoredFile; dxf?: StoredFile }
}
interface Snapshot {
  actorId: string; actorName: string; mode: MailDeps['mode']; redirectTo?: string
  recipient: { vendorCode: string; name: string; email: string }; lines: Line[]
  instruction?: string
  signature: string; content?: EmailContent
}
interface Dispatch { id: string; machine_code: string; kind: Kind; vendor_code: string; status: string; po_number?: string; data: Snapshot; outcome?: BatchResult }
interface Batch { id: string; actor_id: string; machine_code: string; kind: Kind; excluded_ids: string[]; skipped_ids: string[]; dispatch_ids: string[] }
export interface BatchResult extends SendResult { dispatchId: string; partIds: string[]; poNumber?: string; status: string }
export interface BatchResponse { requestId: string; mode: MailDeps['mode']; redirectedTo?: string; results: BatchResult[]; skippedPartIds: string[]; skippedParts: { id: string; partNo: string; reason: string }[] }
/** `onlyPartIds` limits a send to those parts (a direct bulk order); other parts are left out quietly. */
export interface BatchInput { machineCode: string; requestId: string; excludedPartIds: string[]; onlyPartIds?: string[]; termsByVendor?: Record<string, VendorMailTerms> }

/**
 * What the email said, kept as data so mail history can show it as a table rather than raw text.
 * One unpriced line makes the whole purchase order quantities only, as the email showed it.
 */
export function emailFacts(kind: Kind, machineCode: string, vendorName: string, lines: { partId: string; part: PartDetails; price?: string; expectedDate?: string }[], redirectedTo?: string) {
  const priced = kind === 'ORDER' && lines.every((line) => line.price?.trim())
  const items = lines.map(({ partId, part, price, expectedDate }) => ({ partId, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: part.quantity,
    ...(priced && price ? { price } : {}), ...(kind === 'ORDER' && expectedDate ? { expectedDate } : {}) }))
  const total = priced ? items.reduce((sum, item) => sum + Number(item.price ?? 0) * item.quantity, 0) : undefined
  return { machineCode, vendorName, lines: items, ...(total !== undefined ? { orderTotal: total } : {}), ...(redirectedTo ? { redirectedTo } : {}) }
}

/** A re-order asks the vendor only for the replaced pieces (orderQuantity), not the part's full quantity. */
const details = (part: PartRecord): PartDetails => ({ machineCode: part.machineCode, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, quantity: orderQuantity(part), material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment })
// JSONB changes object-key order on reads; fingerprints must be independent of that order.
// The fingerprint covers each line's part details, order quantity included, so a re-order that grows makes old snapshots stale.
const signature = (recipient: Snapshot['recipient'], lines: Line[], deps: MailDeps, instruction?: string) => createHash('sha256').update(JSON.stringify({ recipient, mode: deps.mode, redirectTo: deps.redirectTo, instruction, lines: lines.map((line) => ({ partId: line.partId, part: line.part, drawing: { id: line.drawing.id, name: line.drawing.name }, step: line.step && { id: line.step.id, name: line.step.name }, dxf: line.dxf && { id: line.dxf.id, name: line.dxf.name }, price: line.price, expectedDate: line.expectedDate, materialTerms: line.materialTerms })) }, (_, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value)).digest('hex')
const resultOf = (dispatch: Dispatch): BatchResult => dispatch.outcome ?? ({ dispatchId: dispatch.id, vendorCode: dispatch.vendor_code, partIds: dispatch.data.lines.map((line) => line.partId), poNumber: dispatch.po_number, to: dispatch.data.redirectTo ?? dispatch.data.recipient.email, ok: false, status: dispatch.status, sentAt: '', subject: dispatch.data.content?.subject ?? '', text: dispatch.data.content?.text ?? '', error: 'Delivery is uncertain. Check the sending mailbox before resending.' })

/** The fixed References id of one RFQ's or purchase order's emails, so a later revised drawing joins them. */
export const threadRoot = (dispatchId: string) => `<${dispatchId}@${COMPANY.website.replace(/^https?:\/\//, '')}>`

/** Combined emails of one kind that include the part and are not settled yet. */
async function pendingDispatches(client: pg.PoolClient, partId: string, kind: Kind) {
  const { rows } = await client.query<Dispatch>("select * from workflow_mail_dispatches where kind=$1 and status in ('prepared','sending','uncertain','failed')", [kind])
  return rows.filter((row) => row.data.lines.some((line) => line.partId === partId))
}

/** A combined RFQ or PO for the part whose provider response was lost may already be with the vendor, until a mailbox review settles it. */
export async function hasUncertainDispatch(client: pg.PoolClient, partId: string) {
  for (const kind of ['RFQ', 'ORDER'] as const) {
    if ((await pendingDispatches(client, partId, kind)).some((row) => row.status === 'sending' || row.status === 'uncertain')) return true
  }
  return false
}

function candidates(state: WorkflowState, kind: Kind, input: BatchInput) {
  const skipped = new Map<string, string>()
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
    if (excluded.has(part.id)) { skipped.set(part.id, 'This request excluded unsaved changes. Save or discard them, then send again.'); continue }
    if (!part.drawing) { skipped.set(part.id, 'Add a PDF drawing before sending.'); continue }
    if (!codes.length || codes.length > 5 || new Set(codes).size !== codes.length) { skipped.set(part.id, 'Choose one to five distinct vendors before sending the RFQ.'); continue }
    for (const code of codes) {
      const vendor = state.vendors.find((vendor) => vendor.code === code)
      const quote = flow.quotes?.find((quote) => quote.vendorCode === code)
      // Every purchase order carries its unit price: an RFQ winner's quoted price, or a direct order's agreed price.
      if (!vendor || vendor.deletedAt) { skipped.set(part.id, 'The chosen vendor is unavailable. Ask the Director to correct the vendor.'); continue }
      if (!validEmail(vendor.email)) { skipped.set(part.id, `${vendor.name} has no valid email address. Ask the Director to correct it in Vendors.`); continue }
      if (kind === 'ORDER') {
        if (!quote) { skipped.set(part.id, 'Record the winning quotation and delivery date on Get quotation.'); continue }
        if (flow.sourcing !== 'Direct' && !flow.rfqSentTo?.[code]) { skipped.set(part.id, 'Send the RFQ to the winning vendor before sending its purchase order.'); continue }
        if (!quote.price?.trim()) { skipped.set(part.id, flow.sourcing === 'Direct' ? 'Record the agreed unit price in the part’s details on Get quotation.' : 'Record a unit price for the winning quotation.'); continue }
        if (quote.price && moneyIssue(quote.price)) { skipped.set(part.id, 'Correct the winning quotation unit price on Get quotation.'); continue }
        if (!quote.expectedDate || dayIssue(quote.expectedDate)) { skipped.set(part.id, 'Add a valid delivery date on Get quotation.'); continue }
      }
      const line: Line = { partId: part.id, part: details(part), drawing: part.drawing, ...(part.preview ? { preview: part.preview } : {}), ...(kind === 'ORDER' ? { step: part.step, dxf: part.dxf, ...(quote!.price ? { price: quote!.price } : {}), expectedDate: quote!.expectedDate } : {}) }
      groups.set(code, [...groups.get(code) ?? [], line])
    }
  }
  for (const lines of groups.values()) lines.sort(byPartNo)
  return { groups, skipped }
}
const byPartNo = (a: Line, b: Line) => a.part.partNo.localeCompare(b.part.partNo)
const validEmail = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !emailIssue(value)
function termsFor(vendorCode: string, lines: Line[], input: BatchInput, prior: Dispatch[]): { lines: Line[]; instruction?: string } {
  const terms = input.termsByVendor?.[vendorCode]
  if (!terms) {
    const old = prior.find((dispatch) => ['prepared', 'failed'].includes(dispatch.status) && lines.every((line) => dispatch.data.lines.some((item) => item.partId === line.partId)))
    if (old) return { instruction: old.data.instruction, lines: lines.map((line) => ({ ...line, materialTerms: old.data.lines.find((item) => item.partId === line.partId)?.materialTerms })) }
    throw new DomainError('invalid', `Review instructions and material terms for ${vendorCode} before sending.`)
  }
  const words = instructionWords(terms.instruction)
  if (!words || words > 250) throw new DomainError('invalid', 'Vendor instruction must contain 1 to 250 words.')
  return { instruction: terms.instruction.trim(), lines: lines.map((line) => {
    const material = terms.materials[line.partId]
    if (!material || !['house', 'vendor'].includes(material.source)) throw new DomainError('invalid', `${line.part.partNo}: choose who supplies the material.`)
    if (material.source === 'house' && (!material.specification.trim() || !Number.isFinite(material.quantity) || material.quantity < 0 || !['kg', 'gm', 'mm', 'cm', 'm', 'pcs'].includes(material.unit))) throw new DomainError('invalid', `${line.part.partNo}: complete the material terms.`)
    if (material.source === 'house' && (material.expectedReturn === undefined || !Number.isFinite(material.expectedReturn) || material.expectedReturn < 0 || material.expectedReturn > material.quantity)) throw new DomainError('invalid', `${line.part.partNo}: expected leftover return must be between zero and the supplied quantity.`)
    return { ...line, materialTerms: material }
  }) }
}

async function createBatch(client: pg.PoolClient, state: WorkflowState, deps: MailDeps, kind: Kind, input: BatchInput, auth: AuthContext): Promise<Batch> {
  // Draft and Completed orders send nothing.
  assertOrderActive(state, input.machineCode)
  const { groups, skipped } = candidates(state, kind, input)
  const pending = await client.query<Dispatch>("select * from workflow_mail_dispatches where machine_code=$1 and kind=$2 and status in ('prepared','failed','sending','uncertain') order by created_at", [input.machineCode, kind])
  // A send limited to some parts (a row's Send, a direct order) retries an unchanged failed email of theirs as a
  // whole, so every part of it keeps its one PO number.
  const everything = input.onlyPartIds?.length ? candidates(state, kind, { ...input, onlyPartIds: undefined }).groups : undefined
  const dispatchIds: string[] = []
  for (const [vendorCode, chosen] of groups) {
    const vendor = state.vendors.find((vendor) => vendor.code === vendorCode)!
    const recipient = { vendorCode, name: String(vendor.name), email: String(vendor.email) }
    const outstanding = pending.rows.find((dispatch) => dispatch.vendor_code === vendorCode && ['sending', 'uncertain'].includes(dispatch.status) && dispatch.data.lines.some((line) => chosen.some((current) => current.partId === line.partId)))
    if (outstanding) {
      dispatchIds.push(outstanding.id)
      chosen.forEach((line) => skipped.set(line.partId, 'Delivery may have occurred. Check the sending mailbox before retrying.'))
      continue
    }
    const terms = termsFor(vendorCode, chosen, input, pending.rows.filter((row) => row.vendor_code === vendorCode))
    let lines = terms.lines
    for (const dispatch of everything ? pending.rows.filter((row) => row.vendor_code === vendorCode && ['prepared', 'failed'].includes(row.status) && row.data.lines.some((line) => chosen.some((current) => current.partId === line.partId))) : []) {
      const same = (everything!.get(vendorCode) ?? []).filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId)).map((line) => ({ ...line, materialTerms: dispatch.data.lines.find((old) => old.partId === line.partId)?.materialTerms }))
      const requestedUnchanged = terms.instruction === dispatch.data.instruction && terms.lines.every((line) => {
        const old = dispatch.data.lines.find((item) => item.partId === line.partId)
        return !old || sameJson(line.materialTerms, old.materialTerms)
      })
      if (requestedUnchanged && same.length === dispatch.data.lines.length && signature(recipient, same, deps, dispatch.data.instruction) === dispatch.data.signature) lines = [...lines, ...same.filter((line) => !lines.some((item) => item.partId === line.partId))].sort(byPartNo)
    }
    const prior = pending.rows.filter((dispatch) => dispatch.vendor_code === vendorCode && dispatch.data.lines.some((line) => lines.some((current) => current.partId === line.partId)))
    const uncertain = prior.find((dispatch) => ['sending', 'uncertain'].includes(dispatch.status))
    if (uncertain) { dispatchIds.push(uncertain.id); lines.forEach((line) => skipped.set(line.partId, 'Delivery may have occurred. Check the sending mailbox before retrying.')); continue }
    // Reuse a failed snapshot when unchanged. Extra ready lines get a successor snapshot with the same PO.
    const retry = prior.find((dispatch) => {
      const current = lines.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId))
      return current.length === dispatch.data.lines.length && signature(recipient, current, deps, terms.instruction) === dispatch.data.signature
    })
    if (retry && retry.data.lines.length === lines.length) {
      dispatchIds.push(retry.id)
      continue
    }
    // Changed terms represent a new order, rather than a retry of the immutable old snapshot.
    for (const old of prior) await client.query('update workflow_mail_dispatches set status=$2 where id=$1', [old.id, 'superseded'])
    const id = randomUUID()
    // A number an older single send held for this one part is used before a new one is issued.
    const held = lines.length === 1 ? state.poReservations?.[lines[0].partId] : undefined
    const poNumber = kind === 'ORDER' ? retry?.po_number ?? held ?? await allocatePoNumber(client) : undefined
    const data: Snapshot = { actorId: auth.userId, actorName: auth.displayName, recipient, lines, instruction: terms.instruction, mode: deps.mode, redirectTo: deps.redirectTo, signature: signature(recipient, lines, deps, terms.instruction) }
    await client.query('insert into workflow_mail_dispatches(id,machine_code,kind,vendor_code,status,po_number,data) values($1,$2,$3,$4,$5,$6,$7)', [id, input.machineCode, kind, vendorCode, 'prepared', poNumber ?? null, JSON.stringify(data)])
    dispatchIds.push(id)
  }
  const batch: Batch = { id: input.requestId, actor_id: auth.userId, machine_code: input.machineCode, kind, excluded_ids: [...new Set(input.excludedPartIds)].sort(), skipped_ids: [...skipped.keys()], dispatch_ids: dispatchIds }
  await client.query('insert into workflow_mail_batches(id,actor_id,machine_code,kind,excluded_ids,skipped_ids,dispatch_ids) values($1,$2,$3,$4,$5,$6,$7)', [batch.id, auth.userId, input.machineCode, kind, JSON.stringify(batch.excluded_ids), JSON.stringify(batch.skipped_ids), JSON.stringify(batch.dispatch_ids)])
  return batch
}

async function prepare(client: pg.PoolClient, dispatch: Dispatch, deps: MailDeps, files: Map<string, Promise<{ drawing: StoredFile; step?: StoredFile; dxf?: StoredFile }>>) {
  // An older RFQ snapshot carrying CAD files is rebuilt, so those links are never resent.
  if (dispatch.kind === 'RFQ' && dispatch.data.lines.some((line) => line.stored?.step || line.stored?.dxf)) dispatch.data.content = undefined
  if (dispatch.data.content) return
  for (const line of dispatch.data.lines) {
    // Only a purchase order carries CAD files; an RFQ shares the PDF drawing alone.
    const step = dispatch.kind === 'ORDER' ? line.step : undefined
    const dxf = dispatch.kind === 'ORDER' ? line.dxf : undefined
    const key = `${line.drawing.id}:${step?.id ?? ''}:${dxf?.id ?? ''}`
    let stored = files.get(key)
    if (!stored) {
      stored = (async () => (await storeDrawings(deps, { drawing: { name: line.drawing.name, fileId: line.drawing.driveFileId }, step: step && { name: step.name, fileId: step.driveFileId }, dxf: dxf && { name: dxf.name, fileId: dxf.driveFileId } }, { drawing: await getPrivate(`attachments/${line.drawing.id}`), step: step ? await getPrivate(`attachments/${step.id}`) : undefined, dxf: dxf ? await getPrivate(`attachments/${dxf.id}`) : undefined })).stored)()
      files.set(key, stored)
    }
    line.stored = await stored
    line.links = [{ label: 'Drawing (PDF)', name: line.drawing.name, url: line.stored.drawing.url }, ...(step && line.stored.step ? [{ label: '3D model (STEP)', name: step.name, url: line.stored.step.url }] : []), ...(dxf && line.stored.dxf ? [{ label: 'CAD drawing (DXF)', name: dxf.name, url: line.stored.dxf.url }] : [])]
  }
  dispatch.data.content = combinedEmail(dispatch.kind, dispatch.machine_code, dispatch.data.recipient.name, dispatch.data.lines.map((line) => ({ part: line.part, links: line.links!, price: line.price, expectedDate: line.expectedDate, materialTerms: line.materialTerms, previewCid: line.preview && previewCid(line.preview.id) })), { name: dispatch.data.actorName, role: 'PPC' }, dispatch.po_number, undefined, dispatch.data.instruction)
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

/** Notices (CANCEL, WITHDRAW, REVISION) share the dispatch table but settle only through cancel-mail.ts. */
const assertVendorDocument = (dispatch: { kind: string }) => {
  if (dispatch.kind !== 'RFQ' && dispatch.kind !== 'ORDER') throw new DomainError('conflict', 'This email is a notice to the vendor: the Director retries or checks it.')
}

// JSONB returns object keys in its own order, so snapshots are compared with sorted keys.
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys)
function sortedKeys(_: string, value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value
}
/** The part's design moved on while its email was on the way, so the vendor got the earlier version. */
const designMoved = (line: Line, part: PartRecord, kind: Kind) => !sameJson(details(part), line.part) || part.drawing?.id !== line.drawing.id || (kind === 'ORDER' && ((part.step?.id ?? null) !== (line.step?.id ?? null) || (part.dxf?.id ?? null) !== (line.dxf?.id ?? null)))

/** `verify` runs first inside the transaction, against the state the success is recorded on. */
async function recordSuccess(pool: pg.Pool, client: pg.PoolClient, dispatch: Dispatch, outcome: BatchResult, reconciliation?: AuthContext, verify?: (state: WorkflowState) => void) {
  assertVendorDocument(dispatch)
  await withLockedState(pool, async (state, _, transaction) => {
    verify?.(state)
    const parts = [...state.parts]
    const events: Record<string, unknown>[] = []
    const moved: PartRecord[] = []
    for (const line of dispatch.data.lines) {
      const index = parts.findIndex((part) => part.id === line.partId)
      if (index < 0) throw new DomainError('conflict', 'A dispatched part no longer exists.')
      const current = parts[index]
      if (designMoved(line, current, dispatch.kind)) moved.push(current)
      const flow = current.ppc.vendor as Flow
      // A purchase order keeps the quantity it asked for, so a later change to the part's quantity does not rewrite the order.
      // Its order date is the India day it went out.
      const nextFlow = dispatch.kind === 'RFQ' ? { ...flow, rfqSentAt: flow.rfqSentAt ?? outcome.sentAt, rfqSentTo: { ...flow.rfqSentTo, [dispatch.vendor_code]: outcome.sentAt }, ...(line.materialTerms && dispatch.data.instruction ? { rfqTermsByVendor: { ...flow.rfqTermsByVendor, [dispatch.vendor_code]: { instruction: dispatch.data.instruction, material: line.materialTerms } } } : {}) } : { ...flow, poNumber: dispatch.po_number, orderSentAt: outcome.sentAt, orderDate: istDay(new Date(outcome.sentAt)), deliveryStatus: 'Ordered', orderQty: line.part.quantity, ...(line.materialTerms && dispatch.data.instruction ? { poTerms: { instruction: dispatch.data.instruction, material: line.materialTerms } } : {}) }
      parts[index] = { ...current, drawing: current.drawing && { ...current.drawing, driveFileId: line.stored!.drawing.fileId }, step: current.step && line.stored?.step ? { ...current.step, driveFileId: line.stored.step.fileId } : current.step, dxf: current.dxf && current.dxf.id === line.dxf?.id && line.stored?.dxf ? { ...current.dxf, driveFileId: line.stored.dxf.fileId } : current.dxf, ppc: { ...current.ppc, vendor: nextFlow }, revision: (current.revision ?? 0) + 1 }
      // Readable in the sheet history: the vendor's name, and the PO number for orders.
      const vendor = dispatch.data.recipient.name || dispatch.vendor_code
      const changes = [{ field: dispatch.kind === 'RFQ' ? 'RFQ sent to' : 'Order sent', before: null, after: dispatch.kind === 'RFQ' ? vendor : `${dispatch.po_number} · ${vendor}` }]
      // Every part of one combined email is one entry in the sheet history.
      const event = { id: randomUUID(), batchId: dispatch.id, partId: line.partId, actor: reconciliation?.displayName ?? dispatch.data.actorName, role: 'PPC', at: outcome.sentAt, reason: reconciliation ? `${dispatch.kind} confirmed sent after mailbox review` : `${dispatch.kind} ${dispatch.data.mode === 'simulated' ? 'simulated sent' : 'sent'}`, changes, emailId: dispatch.id }
      events.push(event)
      await transaction.query('insert into workflow_events(id,part_id,actor_id,actor_name,role,reason,changes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, line.partId, reconciliation?.userId ?? dispatch.data.actorId, event.actor, 'PPC', event.reason, JSON.stringify(changes), outcome.sentAt])
    }
    const email = { id: dispatch.id, partIds: dispatch.data.lines.map((line) => line.partId), vendorCode: dispatch.vendor_code, ...emailFacts(dispatch.kind, dispatch.machine_code, dispatch.data.recipient.name, dispatch.data.lines, dispatch.data.redirectTo), kind: dispatch.kind, poNumber: dispatch.po_number, subject: outcome.subject, body: outcome.text, html: dispatch.data.content!.html, attachmentNames: dispatch.data.lines.flatMap((line) => [line.drawing.name, ...(line.step && line.stored?.step ? [line.step.name] : []), ...(line.dxf && line.stored?.dxf ? [line.dxf.name] : [])]), actor: dispatch.data.actorName, at: outcome.sentAt, to: outcome.to, messageId: outcome.messageId, mode: dispatch.data.mode, links: dispatch.data.lines.flatMap((line) => line.links!.map((link) => ({ label: `${line.part.partNo} · ${link.label}`, url: link.url }))) }
    await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [dispatch.id, 'sent', JSON.stringify(outcome)])
    await resolveNotices(transaction, `mail:${dispatch.id}`)
    const machine = state.machines.find((item) => item.code === dispatch.machine_code)
    if (dispatch.kind === 'ORDER' && machine) await notify(transaction, handoffs.orderSent(machine, dispatch.data.recipient.name, dispatch.po_number, dispatch.data.lines.length, reconciliation?.displayName ?? dispatch.data.actorName))
    // Edits wait only for the moment of sending, not for the whole send: the Designer may have changed a part
    // while its email was on the way, and PPC checks it with the vendor.
    if (moved.length && machine?.status === 'Active') {
      const designer = state.audit.find((event) => event.role === 'Designer' && moved.some((part) => event.partId === part.designId || event.partId === part.id))?.actor
      await notify(transaction, { ...handoffs.orderedPartsChanged(machine, moved.map((part) => part.partNo), String(designer ?? 'The Designer'), istDay(new Date())), dedupeKey: `design-changed:${machine.code}:${dispatch.id}` })
    }
    // A number an older single send held for these parts is used up.
    const held = dispatch.data.lines.filter((line) => state.poReservations?.[line.partId])
    const poReservations = held.length ? Object.fromEntries(Object.entries(state.poReservations!).filter(([partId]) => !held.some((line) => line.partId === partId))) : state.poReservations
    return { state: { ...state, parts, ...(poReservations ? { poReservations } : {}), emails: [email, ...state.emails], audit: [...events, ...state.audit] }, result: undefined }
  }, client)
}

/** The provider refused the message outright (4xx), so it was certainly not delivered and may be retried. */
export const knownRejection = (error: unknown) => {
  const code = Number((error as { code?: unknown; response?: { status?: number } })?.response?.status ?? (error as { code?: unknown })?.code)
  return code >= 400 && code < 500 && code !== 408
}

/** Why a prepared email may no longer go out, or undefined: its order closed, or its parts or terms changed. */
function staleReason(state: WorkflowState, dispatch: Dispatch, batch: Pick<Batch, 'excluded_ids'>, deps: MailDeps): string | undefined {
  const order = state.machines.find((machine) => machine.code === dispatch.machine_code)
  if (order?.status !== 'Active') return order ? blockedReason(order, 'sent') : 'This order is no longer active, so nothing more is sent for it.'
  const current = (candidates(state, dispatch.kind, { machineCode: dispatch.machine_code, requestId: dispatch.id, excludedPartIds: batch.excluded_ids }).groups.get(dispatch.vendor_code) ?? []).map((line) => ({ ...line, materialTerms: dispatch.data.lines.find((old) => old.partId === line.partId)?.materialTerms }))
  const currentLines = current.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId))
  const vendor = state.vendors.find((vendor) => vendor.code === dispatch.vendor_code)
  const recipient = vendor && { vendorCode: dispatch.vendor_code, name: String(vendor.name), email: String(vendor.email) }
  if (!recipient || currentLines.length !== dispatch.data.lines.length || signature(recipient, currentLines, deps, dispatch.data.instruction) !== dispatch.data.signature) return 'Parts changed. Start a new Send all pending request.'
  return undefined
}

/**
 * One request at a time works on a dispatch: a second request for it (a double click, a retry after a lost
 * reply) waits here and then reports the first one's outcome. This per-email lock, unlike the workflow lock,
 * may be held while the drawings upload and the mail service answers.
 */
export async function withDispatchLock<T>(pool: pg.Pool, id: string, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  const key = `denso-mail-dispatch:${id}`
  try {
    await client.query('select pg_advisory_lock(hashtext($1))', [key])
    try { return await run(client) }
    finally { await client.query('select pg_advisory_unlock(hashtext($1))', [key]) }
  } finally { client.release() }
}

/**
 * Sends one prepared vendor email. The workflow lock is held only for short checks and writes, never during
 * the uploads or the mail service call: the last check before sending marks the email 'sending' under the
 * lock, so a sheet save or another request can no longer change or resend it, and a lost reply leaves it
 * 'uncertain' until a mailbox review.
 */
async function sendDispatch(pool: pg.Pool, deps: MailDeps, id: string, batch: Batch, files: Map<string, Promise<{ drawing: StoredFile; step?: StoredFile; dxf?: StoredFile }>>): Promise<BatchResult> {
  return withDispatchLock(pool, id, async (client) => {
    const selected = await client.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])
    const dispatch = selected.rows[0]
    if (!dispatch) throw new DomainError('conflict', 'Dispatch record missing.')
    if (dispatch.data.mode !== deps.mode || dispatch.data.redirectTo !== deps.redirectTo) throw new DomainError('conflict', 'Mail configuration changed. Start a new Send all pending request.')
    if (!['prepared', 'failed'].includes(dispatch.status)) return resultOf(dispatch)
    // An old request may not send an obsolete snapshot after a Designer/PPC edit.
    const early = staleReason((await readState(client)).state, dispatch, batch, deps)
    if (early) return { ...resultOf(dispatch), status: 'stale', error: early }
    let step: 'store' | 'share' | 'send' = 'store'
    let invited = false
    let outcome: BatchResult
    try {
      await prepare(client, dispatch, deps, files)
      step = 'share'
      const to = dispatch.data.redirectTo ?? dispatch.data.recipient.email
      const ids = new Set(dispatch.data.lines.flatMap((line) => [line.stored!.drawing.fileId, ...(line.stored?.step ? [line.stored.step.fileId] : []), ...(line.stored?.dxf ? [line.stored.dxf.fileId] : [])]))
      invited = await shareDrawings(deps, ids, to)
      const refused = await withWorkflowTransaction(pool, async (transaction) => {
        const latest = (await transaction.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])).rows[0]
        if (!latest || !['prepared', 'failed'].includes(latest.status)) return { ...resultOf(dispatch), status: 'stale', error: 'Parts changed. Start a new Send all pending request.' }
        const reason = staleReason((await readState(transaction)).state, dispatch, batch, deps)
        if (reason) return { ...resultOf(dispatch), status: 'stale', error: reason }
        await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [id, 'sending', null])
        return undefined
      }, client)
      if (refused) return refused
      step = 'send'
      const images = referencedImages(dispatch.data.content!.html, [logoImage(), ...await previewImages(dispatch.data.lines)])
      const { messageId } = await deps.mailer.send({ to, ...dispatch.data.content!, images, thread: { root: threadRoot(id) } })
      outcome = { ...resultOf(dispatch), ok: true, status: 'sent', sentAt: new Date().toISOString(), subject: dispatch.data.content!.subject, text: dispatch.data.content!.text, messageId, invited, error: undefined }
    } catch (error) {
      const status = step === 'send' && !knownRejection(error) ? 'uncertain' : 'failed'
      logMailFailure(`${step} for ${dispatch.kind} dispatch ${id}`, error)
      // A failure of ours before the send names itself; a provider's or the disk's own words never reach the person.
      const reason = status === 'uncertain' ? 'Delivery is uncertain. Check the sending mailbox before resending.' : step === 'send' ? MAIL_FAILURE.rejected : error instanceof DomainError ? error.message : step === 'share' && !deps.redirectTo ? MAIL_FAILURE.linkShare : MAIL_FAILURE[step]
      const failed: BatchResult = { ...resultOf(dispatch), ok: false, status, error: reason }
      await withWorkflowTransaction(pool, async (transaction) => {
        // A request that superseded this email meanwhile keeps it superseded.
        const latest = (await transaction.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])).rows[0]
        if (latest?.status === 'superseded') return
        await transaction.query('update workflow_mail_dispatches set status=$2,outcome=$3 where id=$1', [id, status, JSON.stringify(failed)])
        await notify(transaction, dispatchReminder({ id, machineCode: dispatch.machine_code, kind: dispatch.kind, vendorName: dispatch.data.recipient.name, status, parts: dispatch.data.lines.length, poNumber: dispatch.po_number }))
      }, client)
      return failed
    }
    // If this transaction fails after provider acceptance, durable 'sending' prevents an automatic duplicate.
    await recordSuccess(pool, client, dispatch, outcome)
    return outcome
  })
}

export async function sendBatch(pool: pg.Pool, deps: MailDeps, kind: Kind, input: BatchInput, auth: AuthContext): Promise<BatchResponse> {
  // Finding or creating the batch is one short transaction under the workflow lock.
  const batch = await withWorkflowTransaction(pool, async (client) => {
    const saved = await client.query<Batch>('select * from workflow_mail_batches where id=$1', [input.requestId])
    const existing = saved.rows[0]
    if (existing && (existing.actor_id !== auth.userId || existing.machine_code !== input.machineCode || existing.kind !== kind || JSON.stringify(existing.excluded_ids) !== JSON.stringify([...new Set(input.excludedPartIds)].sort()))) throw new DomainError('conflict', 'This request ID belongs to another send request.')
    return existing ?? createBatch(client, (await readState(client)).state, deps, kind, input, auth)
  })
  const results: BatchResult[] = []
  const files = new Map<string, Promise<{ drawing: StoredFile; step?: StoredFile; dxf?: StoredFile }>>()
  for (const id of batch.dispatch_ids) results.push(await sendDispatch(pool, deps, id, batch, files))
  const { state } = await readState(pool)
  const currentSkipped = candidates(state, kind, { machineCode: batch.machine_code, requestId: batch.id, excludedPartIds: batch.excluded_ids }).skipped
  return { requestId: input.requestId, mode: deps.mode, redirectedTo: deps.redirectTo, results, skippedPartIds: batch.skipped_ids, skippedParts: batch.skipped_ids.map((id) => ({
    id,
    partNo: state.parts.find((part) => part.id === id)?.partNo ?? id,
    reason: batch.excluded_ids.includes(id) ? 'This request excluded unsaved changes. Save or discard them, then send again.' : currentSkipped.get(id) ?? (results.some((result) => ['sending', 'uncertain'].includes(result.status) && result.partIds.includes(id)) ? 'Delivery may have occurred. Check the sending mailbox before retrying.' : 'This part changed since the request. Start a new send.'),
  })) }
}

/** Only a human mailbox review can resolve a send whose provider response was lost. */
export async function reconcileDispatch(pool: pg.Pool, id: string, delivery: 'sent' | 'not-sent', messageId: string | undefined, auth: AuthContext): Promise<BatchResult> {
  // The review waits for a send of the same email still in progress.
  return withDispatchLock(pool, id, async (client) => {
    const selected = await client.query<Dispatch>('select * from workflow_mail_dispatches where id=$1', [id])
    const dispatch = selected.rows[0]
    if (!dispatch) throw new DomainError('not_found', 'Dispatch not found.')
    assertVendorDocument(dispatch)
    if (!auth.permissions.includes(dispatch.kind === 'RFQ' ? 'rfq:send' : 'orders:send')) throw new DomainError('forbidden', 'Missing mail permission.')
    if (!['sending', 'uncertain'].includes(dispatch.status)) throw new DomainError('conflict', 'Only uncertain delivery requires mailbox review.')
    const outcome: BatchResult = { ...resultOf(dispatch), status: delivery === 'sent' ? 'sent' : 'failed', ok: delivery === 'sent', sentAt: new Date().toISOString(), subject: dispatch.data.content!.subject, text: dispatch.data.content!.text, ...(delivery === 'sent' ? { messageId, error: undefined } : { error: 'Confirmed not sent after mailbox review. Ready to retry.' }) }
    if (delivery === 'sent') {
      if (!messageId?.trim()) throw new DomainError('invalid', 'Enter the message reference from the sending mailbox.')
      await recordSuccess(pool, client, dispatch, outcome, auth, (state) => {
        const lines = candidates(state, dispatch.kind, { machineCode: dispatch.machine_code, requestId: id, excludedPartIds: [] }).groups.get(dispatch.vendor_code)?.filter((line) => dispatch.data.lines.some((old) => old.partId === line.partId)) ?? []
        if (lines.length !== dispatch.data.lines.length || signature(dispatch.data.recipient, lines.map((line) => ({ ...line, materialTerms: dispatch.data.lines.find((old) => old.partId === line.partId)?.materialTerms })), { mode: dispatch.data.mode, redirectTo: dispatch.data.redirectTo } as MailDeps, dispatch.data.instruction) !== dispatch.data.signature) throw new DomainError('conflict', 'These parts changed after the send. Restore the original terms before recording confirmed delivery.')
      })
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
