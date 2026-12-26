import { istDay } from '../../notifications/domain/time.js'
import { cancelKindOf } from './cancellation.js'
import { deliveryStage, effectiveDue, flowQty, orderQuantity, portionsOf, receivedPieces, requiredPieces, vendorFlowOf, vendorHistoryOf, type Cancellation } from './quality.js'
import { batchSummary } from './batches.js'
import { isPublished, onBoard } from './order-status.js'
import { openRfqRequests, type CancelRequest, type MachineRecord, type VendorFlow, type WorkflowState } from './state.js'

/**
 * The PO register and the RFQ register: every purchase order and every quotation request a vendor got, one
 * document per row, with the parts it covers. The same shape serves MFG (from the parts' vendor flows) and STD
 * (std-register.ts), so one page and one drawer show both.
 */

export type RegisterKind = 'PO' | 'RFQ'
export type PoStatus = 'Ordered' | 'Partially received' | 'Delayed' | 'Received' | 'Closed' | 'Cancelled'
export type RfqStatus = 'Awaiting quote' | 'Quoted' | 'Chosen' | 'Closed' | 'Withdrawn'
export const OPEN_PO: readonly PoStatus[] = ['Ordered', 'Partially received', 'Delayed']
export const OPEN_RFQ: readonly RfqStatus[] = ['Awaiting quote', 'Quoted', 'Chosen']

export interface RegisterRequest { id?: string; at: string; by: string; reason: string }
export interface RegisterLine {
  /** The part's id (MFG) or the STD line's id. */
  id: string; revision: number
  partNo: string; partName: string; assemblyName?: string
  /** STD parts lead with the Model no. */
  modelNo?: string; description?: string
  quantity: number; received?: number
  stage: string; due?: string; price?: string
  /** It can be cancelled, withdrawn or asked about now. */
  open: boolean
  request?: RegisterRequest
}
export interface RegisterCancellation {
  by: string; at: string; reason: string; note?: string
  email?: { dispatchId: string; status: 'pending' | 'sent' | 'failed' | 'uncertain' | 'sending' | 'superseded' }
}
export interface RegisterBatch { code: string; name: string; firstSerial: string; status: MachineRecord['status'] }
export interface RegisterDoc {
  id: string; kind: RegisterKind; scope: 'mfg' | 'std'
  batch: RegisterBatch
  vendorCode: string; vendorName: string
  poNumber?: string
  /** Placed or asked off-system: no email goes to the vendor. */
  offSystem?: boolean
  /** The PO date, or the day the first RFQ went out. */
  date?: string
  due?: string
  status: PoStatus | RfqStatus
  lines: RegisterLine[]
  /** Cancelled or withdrawn documents: who, when and why, and how the vendor's email went. */
  cancellation?: RegisterCancellation
  /** STD: a cancel or withdraw email for these lines may have reached the vendor; the sending mailbox decides. */
  pendingEmail?: { dispatchId: string; kind: 'PO' | 'RFQ'; status: 'sending' | 'uncertain'; mailbox?: string }
}
export interface Register { pos: RegisterDoc[]; rfqs: RegisterDoc[] }

const request = (value?: CancelRequest): RegisterRequest | undefined => value ? { ...(value.id ? { id: value.id } : {}), at: value.at, by: value.by, reason: value.reason } : undefined
const day = (value?: string) => value ? value.slice(0, 10) : undefined

/** A PO's status from its parts: open while any part waits, Delayed first; Received once all arrived. */
export function poStatusOf(lines: readonly RegisterLine[]): PoStatus {
  const stages = lines.map((line) => line.stage)
  if (stages.includes('Delayed')) return 'Delayed'
  const open = stages.filter((stage) => stage === 'Ordered' || stage === 'Partially received')
  if (open.length) return open.length < stages.length || stages.includes('Partially received') || lines.some((line) => (line.received ?? 0) > 0) ? 'Partially received' : 'Ordered'
  return stages.every((stage) => stage === 'Received') ? 'Received' : 'Closed'
}

/** An RFQ's status from its parts: waiting for a quote first, then quoted, then a vendor chosen; else closed. */
export function rfqStatusOf(lines: readonly RegisterLine[]): RfqStatus {
  const stages = new Set(lines.map((line) => line.stage))
  if (stages.has('Awaiting quote')) return 'Awaiting quote'
  if (stages.has('Quoted') || stages.has('Not chosen')) return 'Quoted'
  return stages.has('Chosen') ? 'Chosen' : 'Closed'
}

/** One vendor's RFQ line on a part: how far its quotation went. */
function rfqStage(flow: VendorFlow, code: string) {
  if (flow.orderSentAt) return flow.winningVendorCode === code ? 'Ordered' : 'Closed'
  if (flow.winningVendorCode === code) return 'Chosen'
  if (flow.winningVendorCode) return 'Not chosen'
  return flow.quotes?.some((quote) => quote.vendorCode === code && String(quote.price ?? '').trim()) ? 'Quoted' : 'Awaiting quote'
}

const byDate = (a: RegisterDoc, b: RegisterDoc) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || String(b.poNumber ?? '').localeCompare(String(a.poNumber ?? '')) || a.vendorName.localeCompare(b.vendorName)

/**
 * Every MFG purchase order and RFQ on the published batches (Active, On hold, Completed), newest first. A
 * cancelled PO or withdrawn RFQ is its own document; earlier orders closed for other reasons stay with their PO.
 * A line is open only while the batch is on the board (Active or On hold) and the work can still be cancelled.
 */
export function vendorRegister(state: WorkflowState, now = new Date()): Register {
  const today = istDay(now)
  const vendorName = (code: string) => String(state.vendors.find((vendor) => vendor.code === code)?.name ?? code)
  const pos = new Map<string, RegisterDoc>(), rfqs = new Map<string, RegisterDoc>()
  const orders = new Map(state.machines.filter(isPublished).map((order) => [order.code, order]))
  const batches = new Map<string, RegisterBatch>()
  const batchOf = (order: MachineRecord) => {
    let batch = batches.get(order.code)
    if (!batch) { const summary = batchSummary(state, order); batch = { code: order.code, name: order.name, firstSerial: summary.firstSerial, status: order.status }; batches.set(order.code, batch) }
    return batch
  }
  /** Adds the line to its document; an RFQ is dated by the first time any of its parts went to the vendor. */
  const add = (map: Map<string, RegisterDoc>, id: string, doc: () => Omit<RegisterDoc, 'lines' | 'status'>, line: RegisterLine, sentAt?: string) => {
    const existing = map.get(id)
    const date = day(sentAt)
    if (existing) {
      existing.lines.push(line)
      if (date && (!existing.date || date < existing.date)) existing.date = date
    } else map.set(id, { ...doc(), ...(date ? { date } : {}), status: 'Ordered', lines: [line] })
  }
  const parts = state.parts.filter((part) => part.kind === 'MFG' && orders.has(part.machineCode)).sort((a, b) => a.partNo.localeCompare(b.partNo))
  for (const part of parts) {
    const order = orders.get(part.machineCode)!
    const open = onBoard(order)
    const batch = batchOf(order)
    const base = { id: part.id, revision: part.revision ?? 0, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName }
    const poDoc = (flow: VendorFlow) => () => ({ id: poId(order.code, flow), kind: 'PO' as const, scope: 'mfg' as const, batch, vendorCode: flow.winningVendorCode!, vendorName: vendorName(flow.winningVendorCode!), ...(flow.poNumber ? { poNumber: flow.poNumber } : {}), date: flow.orderDate || day(flow.orderSentAt) })
    const rfqDoc = (code: string) => () => ({ id: `rfq:${order.code}:${code}`, kind: 'RFQ' as const, scope: 'mfg' as const, batch, vendorCode: code, vendorName: vendorName(code) })
    const priceOf = (flow: VendorFlow, code?: string) => flow.quotes?.find((quote) => quote.vendorCode === code)?.price || undefined

    // Earlier orders: a cancellation is its own document; other closed orders stay with their PO and RFQs.
    for (const archived of vendorHistoryOf(part)) {
      const flow = archived.flow
      const cancellation = archived.cancellation
      if (cancellation && cancellation.kind !== 'Winner') {
        const quantity = cancellation.pendingQty ?? flow.orderQty ?? requiredPieces(part)
        const kind: RegisterKind = cancellation.kind === 'PO' ? 'PO' : 'RFQ'
        const map = kind === 'PO' ? pos : rfqs
        add(map, `cancel:${cancellation.id}`, () => ({
          id: `cancel:${cancellation.id}`, kind, scope: 'mfg', batch, vendorCode: cancellation.vendorCode, vendorName: vendorName(cancellation.vendorCode),
          ...(kind === 'PO' && flow.poNumber ? { poNumber: flow.poNumber } : {}),
          date: kind === 'PO' ? flow.orderDate || day(flow.orderSentAt) : day(flow.rfqSentTo?.[cancellation.vendorCode]),
          cancellation: cancelled(cancellation, archived.archivedAt),
        }), { ...base, quantity, stage: kind === 'PO' ? 'Cancelled' : 'Withdrawn', open: false, ...(priceOf(flow, cancellation.vendorCode) ? { price: priceOf(flow, cancellation.vendorCode) } : {}) })
        if (kind === 'RFQ') continue
      }
      if (flow.orderSentAt && flow.winningVendorCode && !cancellation) {
        add(pos, poId(order.code, flow), poDoc(flow), { ...base, quantity: flow.orderQty ?? requiredPieces(part), received: receivedPieces(part, flow), stage: flow.deliveryStatus === 'Received' ? 'Received' : 'Closed', open: false, ...(priceOf(flow, flow.winningVendorCode) ? { price: priceOf(flow, flow.winningVendorCode) } : {}) })
      }
      for (const code of Object.keys(flow.rfqSentTo ?? {})) {
        add(rfqs, `rfq:${order.code}:${code}`, rfqDoc(code), { ...base, quantity: flow.orderQty ?? requiredPieces(part), stage: 'Closed', open: false, ...(priceOf(flow, code) ? { price: priceOf(flow, code) } : {}) }, flow.rfqSentTo?.[code])
      }
    }

    // Purchase orders split off the live flow (partial ordering): each is a line of its own PO; the RFQ stays with the live flow.
    for (const portion of portionsOf(part)) {
      if (!portion.orderSentAt || !portion.winningVendorCode) continue
      const stage = deliveryStage(portion, today)
      const due = effectiveDue(portion)
      add(pos, poId(order.code, portion), poDoc(portion), {
        ...base, quantity: flowQty(part, portion), received: receivedPieces(part, portion), stage, ...(due ? { due } : {}), ...(priceOf(portion, portion.winningVendorCode) ? { price: priceOf(portion, portion.winningVendorCode) } : {}),
        open: open && cancelKindOf(portion, portion.winningVendorCode) === 'PO', ...(portion.cancelRequest ? { request: request(portion.cancelRequest) } : {}),
      })
    }
    const flow = vendorFlowOf(part)
    if (!flow) continue
    const quantity = orderQuantity(part)
    if (flow.orderSentAt && flow.winningVendorCode) {
      const stage = deliveryStage(flow, today)
      const due = effectiveDue(flow)
      add(pos, poId(order.code, flow), poDoc(flow), {
        ...base, quantity, received: receivedPieces(part, flow), stage, ...(due ? { due } : {}), ...(priceOf(flow, flow.winningVendorCode) ? { price: priceOf(flow, flow.winningVendorCode) } : {}),
        open: open && cancelKindOf(flow, flow.winningVendorCode) === 'PO', ...(flow.cancelRequest ? { request: request(flow.cancelRequest) } : {}),
      })
    }
    const requests = openRfqRequests(flow, flow.rfqCancelRequests)
    for (const code of Object.keys(flow.rfqSentTo ?? {})) {
      const stage = rfqStage(flow, code)
      add(rfqs, `rfq:${order.code}:${code}`, rfqDoc(code), {
        ...base, quantity, stage, ...(priceOf(flow, code) ? { price: priceOf(flow, code) } : {}),
        open: open && cancelKindOf(flow, code) === 'RFQ', ...(requests?.[code] ? { request: request(requests[code]) } : {}),
      }, flow.rfqSentTo?.[code])
    }
  }
  return { pos: finishDocs(pos, 'PO'), rfqs: finishDocs(rfqs, 'RFQ') }
}

export const poId = (machineCode: string, flow: VendorFlow) => `po:${machineCode}:${flow.winningVendorCode}:${flow.poNumber ?? flow.orderSentAt}`

function cancelled(cancellation: Cancellation, at: string): RegisterCancellation {
  return { by: cancellation.by, at, reason: cancellation.reason, ...(cancellation.note ? { note: cancellation.note } : {}), ...(cancellation.email ? { email: cancellation.email } : {}) }
}

/** Sets each document's status and its due day (the latest of its parts); newest first. */
export function finishDocs(map: Map<string, RegisterDoc>, kind: RegisterKind): RegisterDoc[] {
  return [...map.values()].map((doc) => {
    const status = doc.cancellation ? (kind === 'PO' ? 'Cancelled' : 'Withdrawn') : kind === 'PO' ? poStatusOf(doc.lines) : rfqStatusOf(doc.lines)
    const due = doc.lines.map((line) => line.due).filter(Boolean).sort().pop()
    return { ...doc, status, ...(due ? { due } : {}) }
  }).sort(byDate)
}
