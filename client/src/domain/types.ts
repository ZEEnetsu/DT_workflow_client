import type { VendorCategory, VendorMachine } from './vendor-fields'

export type Role = 'Designer' | 'PPC'
export type PartKind = 'MFG' | 'STD'
export type Priority = 'Urgent' | 'High' | 'Normal'
export type Route = 'Unassigned' | 'In-house' | 'Vendor'
export type MaterialStatus = 'Needed' | 'Ordered' | 'Received'
export type DeliveryStatus = 'Not ordered' | 'Ordered' | 'In transit' | 'Delayed' | 'Delivered'
export type MachineStatus = 'Active' | 'Completed'

export interface Machine {
  code: string
  name: string
  status: MachineStatus
}

export interface Attachment {
  id: string
  name: string
  /** IMAGE is the part preview picture (PNG or JPEG). */
  type: 'PDF' | 'STEP' | 'IMAGE'
  attachedAt: string
  /** Google Drive (or preview store) copy, so the file is uploaded only once. */
  driveFileId?: string
  /** Picture content hash; re-importing the same picture leaves the preview unchanged. */
  sha256?: string
}

export interface Quote {
  vendorCode: string
  price: string
  expectedDate: string
}

export interface VendorFlow {
  /** 'Direct' orders one vendor at an agreed price without RFQs; absent means quotations (RFQ). */
  sourcing?: 'RFQ' | 'Direct'
  selectedVendorCodes: string[]
  rfqSubject: string
  rfqBody: string
  /** First RFQ send; `rfqSentTo` records each vendor's own send. */
  rfqSentAt?: string
  rfqSentTo?: Record<string, string>
  quotes: Quote[]
  winningVendorCode?: string
  /** Set by the server when the winner changes; drives the "order not sent" reminder. */
  winnerChosenAt?: string
  orderSentAt?: string
  poNumber?: string
  orderDate: string
  deliveryStatus: DeliveryStatus
  /** Server-owned: pieces this order covers when it is not the full required quantity (a re-order). */
  orderQty?: number
  /** Server-owned: set on a fresh order for pieces Quality rejected. */
  reorder?: { lotIds: string[]; startedAt: string; startedBy: string }
}

export interface MaterialFlow {
  supplier: string
  price: string
  orderDate: string
  expectedDate: string
  status: MaterialStatus
  assignedMachinist: string
}

export interface PpcFlow {
  route: Route
  vendor?: VendorFlow
  material?: MaterialFlow
  /** Server-owned: earlier orders closed by a re-order, kept for history. */
  vendorHistory?: ArchivedOrder[]
}

export interface ArchivedOrder {
  flow: VendorFlow
  archivedAt: string
  archivedBy: string
  reason: 'Quality reject' | 'Shortfall'
}

export type DefectCategory = 'Dimension' | 'Surface finish' | 'Hardening' | 'Material' | 'Damage' | 'Missing feature' | 'Other'
export type LotSource = 'Delivery' | 'Replacement' | 'Rework return' | 'Assembly issue'
export type ReturnStatus = 'At vendor' | 'In transit' | 'Delayed' | 'Delivered'

/** Why pieces were sent to rework or rejected; photos are IMAGE attachments. */
export interface Finding {
  defects: DefectCategory[]
  remark: string
  photos: Attachment[]
}

/** Quality's split of one lot; the counts add up to the lot's quantity. */
export interface Verdict {
  counts: { ok: number; rework: number; reject: number }
  /** Present exactly when that count is above zero. */
  findings: { rework?: Finding; reject?: Finding }
  at: string
  by: string
  byId: string
  drawingId?: string
}

/** Pieces that reached Quality together: a delivery, a replacement, a rework return or an assembly issue. */
export interface InspectionLot {
  id: string
  round: number
  source: LotSource
  qty: number
  vendorCode?: string
  poNumber?: string
  orderRef?: string
  reworkId?: string
  issueId?: string
  deliveredAt: string
  deliveredBy: string
  verdict?: Verdict
  /** PPC confirmed the verdict, or it needed no confirmation (every piece OK). */
  finalizedAt?: string
  finalizedBy?: string
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
}

export interface ReworkBatch {
  id: string
  lotId: string
  qty: number
  vendorCode?: string
  poNumber?: string
  status: ReturnStatus
  statusAt: string
  returnLotId?: string
  confirmedAt: string
  confirmedBy: string
}

export interface AssemblyIssue {
  id: string
  pieces: number
  remark: string
  raisedAt: string
  raisedBy: string
  lotId: string
  resolvedAt?: string
}

/** Where every required piece of a part stands; computed by the server. */
export interface PieceLedger {
  required: number
  ok: number
  awaiting: number
  reworkToConfirm: number
  rejectToConfirm: number
  atVendor: number
  reordered: number
  originalPending: number
  shortfall: number
}

export interface PartQuality {
  /** Concurrency token for quality actions; separate from the PPC sheet's part revision. */
  revision: number
  lots: InspectionLot[]
  reworks: ReworkBatch[]
  issues: AssemblyIssue[]
  reorderBacklog?: { qty: number; lotIds: string[] }
  ledger?: PieceLedger
}

export interface Part {
  id: string
  revision?: number
  machineCode: string
  kind: PartKind
  partNo: string
  partName: string
  assemblyName: string
  priority: Priority
  quantity: number
  material: string
  hardening: string
  surfaceTreatment: string
  drawnBy: string
  drawing?: Attachment
  step?: Attachment
  /** Part picture, normally imported with the workbook row (the SolidWorks thumbnail). */
  preview?: Attachment
  ppc: PpcFlow
  /** Inspection lots and verdicts; server-owned. */
  quality?: PartQuality
}

export interface Vendor {
  code: string
  revision?: number
  name: string
  email: string
  phone: string
  gstNumber: string
  city: string
  address: string
  // Supplier register attributes; absent on vendors saved before they existed.
  categories?: VendorCategory[]
  contactPerson?: string
  alternatePhone?: string
  /** 1 = most preferred. */
  preferenceRank?: number | null
  /** How many of each machine the vendor runs; machines it lacks are absent. */
  machines?: Partial<Record<VendorMachine, number>>
  /** 1–10, higher is better. */
  qualityRating?: number | null
  /** On-time delivery, 1–10, higher is better. */
  deliveryRating?: number | null
  areaOfWork?: string
  remarks?: string
  /** Deleted vendors stay listed so names and history still resolve; they cannot be chosen again. */
  deletedAt?: string
  deletedBy?: string
}

/** A person PPC can assign in-house work to. Removed machinists keep their existing assignments. */
export interface Machinist {
  id: string
  employeeId: string
  name: string
  addedAt: string
  addedBy: string
  removedAt?: string
  removedBy?: string
}

export interface Change {
  field: string
  before: string
  after: string
  /** Distinguishes an actual blank from a literal dash in the saved value. */
  beforeEmpty?: boolean
  /** Cell-specific reason that overrides the batch reason. */
  note?: string
  /** Side effect of a planning choice (switching to a direct order keeps one vendor); needs no reason. */
  planned?: boolean
}

/** Who wrote a history entry: a sheet role, another workspace, or the system. */
export type AuditRole = Role | 'System' | 'Director' | 'Admin' | 'Quality' | 'Assembly'

export interface AuditEvent {
  id: string
  /** Events saved together by one sheet save share a batch. */
  batchId?: string
  partId: string
  actor: string
  role: AuditRole
  at: string
  /** Empty when every change was a first-time entry. */
  reason: string
  changes: Change[]
}

export interface EmailLog {
  id: string
  partId?: string
  partIds?: string[]
  poNumber?: string
  vendorCode: string
  kind: 'RFQ' | 'ORDER'
  subject: string
  body: string
  attachmentNames: string[]
  actor: string
  at: string
  /** Address the message went to (a test inbox when the server redirects). */
  to?: string
  messageId?: string
  links?: { label: string; url: string }[]
  /** google: delivered by Gmail · preview: saved on the server · sample: seeded demo record */
  mode?: 'google' | 'preview' | 'simulated' | 'sample'
  /** Newer records keep what the email said as data; older ones only have the text body. */
  machineCode?: string
  vendorName?: string
  lines?: EmailLine[]
  orderTotal?: number
  /** Set when a test switch sent the message to another inbox instead of the vendor. */
  redirectedTo?: string
}

/** One part in an RFQ or purchase order email. Prices and dates are only on purchase orders. */
export interface EmailLine {
  partId?: string
  partNo: string
  partName: string
  assemblyName?: string
  quantity: number
  price?: string
  expectedDate?: string
}

export interface AppState {
  version: 3
  selectedMachineCode: string
  machines: Machine[]
  vendors: Vendor[]
  importedFiles: Record<string, Partial<Record<PartKind, string>>>
  parts: Part[]
  audit: AuditEvent[]
  emails: EmailLog[]
  /** The machinist roster; sent to PPC only. */
  machinists?: Machinist[]
  /** PPC accounts receive only drawing-ready parts; this counts the MFG parts per machine still waiting for a drawing. */
  awaitingDrawings?: Record<string, number>
}

export interface DemoUser {
  name: string
  role: Role
  initials: string
}

/** One vendor's outcome from the mail server. */
export interface MailSendResult {
  vendorCode: string
  to: string
  ok: boolean
  sentAt: string
  subject: string
  text: string
  messageId?: string
  /** Drive emailed the vendor an invitation because the address has no Google account. */
  invited?: boolean
  error?: string
}

/** Mail server reply for an RFQ or order send (see server/src/mail/service.ts). */
export interface MailResponse {
  mode: 'google' | 'preview' | 'simulated'
  redirectedTo?: string | null
  links: { drawing: { fileId: string; url: string }; step?: { fileId: string; url: string } }
  results: MailSendResult[]
  /** Set for purchase orders: the sequential PO number (PO-26-00001). */
  poNumber?: string
}

export interface BatchMailResult extends MailSendResult {
  dispatchId: string
  partIds: string[]
  poNumber?: string
  status: string
}

export interface BatchMailResponse {
  requestId: string
  mode: 'google' | 'preview' | 'simulated'
  redirectedTo?: string
  results: BatchMailResult[]
  skippedPartIds: string[]
  skippedParts: { id: string; partNo: string }[]
}

// Quality board (GET /api/quality/board): what Quality may see of a part. No PO, price, quotes, emails or machinist.

/** A stored file as Quality sees it: no Drive id, hash or URL. */
export type AttachmentRef = Pick<Attachment, 'id' | 'name' | 'type' | 'attachedAt'>

/** Server-derived; the first match wins in this order: To inspect, Awaiting PPC, In rework, Re-ordered, Approved, Locked, Partial. */
export type QualityPartStatus = 'Locked' | 'To inspect' | 'Awaiting PPC' | 'In rework' | 'Re-ordered' | 'Approved' | 'Partial'

/** Why a part cannot be inspected yet; only on Locked parts. */
export interface QualityLock {
  kind: 'not-ordered' | 'awaiting-delivery' | 'in-house'
  label: string
}

export interface QualityFindingView {
  defects: DefectCategory[]
  remark: string
  photos: AttachmentRef[]
}

export interface QualityVerdictView {
  counts: { ok: number; rework: number; reject: number }
  findings: { rework?: QualityFindingView; reject?: QualityFindingView }
  at: string
  by: string
}

/** A live lot; voided lots are left out. */
export interface QualityBoardLot {
  id: string
  round: number
  source: LotSource
  qty: number
  deliveredAt: string
  vendorName?: string
  verdict?: QualityVerdictView
  finalizedAt?: string
  issueRemark?: string
  drawingRevised?: boolean
}

export interface QualityBoardPart {
  id: string
  machineCode: string
  partNo: string
  assemblyCode: string
  assemblyName: string
  partName: string
  quantity: number
  priority: Priority
  material: string
  hardening: string
  surfaceTreatment: string
  preview?: AttachmentRef
  drawing?: AttachmentRef
  vendorName?: string
  qualityRevision: number
  status: QualityPartStatus
  lock?: QualityLock
  ledger: PieceLedger
  lots: QualityBoardLot[]
}

export interface QualityBoard {
  /** Active machines only. */
  machines: { code: string; name: string }[]
  /** MFG parts with a drawing, sorted by machine, assembly and part number. */
  parts: QualityBoardPart[]
  defects: DefectCategory[]
}

export interface VerdictFindingInput {
  defects: DefectCategory[]
  remark: string
  /** Photos of an earlier verdict to keep; the rest are removed. */
  keepPhotoIds?: string[]
}

/** The `payload` field of POST /api/quality/parts/:partId/lots/:lotId/verdict. */
export interface VerdictPayload {
  qualityRevision: number
  counts: { ok: number; rework: number; reject: number }
  findings: { rework?: VerdictFindingInput; reject?: VerdictFindingInput }
  /** Required when changing an existing verdict. */
  reason?: string
}
