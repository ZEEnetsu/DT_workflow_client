import { declineCancelRequests, type EmailPreview } from '../../lib/vendor-orders-api'

/**
 * The PO and RFQ registers (server vendor-register.ts and std-cancel.ts): every purchase order and RFQ, one document
 * per row with its parts. MFG for PPC and the Director, STD for Purchase Major.
 */
export type RegisterKind = 'PO' | 'RFQ'
export type RegisterScope = 'mfg' | 'std'
export type PoStatus = 'Ordered' | 'Partially received' | 'Delayed' | 'Received' | 'Closed' | 'Cancelled'
export type RfqStatus = 'Awaiting quote' | 'Quoted' | 'Chosen' | 'Closed' | 'Withdrawn'
export const OPEN_PO: readonly string[] = ['Ordered', 'Partially received', 'Delayed']
export const OPEN_RFQ: readonly string[] = ['Awaiting quote', 'Quoted', 'Chosen']

export interface RegisterRequest { id?: string; at: string; by: string; reason: string }
export interface RegisterLine {
  id: string; revision: number
  partNo: string; partName: string; assemblyName?: string
  modelNo?: string; description?: string
  quantity: number; received?: number
  stage: string; due?: string; price?: string
  /** Can be cancelled, withdrawn or asked about now. */
  open: boolean
  request?: RegisterRequest
}
export interface RegisterDoc {
  id: string; kind: RegisterKind; scope: RegisterScope
  batch: { code: string; name: string; firstSerial: string; status: string }
  vendorCode: string; vendorName: string
  poNumber?: string; offSystem?: boolean
  date?: string; due?: string
  status: PoStatus | RfqStatus
  lines: RegisterLine[]
  cancellation?: { by: string; at: string; reason: string; note?: string; email?: { dispatchId: string; status: string } }
  pendingEmail?: { dispatchId: string; kind: RegisterKind; status: 'sending' | 'uncertain'; mailbox?: string }
}
export interface Register { pos: RegisterDoc[]; rfqs: RegisterDoc[] }
export interface NoticeOutcome { status: string; error?: string; to?: string; dispatchId?: string }

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Request failed (${response.status}).`)
  return value as T
}

/** An MFG purchase order names its PO number, so a part ordered in portions cancels only this one (partial ordering). */
const poOf = (doc: RegisterDoc) => doc.scope === 'mfg' && doc.kind === 'PO' && doc.poNumber ? { poNumber: doc.poNumber } : {}

export const loadRegister = (scope: RegisterScope) => request<Register>(scope === 'std' ? '/std/register' : '/vendor-register')

/** PPC asks the Director to cancel the PO, or withdraw the RFQ, for these parts. */
export const requestCancel = (doc: RegisterDoc, lines: RegisterLine[], reason: string) =>
  request<Register>('/cancel-requests', { machineCode: doc.batch.code, kind: doc.kind, vendorCode: doc.vendorCode, ...poOf(doc), lines: lines.map((line) => ({ partId: line.id, revision: line.revision })), reason })

/** The Director keeps the vendor work PPC asked about for these parts. */
export const declineCancel = (doc: RegisterDoc, lines: RegisterLine[]) => declineCancelRequests(doc.batch.code, { kind: doc.kind, vendorCode: doc.vendorCode, ...poOf(doc), partIds: lines.map((line) => line.id) })

/** The vendor's email for cancelling (or withdrawing) these lines, exactly as it would be sent. */
export function previewCancel(doc: RegisterDoc, lines: RegisterLine[], note?: string): Promise<EmailPreview> {
  if (doc.scope === 'std') return request(`/std/orders/${encodeURIComponent(doc.batch.code)}/cancel-preview`, { kind: doc.kind, vendorCode: doc.vendorCode, lines: lines.map((line) => ({ id: line.id, revision: line.revision })), ...(note ? { note } : {}) })
  return request(`/projects/${encodeURIComponent(doc.batch.code)}/vendor-orders/preview`, { kind: doc.kind, vendorCode: doc.vendorCode, ...poOf(doc), partIds: lines.map((line) => line.id), ...(note ? { note } : {}) })
}

/**
 * Cancels the PO, or withdraws the RFQ, for these lines: the Director's MFG cancellation, or Purchase's own STD one.
 * The outcome says how the vendor's email went ('recorded' for off-system work, which has none).
 */
export async function cancelDoc(doc: RegisterDoc, lines: RegisterLine[], input: { reason?: string; note?: string }): Promise<NoticeOutcome> {
  if (doc.scope === 'std') {
    return request(`/std/orders/${encodeURIComponent(doc.batch.code)}/cancel`, {
      kind: doc.kind, vendorCode: doc.vendorCode, ...(doc.offSystem ? { offSystem: true } : {}), lines: lines.map((line) => ({ id: line.id, revision: line.revision })),
      reason: input.reason ?? '', ...(input.note ? { note: input.note } : {}), requestId: crypto.randomUUID(),
    })
  }
  const result = await request<{ email?: NoticeOutcome }>(`/projects/${encodeURIComponent(doc.batch.code)}/vendor-orders/cancel`, {
    kind: doc.kind, vendorCode: doc.vendorCode, ...poOf(doc), lines: lines.map((line) => ({ partId: line.id, revision: line.revision })),
    ...(input.reason ? { reason: input.reason } : {}), ...(input.note ? { note: input.note } : {}),
  })
  return result.email ?? { status: 'sent' }
}

/** After checking the sending mailbox: the STD notice went out (it then takes effect) or it did not. */
export const settleStdNotice = (dispatchId: string, delivery: 'sent' | 'not-sent') =>
  request<{ status: string }>(`/std/dispatches/${encodeURIComponent(dispatchId)}/reconcile`, { mailboxChecked: true, delivery })
