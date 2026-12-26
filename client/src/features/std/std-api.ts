export interface StdPart { id: string; modelCode: string; partNo: string; assemblyName: string; category: string; description: string; modelNo: string; make: string; shortForm?: string; remarks?: string }
/**
 * A vendor's quotation. Its lead time: `dispatchDays`, what the vendor quotes (days from our PO to its dispatch), and
 * `transitDays`, our own allowance from its dispatch to arrival here. `expectedAt` is an older quote's delivery day,
 * '' on quotes with days.
 */
export interface StdQuote { vendorCode: string; price: string; expectedAt: string; dispatchDays?: number; transitDays?: number; reference?: string }
export interface StdExternalVendor { code: string; orderCode: string; name: string; email?: string; phone?: string; note?: string; transitDays?: number; revision: number; external: true }
export interface StdReceipt { id: string; quantity: number; receivedAt: string; actor: string }
/** Pieces the vendor dispatched, noted while following up the PO. */
export interface StdShipment { id: string; quantity: number; dispatchedAt: string; reference?: string; actor: string; at: string }
export interface StdPoTerms { paymentTerms?: string; freight?: string; delivery?: string; warranty?: string; packingAndForwarding?: string }
export type StdPoTermsByVendor = Record<string, StdPoTerms>
/** An RFQ email's one optional remark, quoted as written. */
export interface StdRfqTerms { remarks?: string }
export type StdRfqTermsByVendor = Record<string, StdRfqTerms>
export interface StdLine {
  id: string; catalogId: string; orderCode: string; reqQtyPerMachine: number; inStock: number; orderQty: number; revision: number
  approvedBy?: string; approvedAt?: string; approvalSource?: 'workbook' | 'electrical'; assigneeId?: string; assigneeName?: string; purchaseRoute?: 'major' | 'minor'; routedAt?: string
  sourcing?: 'RFQ' | 'Direct'; rfqVendorCodes?: string[]; rfqSentTo?: Record<string, string>; rfqSource?: Record<string, 'manual'>; quotes?: StdQuote[]; chosenVendorCode?: string
  poNumber?: string; poSentAt?: string; poSource?: 'manual'; manualPoId?: string; expectedAt?: string; revisedExpectedAt?: string; receipts?: StdReceipt[]; receivedQty: number; cancelledAt?: string
  /** Fixed with the PO: the vendor's dispatch day and our transit days; `expectedAt` is then the arrival day. */
  dispatchDueAt?: string; transitDays?: number; shipments?: StdShipment[]
  sentUnitPrice?: string
  /**
   * Partial ordering: `poQty` is the next PO's quantity (absent: all of `orderQty`); `splitOf` marks a line holding what
   * was still to order when an earlier line of the part went on a PO for less.
   */
  poQty?: number; splitOf?: string
  part: StdPart
}
export interface StdOrder { code: string; name: string; status: string; machineCount: number; serials?: number[]; imported?: boolean }
export interface MinorLine {
  id: string; orderCode: string; machineName: string; orderStatus: string; orderQty: number; receivedQty: number; revision: number
  approvedAt?: string; poSentAt?: string; routedAt?: string
  part: Pick<StdPart, 'partNo' | 'description' | 'modelNo' | 'make'>
}
export interface StdView { order: StdOrder; lines: StdLine[]; vendors: ({ code: string; name: string; email: string; external?: false; /** The vendor's type includes Hardware: only these are offered for STD parts. */ hardware?: boolean; /** Days from its dispatch to arrival here, from the vendor profile. */ transitDays?: number } | StdExternalVendor)[]; dispatches: { id: string; lineId: string; lineIds?: string[]; kind: 'RFQ' | 'ORDER' | 'CANCEL' | 'WITHDRAW'; vendorCode: string; vendorName?: string; status: string; error?: string; poNumber?: string; senderMailbox?: string; poTerms?: StdPoTerms; rfqTerms?: StdRfqTerms }[]; events: { id: string; partId: string; reason?: string; at: string; actor: string; changes: { field: string; before: unknown; after: unknown }[] }[] }
export type StdOverviewLine = Pick<StdLine, 'id' | 'part' | 'reqQtyPerMachine' | 'inStock' | 'orderQty' | 'poQty' | 'splitOf' | 'approvedBy' | 'approvedAt' | 'assigneeId' | 'assigneeName' | 'purchaseRoute' | 'chosenVendorCode' | 'poSentAt' | 'poNumber' | 'poSource' | 'expectedAt' | 'revisedExpectedAt' | 'receivedQty' | 'dispatchDueAt' | 'transitDays'> & { receipts: Pick<StdReceipt, 'quantity' | 'receivedAt'>[]; shipments?: Pick<StdShipment, 'quantity' | 'dispatchedAt'>[]; vendorName?: string; readyForPo?: boolean
  /** What the chosen vendor's PO still waits for, recorded on Get quotation: its lead time or its price. */
  needs?: 'lead' | 'price'; canAct: boolean }
export interface StdMajorOverview { order: StdOrder; lines: StdOverviewLine[] }

/** Old STD dispatches predate the Purchase mailbox; their uncertain sends belong to PPC. */
export const stdReviewMailbox = (dispatch: StdView['dispatches'][number]) => dispatch.senderMailbox ?? 'the previous PPC mailbox'
/** A problem in an uploaded STD tab: `cell` (e.g. D57), the value found there and the row's part locate it. */
export interface StdImportIssue {
  row: number; column: string; message: string
  kind?: 'sheet' | 'header' | 'row'; cell?: string; value?: string; expected?: string; partNo?: string; description?: string
}
export interface StdImportPreview { id: string | null; layout?: string; issues: StdImportIssue[]; rows: { row: number; partNo: string; assemblyName: string; shortForm: string; remarks: string; description: string; reqQtyPerMachine: number; inStock: number; orderQty: number; action: 'add' | 'update'; approvalPreview?: string }[] }

async function checked(response: Response) {
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error ?? `Request failed (${response.status}).`)
  return body
}
export const listStdOrders = async (): Promise<{ orders: StdOrder[] }> => checked(await fetch('/api/std/orders', { credentials: 'same-origin' }))
export const getStdOrder = async (code: string): Promise<StdView> => checked(await fetch(`/api/std/orders/${encodeURIComponent(code)}`, { credentials: 'same-origin' }))
export const getStdMajorOverview = async (code: string): Promise<StdMajorOverview> => checked(await fetch(`/api/std/orders/${encodeURIComponent(code)}/major-overview`, { credentials: 'same-origin' }))
export const purchaseAccounts = async (): Promise<{ accounts: { id: string; name: string; loginId: string; purchaseRoute: 'major' | 'minor' }[] }> => checked(await fetch('/api/std/purchase-accounts', { credentials: 'same-origin' }))
export const minorLines = async (): Promise<{ lines: MinorLine[] }> => checked(await fetch('/api/std/minor/lines', { credentials: 'same-origin' }))
export async function previewStdImport(code: string, file: File): Promise<StdImportPreview> {
  const form = new FormData(); form.append('file', file)
  return checked(await fetch(`/api/std/orders/${encodeURIComponent(code)}/imports/preview`, { method: 'POST', credentials: 'same-origin', body: form }))
}
export const commitStdImport = async (id: string) => checked(await fetch(`/api/std/imports/${encodeURIComponent(id)}/commit`, { method: 'POST', credentials: 'same-origin' }))
export const stdAction = async (path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body: unknown) => {
  const result = await checked(await fetch(`/api/std/${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
  if (!path.includes('/reconcile') && (result.status === 'failed' || result.status === 'uncertain')) throw new Error(result.error ?? `Vendor email ${result.status}.`)
  return result
}
export interface StdMailBatchResult { results: { vendorCode: string; lineIds: string[]; status: string; poNumber?: string; error?: string }[]; mode: string }
export const sendStdMail = (code: string, kind: 'RFQ' | 'ORDER', rows: { id: string; revision: number }[], termsByVendor?: StdPoTermsByVendor | StdRfqTermsByVendor): Promise<StdMailBatchResult> =>
  stdAction(`orders/${encodeURIComponent(code)}/mail/batch`, 'POST', { kind, rows, requestId: crypto.randomUUID(), ...(kind === 'ORDER' ? { poTermsByVendor: termsByVendor } : { rfqTermsByVendor: termsByVendor }) })
export const localDateTime = (iso?: string) => iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(' ', 'T') : ''
export const showDateTime = (iso?: string) => iso ? /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00+05:30`)) : new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso)) : '—'
