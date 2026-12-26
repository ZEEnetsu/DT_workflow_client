import type { Cancellation, VendorFlow } from '../domain/types'

/** What the Director cancels: a sent purchase order, a chosen vendor before its order went out, or one vendor's RFQ. */
export type CancelKind = Cancellation['kind']
export type VendorOrderStage = 'RFQ sent' | 'Winner chosen' | 'Ordered' | 'Delayed' | 'Received'
export interface VendorOrderLine {
  partId: string; partNo: string; partName: string; assemblyName: string; quantity: number; revision: number
  stage: VendorOrderStage; due?: string
  /** What may be cancelled on this line now; absent once Received or when the order is not Active. */
  action?: CancelKind
  /** PPC's request for this line: to cancel the PO or chosen vendor, or (an RFQ line) to withdraw the RFQ. */
  cancelRequest?: VendorFlow['cancelRequest']
}
export interface VendorOrderGroup { kind: CancelKind; vendorCode: string; vendorName: string; poNumber?: string; orderDate?: string; lines: VendorOrderLine[] }
export interface CancelledOrder {
  id: string; kind: CancelKind; vendorCode: string; vendorName: string; poNumber?: string; reason: string; note?: string; by: string; at: string
  email?: Cancellation['email']; lines: { partId: string; partNo: string; partName: string; quantity: number }[]
}
/** GET /api/projects/:code/vendor-orders, for the Director's order page. */
export interface VendorOrders {
  machineCode: string; status: 'Draft' | 'Active' | 'On hold' | 'Completed' | 'Deleted'
  orders: VendorOrderGroup[]; chosen: VendorOrderGroup[]; rfqs: VendorOrderGroup[]; cancelled: CancelledOrder[]
}
export interface NoticeResult { dispatchId: string; status: string; to?: string; sentAt?: string; messageId?: string; error?: string }
export interface EmailPreview { subject: string; html: string; text: string }

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? `Request failed (${response.status}).`)
  return value as T
}
const orderPath = (code: string) => `/projects/${encodeURIComponent(code)}/vendor-orders`

export const vendorOrders = (code: string) => request<VendorOrders>(orderPath(code))
/** The exact email the vendor would get for cancelling these lines (PO and RFQ only). */
export const previewCancellation = (code: string, body: { kind: CancelKind; vendorCode: string; poNumber?: string; partIds: string[]; note?: string }) => request<EmailPreview>(`${orderPath(code)}/preview`, body)
/** Cancels at once; `email` is how the vendor's notice went (absent for a chosen vendor, who is not emailed). */
export const cancelVendorOrder = (code: string, body: { kind: CancelKind; vendorCode: string; poNumber?: string; lines: { partId: string; revision: number }[]; reason?: string; note?: string }) =>
  request<VendorOrders & { email?: NoticeResult }>(`${orderPath(code)}/cancel`, body)
/** `poNumber` names the purchase order when the part has several (partial ordering). */
export const dismissCancelRequest = (code: string, partId: string, poNumber?: string) => request<VendorOrders>(`${orderPath(code)}/requests/${encodeURIComponent(partId)}/dismiss`, poNumber ? { poNumber } : {})
/** Declines PPC's request for these parts: a PO or chosen vendor's comes off the part, an RFQ's off that vendor. */
export const declineCancelRequests = (code: string, body: { kind: CancelKind; vendorCode: string; poNumber?: string; partIds: string[] }) => request<VendorOrders>(`${orderPath(code)}/requests/dismiss`, body)
export const retryCancellationEmail = (dispatchId: string) => request<NoticeResult>(`/cancellations/dispatches/${encodeURIComponent(dispatchId)}/retry`, {})
/** After checking the sending mailbox: the uncertain email went out, or it did not and may be retried. */
export const reconcileCancellationEmail = (dispatchId: string, outcome: 'sent' | 'not-sent') => request<NoticeResult>(`/cancellations/dispatches/${encodeURIComponent(dispatchId)}/reconcile`, { outcome })
