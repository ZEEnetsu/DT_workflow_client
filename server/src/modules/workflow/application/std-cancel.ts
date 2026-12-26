import { DomainError } from '../../../shared/domain/errors.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { istDay } from '../../notifications/domain/time.js'
import { batchSummary } from './batches.js'
import { isPublished, onBoard } from './order-status.js'
import { canPurchaseStdLine } from './std-access.js'
import { dispatchHasLine } from './std-dispatch.js'
import type { MachineRecord, StdCancellation, StdCatalogPart, StdOrderLine, WorkflowState } from './state.js'
import { finishDocs, type Register, type RegisterBatch, type RegisterDoc, type RegisterLine } from './vendor-register.js'

/**
 * Purchase Major cancels its own STD purchase orders and withdraws its own RFQs; no Director is asked. A sent
 * PO's cancellation (and an emailed RFQ's withdrawal) takes effect once the vendor's email went out; an
 * off-system one at once. A cancelled PO's lines go back to Electrical Head for stock and approval, as before.
 */

export type StdCancelKind = 'PO' | 'RFQ'
const receivedOf = (line: StdOrderLine) => (line.receipts ?? []).reduce((sum, receipt) => sum + receipt.quantity, 0)
const priceOf = (line: StdOrderLine, code?: string) => line.quotes?.find((quote) => quote.vendorCode === code)?.price || undefined
const day = (value?: string) => value ? /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : istDay(new Date(value)) : undefined

/**
 * Why this STD line can't be cancelled (PO) or withdrawn from this vendor (RFQ) now, or undefined when it can.
 * `offSystem` says which way the document went: emailed and off-system work are cancelled separately.
 */
export function stdCancelIssue(line: StdOrderLine, kind: StdCancelKind, vendorCode: string, offSystem: boolean): string | undefined {
  if (line.archivedAt) return 'This STD part is no longer on the order.'
  if (kind === 'PO') {
    if (!line.poSentAt || line.chosenVendorCode !== vendorCode) return 'Only a placed purchase order can be cancelled.'
    if ((line.poSource === 'manual') !== offSystem) return offSystem ? 'This purchase order was emailed; cancel it with the email.' : 'This purchase order was placed off-system.'
    if ((line.receipts ?? []).length) return 'Parts were already received on this purchase order, so it can no longer be cancelled.'
    if ((line.shipments ?? []).length) return 'The vendor has dispatched parts on this purchase order. Remove the dispatch entries on Receiving first if they were noted by mistake.'
    return undefined
  }
  if (line.poSentAt) return 'The purchase order is placed; its RFQs are closed.'
  if (!line.rfqSentTo?.[vendorCode]) return 'This vendor has no open RFQ for the part.'
  if ((line.rfqSource?.[vendorCode] === 'manual') !== offSystem) return offSystem ? 'This RFQ was emailed; withdraw it with the email.' : 'This RFQ was made off-system.'
  return undefined
}

/** What the cancellation needs to be recorded on each line. */
export interface StdCancelRecord { id: string; kind: StdCancelKind; vendorCode: string; vendorName: string; offSystem: boolean; at: string; by: string; byId: string; reason: string; note?: string; dispatchId?: string }

/**
 * The line after its PO is cancelled or its RFQ to this vendor is withdrawn, with the record kept on it. A cancelled
 * PO clears the order and the approval (Electrical Head checks stock again); a withdrawn RFQ frees that vendor's
 * slot and its quote, and the vendor is no longer chosen.
 */
export function applyStdCancel(line: StdOrderLine, record: StdCancelRecord): StdOrderLine {
  const entry: StdCancellation = {
    id: record.id, kind: record.kind, vendorCode: record.vendorCode, vendorName: record.vendorName,
    ...(record.kind === 'PO' && line.poNumber ? { poNumber: line.poNumber } : {}), ...(record.offSystem ? { offSystem: true } : {}),
    quantity: line.orderQty, ...(priceOf(line, record.vendorCode) ? { price: priceOf(line, record.vendorCode) } : {}),
    ...(record.kind === 'PO' ? (line.poSentAt ? { placedAt: line.poSentAt } : {}) : line.rfqSentTo?.[record.vendorCode] ? { placedAt: line.rfqSentTo[record.vendorCode] } : {}),
    at: record.at, by: record.by, byId: record.byId, reason: record.reason, ...(record.note ? { note: record.note } : {}), ...(record.dispatchId ? { dispatchId: record.dispatchId } : {}),
  }
  const cancellations = [...line.cancellations ?? [], entry]
  if (record.kind === 'PO') {
    return { ...line, revision: line.revision + 1, poNumber: undefined, poSentAt: undefined, poSource: undefined, manualPoId: undefined, dispatchDueAt: undefined, transitDays: undefined, expectedAt: undefined, revisedExpectedAt: undefined, shipments: undefined, approvedAt: undefined, approvedBy: undefined, approvedById: undefined, approvalSource: undefined, cancelledAt: record.at, cancelledBy: record.by, cancellations }
  }
  const code = record.vendorCode
  const without = <T>(map?: Record<string, T>) => {
    const left = Object.fromEntries(Object.entries(map ?? {}).filter(([key]) => key !== code))
    return Object.keys(left).length ? left : undefined
  }
  return {
    ...line, revision: line.revision + 1, rfqSentTo: without(line.rfqSentTo), rfqSource: without(line.rfqSource),
    rfqVendorCodes: (line.rfqVendorCodes ?? []).filter((item) => item !== code), quotes: (line.quotes ?? []).filter((quote) => quote.vendorCode !== code),
    ...(line.chosenVendorCode === code ? { chosenVendorCode: undefined } : {}), cancellations,
  }
}

/** The lines asked about, each checked: this account buys it, it is on the order, unchanged, and still cancellable. */
export function cancellableStdLines(state: WorkflowState, auth: AuthContext, orderCode: string, input: { kind: StdCancelKind; vendorCode: string; offSystem: boolean; lines: { id: string; revision: number }[] }) {
  if (!input.lines.length) throw new DomainError('invalid', 'Choose at least one STD part.')
  if (new Set(input.lines.map((line) => line.id)).size !== input.lines.length) throw new DomainError('invalid', 'Choose each STD part once.')
  const order = state.machines.find((item) => item.code === orderCode)
  if (!order || !onBoard(order)) throw new DomainError('conflict', 'Only an active or held order\'s vendor work can be cancelled.')
  const lines = input.lines.map((row) => {
    const line = (state.stdLines ?? []).find((item) => item.id === row.id && item.orderCode === orderCode)
    if (!line) throw new DomainError('not_found', 'STD part not found on this order.')
    if (!canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute)) throw new DomainError('forbidden', 'This STD part is assigned to another Purchase account.')
    if (line.revision !== row.revision) throw new DomainError('conflict', 'STD part changed. Refresh before cancelling.')
    const issue = stdCancelIssue(line, input.kind, input.vendorCode, input.offSystem)
    if (issue) throw new DomainError('conflict', issue)
    if ((state.stdDispatches ?? []).some((item) => dispatchHasLine(item, line.id) && (item.status === 'sending' || item.status === 'uncertain'))) throw new DomainError('conflict', 'A vendor email is pending. Check the sending mailbox before another message.')
    return line
  })
  if (input.kind === 'PO' && new Set(lines.map((line) => line.poNumber ?? line.manualPoId ?? line.poSentAt)).size > 1) throw new DomainError('invalid', 'Cancel one purchase order at a time.')
  return lines
}

/** Lines of the same PO that stay on order after these are cancelled. */
export const remainingOnPo = (state: WorkflowState, lines: StdOrderLine[]) => {
  const ids = new Set(lines.map((line) => line.id))
  const poNumber = lines[0]?.poNumber
  return poNumber ? (state.stdLines ?? []).filter((item) => !ids.has(item.id) && !item.archivedAt && item.orderCode === lines[0].orderCode && item.poNumber === poNumber && !!item.poSentAt).length : 0
}

const stdStage = (line: StdOrderLine, today: string) => {
  const received = receivedOf(line)
  if (line.orderQty > 0 && received >= line.orderQty) return 'Received'
  const due = day(line.revisedExpectedAt ?? line.expectedAt)
  if (due && today > due) return 'Delayed'
  return received > 0 ? 'Partially received' : 'Ordered'
}
const rfqStage = (line: StdOrderLine, code: string) => {
  if (line.poSentAt) return line.chosenVendorCode === code ? 'Ordered' : 'Closed'
  if (line.chosenVendorCode === code) return 'Chosen'
  if (line.chosenVendorCode) return 'Not chosen'
  return priceOf(line, code) ? 'Quoted' : 'Awaiting quote'
}

/**
 * The STD PO and RFQ registers of the lines this Purchase Major account buys, on published orders. A PO is one
 * vendor and PO number (or one off-system PO); an RFQ is one vendor on one order, emailed and off-system apart.
 * Cancelled POs and withdrawn RFQs are their own documents. Lines with an email being sent are not open.
 */
export function stdRegister(state: WorkflowState, auth: AuthContext, now = new Date()): Register {
  const today = istDay(now)
  const catalog = new Map((state.stdCatalog ?? []).map((part) => [part.id, part]))
  const vendorName = (code: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? state.stdExternalVendors?.find((vendor) => vendor.code === code)?.name ?? code)
  const orders = new Map(state.machines.filter(isPublished).map((order) => [order.code, order]))
  const batches = new Map<string, RegisterBatch>()
  const batchOf = (order: MachineRecord) => {
    let batch = batches.get(order.code)
    if (!batch) { batch = { code: order.code, name: order.name, firstSerial: batchSummary(state, order).firstSerial, status: order.status }; batches.set(order.code, batch) }
    return batch
  }
  const pending = new Set((state.stdDispatches ?? []).filter((item) => item.status === 'sending' || item.status === 'uncertain').flatMap((item) => item.lineIds ?? [item.lineId]))
  const pos = new Map<string, RegisterDoc>(), rfqs = new Map<string, RegisterDoc>()
  const add = (map: Map<string, RegisterDoc>, id: string, doc: () => Omit<RegisterDoc, 'id' | 'lines' | 'status' | 'scope'>, line: RegisterLine, sentAt?: string) => {
    const existing = map.get(id)
    const date = day(sentAt)
    if (existing) {
      existing.lines.push(line)
      if (date && (!existing.date || date < existing.date)) existing.date = date
    } else {
      const made = doc()
      map.set(id, { id, scope: 'std', ...made, ...(!made.date && date ? { date } : {}), status: 'Ordered', lines: [line] })
    }
  }
  const dispatchStatus = (id?: string) => id ? (state.stdDispatches ?? []).find((item) => item.id === id)?.status : undefined
  const lines = (state.stdLines ?? []).filter((line) => !line.archivedAt && orders.has(line.orderCode) && line.purchaseRoute !== 'minor' && canPurchaseStdLine(auth, line.assigneeId, line.purchaseRoute))
  for (const line of lines) {
    const part = catalog.get(line.catalogId)
    if (!part) continue
    const order = orders.get(line.orderCode)!
    const open = onBoard(order) && !pending.has(line.id)
    const batch = batchOf(order)
    const base = partOf(line, part)
    for (const entry of line.cancellations ?? []) {
      const map = entry.kind === 'PO' ? pos : rfqs
      const email = entry.dispatchId ? dispatchStatus(entry.dispatchId) : undefined
      add(map, `cancel:${entry.id}`, () => ({
        kind: entry.kind, batch, vendorCode: entry.vendorCode, vendorName: entry.vendorName, ...(entry.poNumber ? { poNumber: entry.poNumber } : {}), ...(entry.offSystem ? { offSystem: true } : {}),
        ...(entry.placedAt ? { date: day(entry.placedAt) } : {}),
        cancellation: { by: entry.by, at: entry.at, reason: entry.reason, ...(entry.note ? { note: entry.note } : {}), ...(entry.dispatchId && email ? { email: { dispatchId: entry.dispatchId, status: email } } : {}) },
      }), { ...base, quantity: entry.quantity, stage: entry.kind === 'PO' ? 'Cancelled' : 'Withdrawn', open: false, ...(entry.price ? { price: entry.price } : {}) })
    }
    if (line.poSentAt && line.chosenVendorCode) {
      const code = line.chosenVendorCode
      const manual = line.poSource === 'manual'
      const id = manual ? `po:${order.code}:${code}:manual:${line.manualPoId ?? line.id}` : `po:${order.code}:${code}:${line.poNumber ?? line.poSentAt}`
      const due = day(line.revisedExpectedAt ?? line.expectedAt)
      const price = line.sentUnitPrice || priceOf(line, code)
      add(pos, id, () => ({ kind: 'PO', batch, vendorCode: code, vendorName: vendorName(code), ...(line.poNumber ? { poNumber: line.poNumber } : {}), ...(manual ? { offSystem: true } : {}), date: day(line.poSentAt) }), {
        ...base, quantity: line.orderQty, received: receivedOf(line), stage: stdStage(line, today), ...(due ? { due } : {}), ...(price ? { price } : {}),
        open: open && !stdCancelIssue(line, 'PO', code, manual),
      })
    }
    for (const [code, sentAt] of Object.entries(line.rfqSentTo ?? {})) {
      const manual = line.rfqSource?.[code] === 'manual'
      add(rfqs, `rfq:${order.code}:${code}${manual ? ':off' : ''}`, () => ({ kind: 'RFQ', batch, vendorCode: code, vendorName: vendorName(code), ...(manual ? { offSystem: true } : {}) }), {
        ...base, quantity: line.orderQty, stage: rfqStage(line, code), ...(priceOf(line, code) ? { price: priceOf(line, code) } : {}),
        open: open && !stdCancelIssue(line, 'RFQ', code, manual),
      }, sentAt)
    }
  }
  // A notice whose delivery is unknown holds its document until the mailbox is checked.
  const notices = (state.stdDispatches ?? []).filter((item) => (item.kind === 'CANCEL' || item.kind === 'WITHDRAW') && (item.status === 'sending' || item.status === 'uncertain'))
  for (const doc of [...pos.values(), ...rfqs.values()]) {
    if (doc.cancellation) continue
    const notice = notices.find((item) => item.vendorCode === doc.vendorCode && (item.kind === 'CANCEL') === (doc.kind === 'PO') && doc.lines.some((line) => dispatchHasLine(item, line.id)))
    if (notice) doc.pendingEmail = { dispatchId: notice.id, kind: doc.kind, status: notice.status as 'sending' | 'uncertain', ...(notice.senderMailbox ? { mailbox: notice.senderMailbox } : {}) }
  }
  return { pos: finishDocs(pos, 'PO'), rfqs: finishDocs(rfqs, 'RFQ') }
}

/** An STD part as the registers show it: Model no. first, then description and part no. */
function partOf(line: StdOrderLine, part: StdCatalogPart): Omit<RegisterLine, 'quantity' | 'stage' | 'open'> {
  return { id: line.id, revision: line.revision, partNo: part.partNo, partName: part.description || part.modelNo || part.partNo, assemblyName: part.assemblyName, modelNo: part.modelNo, description: part.description }
}
