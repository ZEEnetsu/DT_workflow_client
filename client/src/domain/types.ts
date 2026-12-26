import type { VendorCategory, VendorMachine } from './vendor-fields'

export type Role = 'Designer' | 'PPC'
export type PartKind = 'MFG' | 'STD'
export type Priority = 'Urgent' | 'High' | 'Normal'
export type Route = 'Unassigned' | 'In-house' | 'Vendor'
export type MaterialStatus = 'Needed' | 'Ordered' | 'Received'
/** Ordered is set when the purchase order is sent; PPC marks Received. Delayed is derived (domain/receiving.ts). */
export type DeliveryStatus = 'Not ordered' | 'Ordered' | 'Partially received' | 'Received'
export type MachineStatus = 'Active' | 'On hold' | 'Completed'

/**
 * An order of a model (`code` 5069, 5069-2…) as a batch of machines (3-BPM5069 – 5-BPM5069). `company`, or `internal`
 * for an order built for Denso Tech's own use, is the only client detail other teams see. The Designer's model list
 * carries code, name and status only.
 */
export interface Machine {
  code: string
  name: string
  status: MachineStatus
  modelCode?: string
  orderNo?: number
  firstSerial?: string
  /** Every machine of the batch, in serial order. */
  serialNames?: string[]
  machineCount?: number
  /** Published (or created) at: the newest batches lead every picker. */
  since?: string
  company?: string
  internal?: boolean
  /** On hold: since when and why. Its parts are read-only until the Director resumes it. */
  hold?: { since: string; reason: string }
}
/** One batch as every picker lists it: an order and its machines. */
export type Batch = Machine

export interface Attachment {
  id: string
  name: string
  /** IMAGE is the part preview picture (PNG or JPEG). */
  type: 'PDF' | 'STEP' | 'DXF' | 'IMAGE'
  attachedAt: string
  /** Google Drive (or preview store) copy, so the file is uploaded only once. */
  driveFileId?: string
  /** Picture content hash; re-importing the same picture leaves the preview unchanged. */
  sha256?: string
  /** Original upload and the one stored version; PDF optimization may leave both equal. */
  originalBytes?: number
  storedBytes?: number
  /** A PDF drawing's revision number; absent means Rev 0. */
  rev?: number
}

/** How far an order took a part, so its drawing only changes through an approved revision. */
export type RevisionStage = 'RFQ sent' | 'Vendor chosen' | 'PO sent' | 'Partially received' | 'Received' | 'Pieces received' | 'In machining' | 'Machined'
/** A drawing (and its CAD files) an approved revision replaced. */
export interface DrawingVersion { rev: number; drawing: Attachment; step?: Attachment; dxf?: Attachment; replacedAt: string; requestedBy: string; approvedBy: string; reason: string }
/** The Designer's revision waiting for the Director; the current drawing stays in use. */
export interface PendingRevision { rev: number; requestedAt: string; requestedBy: string; reason: string }

export interface Quote {
  vendorCode: string
  price: string
  expectedDate: string
  /** The vendor's own quotation number and date, printed on the purchase order as "Your quotation". */
  reference?: string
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
  /** Server-owned: the India day the purchase order was sent. */
  orderDate: string
  deliveryStatus: DeliveryStatus
  /** Server-owned: the India day PPC marked the order Received; cleared when it moves back. */
  receivedDate?: string
  /** PPC's revised expected day after the vendor warned of a delay; the winning quote keeps the agreed day. */
  revisedDate?: string
  /** Server-owned: pieces this order covers when it is not the full required quantity (a re-order, a split-off order, what is still to order). */
  orderQty?: number
  /** PPC's quantity for the next purchase order when it orders only part of what is still to order, or more (spare). Cleared when sent. */
  poQty?: number
  /** Server-owned: set on a fresh order for pieces Quality rejected. */
  reorder?: { lotIds: string[]; startedAt: string; startedBy: string }
  /** Server-owned: PPC asked the Director to cancel this chosen vendor or open PO; cleared on cancel or dismiss, dropped once Received. */
  cancelRequest?: CancelRequest
  /** Server-owned: PPC asked the Director to withdraw these vendors' open RFQs, by vendor code. */
  rfqCancelRequests?: Record<string, CancelRequest>
  rfqTermsByVendor?: Record<string, { instruction: string; material: import('./vendor-terms').MaterialTerms }>
  poTerms?: { instruction: string; material: import('./vendor-terms').MaterialTerms }
  returnedMaterialQty?: number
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
  /**
   * Server-owned (partial ordering): purchase orders split off the live `vendor` flow, oldest first. Each was sent
   * for its own `orderQty` and is received on its own; `vendor` sources what is still to order, or is the latest order.
   */
  portions?: VendorFlow[]
  material?: MaterialFlow
  /** Order-specific in-house sequence. Blank types exist only in an unsaved sheet draft. */
  operations?: OperationStep[]
  /** Server-owned: earlier orders closed by a re-order or a Director cancellation, kept for history. */
  vendorHistory?: ArchivedOrder[]
}

/** One operation of an in-house route. `id` (op-1, op-2…) is given by the server and stays with the operation while its machine or hours change. */
export interface OperationStep { id?: string; type: '' | 'VMC' | 'Milling M/C' | 'CNC' | 'Lathe' | 'Surface Grinder' | 'Drilling M/C' | 'Welding' | 'Tapping'; hoursPerPiece: string }
/** A physical machine. The Director adds it; PPC's Machine settings choose who runs it (`machinistId`), its setup time and availability. */
export interface ShopMachine { id: string; code: string; type: Exclude<OperationStep['type'], ''>; status: 'Active' | 'Out of service'; revision: number; setupMinutes?: number; workedSeconds?: number; machinistId?: string | null }
export interface MachineJob { machineId?: string; machinistId?: string; status: 'Queued' | 'Running' | 'Paused' | 'Stopped' | 'Finished'; completedPieces: number; actualSeconds: number; progressAtSeconds?: number; startedAt?: string }
/** One operation in PPC's machinist plan for a batch: its place comes from the list order. */
export interface QueueItem { partId: string; stepId: string; pin?: 'top' | 'bottom'; machinistId?: string }
export interface OperationQueue { revision: number; items: QueueItem[] }

export interface ArchivedOrder {
  flow: VendorFlow
  archivedAt: string
  archivedBy: string
  reason: 'Quality reject' | 'Shortfall' | 'Cancelled' | 'Drawing revision'
  cancellation?: Cancellation
  /** The drawing revision that closed this order; the part may then take any route again. */
  closedByRev?: number
}

/**
 * The Director's cancellation of a sent purchase order ('PO'), a chosen vendor before its order went out ('Winner')
 * or one vendor's open RFQ ('RFQ'). `reason` is internal; `note` was added to the vendor's email.
 */
/** PPC's request to cancel vendor work; `id` is shared by the parts asked about together. */
export interface CancelRequest { id?: string; at: string; by: string; byId: string; reason: string }
export interface Cancellation { id: string; kind: 'PO' | 'Winner' | 'RFQ'; vendorCode: string; reason: string; note?: string; by: string; byId: string; pendingQty?: number; email?: { dispatchId: string; status: 'pending' | 'sent' | 'failed' | 'uncertain' } }

export type DefectCategory = 'Dimension' | 'Surface finish' | 'Hardening' | 'Material' | 'Damage' | 'Missing feature' | 'Other'
export type LotSource = 'Delivery' | 'Replacement' | 'In-house machining' | 'Rework return' | 'Assembly issue'
/** PPC marks reworked pieces Received; Delayed is worked out from the day they are due back (receiving.ts reworkStage). */
export type ReturnStatus = 'At vendor' | 'Received'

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
  requestId?: string
  reworkId?: string
  issueId?: string
  deliveredAt: string
  deliveredBy: string
  verdict?: Verdict
  /** PPC confirmed the verdict, or it needed no confirmation (every piece OK). */
  finalizedAt?: string
  finalizedBy?: string
  voidedAt?: string
  supersededAt?: string
  supersededBy?: string
  supersededByStepId?: string
  /** The drawing revision that made these pieces obsolete. */
  supersededByRev?: number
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
  /** The day (YYYY-MM-DD) PPC expects the pieces back; rework confirmed before return dates may lack it. */
  expectedDate?: string
  /** PPC's revised day after the vendor warned of a delay; the expected day stays as agreed. */
  revisedDate?: string
  /** Server-set: the India day PPC marked the pieces Received. */
  receivedDate?: string
  /** Reworked on the shop floor, not at a vendor ('At vendor' then means in machining); `remake` machines rejected pieces again. */
  inHouse?: true
  remake?: true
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
  /** PPC's priority for this batch only; absent means the Designer's `priority` (model.ts partPriority). */
  batchPriority?: Priority
  quantity: number
  material: string
  hardening: string
  surfaceTreatment: string
  drawnBy: string
  drawing?: Attachment
  step?: Attachment
  dxf?: Attachment
  /** Part picture, normally imported with the workbook row (the SolidWorks thumbnail). */
  preview?: Attachment
  ppc: PpcFlow
  /** Inspection lots and verdicts; server-owned. */
  quality?: PartQuality
  /** An order's copy follows this part of its model's parts list (server-owned). */
  designId?: string
  /** Server-owned: how many machines the part's order builds; `quantity` is per machine. */
  units?: number
  /** Designer view, server-owned: an RFQ or purchase order went out, so drawing and CAD changes are locked. */
  sentToVendor?: 'RFQ' | 'PO'
  /** Why this model part's text fields can no longer be edited across its open orders. */
  dataLockReason?: string
  /** Designer view: missing CAD files temporarily unlocked by the production script. */
  lateCadUpload?: ('STEP' | 'DXF')[]
  /** Designer view, server-owned: the furthest stage an order reached, which locks the drawing and CAD files. */
  drawingLock?: RevisionStage
  /** Designer view: where the part is in each open order, while the drawing is locked. */
  drawingStages?: { orderCode: string; stage?: RevisionStage; detail: string }[]
  /** Designer view: the revision waiting for the Director. */
  pendingRevision?: PendingRevision & { id: string }
  /** Designer view: earlier drawings, oldest first. */
  revisions?: DrawingVersion[]
  /** An order's copy, server-owned: this drawing revision sent it back to PPC to be routed again. */
  rerouteRev?: number
}

/** A model the Designer works on: its one parts list reaches every open order (GET /api/workspace). */
export interface ModelSummary {
  code: string
  name: string
  serialPrefix: string
  /** Active while an order of the model is active; On hold while its open orders all wait. */
  status: MachineStatus
  /** Active and held orders the parts list reaches now. */
  openOrders: string[]
}

export interface Vendor {
  code: string
  revision?: number
  /** Server-calculated permission for the current session. */
  canEdit?: boolean
  /** Server-owned origin; older vendors do not have one. */
  createdByRole?: 'director' | 'purchase'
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
  /** Our transit days from the vendor to the plant (e.g. 4 from Pune); pre-fills its STD quotes. */
  transitDays?: number | null
  areaOfWork?: string
  remarks?: string
  /** Deleted vendors stay listed so names and history still resolve; they cannot be chosen again. */
  deletedAt?: string
  deletedBy?: string
}

/**
 * A machinist PPC plans with: an employee with the role Machinist in the Director's directory (`employeeRef`), whose
 * `code` is their EMP Id and whose name and contact come from the record. PPC sets only the skills. Entries without
 * `employeeRef` come from PPC's older list ("Not in directory yet") and keep their MCH code until the Director moves
 * them in. `removedAt` marks one no longer offered, and `inactive` says why; earlier assignments stay.
 */
export interface Machinist {
  id: string
  code: string
  name: string
  skills: OperationStep['type'][]
  phone?: string
  email?: string
  /** The employee record this machinist is; unset on an older entry not in the directory yet. */
  employeeRef?: string
  inactive?: 'Deleted' | 'On hold' | 'Not a machinist'
  /** Older entries only: the ID typed before codes existed, and a login linked before logins belonged to records. */
  employeeId?: string
  accountLoginId?: string
  addedAt: string
  addedBy: string
  revision?: number
  updatedAt?: string
  updatedBy?: string
  removedAt?: string
  removedBy?: string
  restoredAt?: string
  restoredBy?: string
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
  /** RFQ-YY-NNNNN of a request for quotation sent since RFQ numbering began. */
  rfqNumber?: string
  vendorCode: string
  /** CANCEL and WITHDRAW are the Director's cancellation notices: parts and quantities only. REVISION brings a revised drawing to an open RFQ or order. */
  kind: 'RFQ' | 'ORDER' | 'CANCEL' | 'WITHDRAW' | 'REVISION'
  subject: string
  body: string
  attachmentNames: string[]
  /** How many emails in the thread carried the files, when they did not fit in one. */
  attachmentEmails?: number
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
  /** REVISION only: the drawing's revision number. */
  rev?: number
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
  shopMachines?: ShopMachine[]
  machineJobs?: Record<string, MachineJob>
  /** PPC's machinist plan per batch code: operations in working order, pins and machinists. */
  operationQueues?: Record<string, OperationQueue>
  /** PPC accounts receive only drawing-ready parts; this counts the MFG parts per machine still waiting for a drawing. */
  awaitingDrawings?: Record<string, number>
  /** Current PDF replacement count and this PPC account's review state, by order part. */
  drawingReview?: Record<string, { replaceCount: number; needsReview: boolean }>
  /** PPC accounts: earlier drawings and a revision waiting for the Director, by order part. */
  revisions?: Record<string, { past?: DrawingVersion[]; pending?: PendingRevision }>
  /** Designer accounts: published models and their parts lists (parts with machineCode = model code). */
  models?: ModelSummary[]
  designParts?: Part[]
  /** The model the Designer has open; kept by the client. */
  selectedModelCode?: string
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
  error?: string
}

/** Mail server reply for an RFQ or order send (see server/src/mail/service.ts). */
export interface MailResponse {
  mode: 'google' | 'preview' | 'simulated'
  redirectedTo?: string | null
  /** The drawing, STEP and DXF files attached to every email, by the names the vendor sees. */
  attachments: string[]
  results: MailSendResult[]
  /** Set for purchase orders: the sequential PO number (PO-26-00001). */
  poNumber?: string
}

export interface BatchMailResult extends MailSendResult {
  dispatchId: string
  partIds: string[]
  poNumber?: string
  rfqNumber?: string
  status: string
  /** Follow-up emails with files still to go out; the RFQ or order itself was sent. */
  attachmentsPending?: number
}

export interface BatchMailResponse {
  requestId: string
  mode: 'google' | 'preview' | 'simulated'
  redirectedTo?: string
  results: BatchMailResult[]
  skippedPartIds: string[]
  skippedParts: { id: string; partNo: string; reason?: string }[]
}

// Quality board (GET /api/quality/board): what Quality may see of a part. No PO, price, quotes, emails or machinist.

/** A stored file as Quality sees it: no Drive id, hash or URL. */
export type AttachmentRef = Pick<Attachment, 'id' | 'name' | 'type' | 'attachedAt' | 'rev'>

/** Server-derived; the first match wins in this order: To inspect, Awaiting PPC, In rework, Re-ordered, Approved, Locked, Partial. */
export type QualityPartStatus = 'Locked' | 'To inspect' | 'Awaiting PPC' | 'In rework' | 'Re-ordered' | 'Approved' | 'Partial'

/** Why a part cannot be inspected yet; only on Locked parts. */
export interface QualityLock {
  kind: 'not-ordered' | 'awaiting-delivery' | 'in-house'
  label: string
}

/** Where the part's next pieces are before they reach Quality. */
export type IncomingStage = 'Not planned' | 'Needs vendor' | 'RFQ sent' | 'PO to send' | 'Ordered' | 'Delayed' | 'In-house'
export interface QualityIncoming {
  stage: IncomingStage
  /** The day the pieces are due (YYYY-MM-DD), once the purchase order went out. */
  due?: string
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

/** A current lot, or a superseded inspection shown in read-only history. */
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
  supersededAt?: string
  supersededBy?: string
  /** The drawing revision that made these pieces obsolete. */
  supersededByRev?: number
}

export interface QualityBoardPart {
  /** What Quality inspects towards: every machine of the order (`units` machines). */
  units: number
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
  /** Absent once nothing more is on its way. */
  incoming?: QualityIncoming
  ledger: PieceLedger
  lots: QualityBoardLot[]
  supersededLots?: QualityBoardLot[]
  /** The Rev number of a drawing revision waiting for the Director. */
  revisionPending?: number
}

export interface QualityBoard {
  /** Active orders, and those on hold (read-only), as batches, newest first. */
  machines: Batch[]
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

// Assembly board (GET /api/assembly/board): what Assembly may see of a kit. No vendor, PO, price, quotes, emails or machinist.

/** Collecting parts and Ready to build are derived from the kit; In build and Completed are stored builds. */
export type AssemblyStatus = 'Collecting parts' | 'Ready to build' | 'In build' | 'Completed'
export type AssemblyPendingLabel = 'Not received yet' | 'In-house' | 'Awaiting inspection' | 'In rework' | 'Rejected · awaiting PPC' | 'Re-ordered' | 'Issue raised' | 'Quantity changed'

/** Pieces of a part that are not OK yet, and why. */
export interface AssemblyPending {
  label: AssemblyPendingLabel
  pieces: number
}

export interface AssemblyOpenIssue {
  id: string
  pieces: number
  remark: string
  raisedAt: string
  raisedBy: string
  /** The machine the pieces came out of; absent when raised on the kit pool. */
  serial?: number
}

/** Every MFG part of the assembly, with or without a drawing; STD parts are left out. */
export interface AssemblyBoardPart {
  id: string
  partNo: string
  partName: string
  /** Per machine. */
  quantity: number
  /** For every machine of the order. */
  required: number
  okCount: number
  priority: Priority
  material: string
  hardening: string
  surfaceTreatment: string
  /** Only when the part has a drawing. */
  preview?: AttachmentRef
  drawing?: AttachmentRef
  qualityRevision: number
  /** Quality's approvals: who passed how many pieces, and when. */
  stamps: { by: string; at: string; ok: number }[]
  pending: AssemblyPending[]
  openIssues: AssemblyOpenIssue[]
}

export interface AssemblyBuildView {
  status: 'In build' | 'Completed'
  startedAt: string
  startedBy: string
  completedAt?: string
  completedBy?: string
}

/** One machine's build of an assembly. */
export interface AssemblyCell {
  /** Model-level serial number; `name` is its label (BPM001). */
  serial: number
  name: string
  status: AssemblyStatus
  /** In build with pieces back with Quality, or with no complete kit left for it. */
  issue: boolean
  canComplete: boolean
  /** The build's revision, 0 before it starts; sent back with Start build and Complete. */
  revision: number
  build?: AssemblyBuildView
}

export interface AssemblyBoardAssembly {
  /** `${machineCode}:${code}` */
  key: string
  machineCode: string
  code: string
  name: string
  /** Completed once every machine built it; else In build, Ready to build (a kit is free) or Collecting parts. */
  status: AssemblyStatus
  /** Red flag: an open issue, or machines building without enough kits. */
  issue: boolean
  /** Machines of the order, complete kits of OK pieces, kits no build holds, and builds beyond the kits. */
  units: number
  kits: number
  free: number
  short: number
  kit: { parts: number; pieces: number; ok: number }
  serials: AssemblyCell[]
  /** Sorted by part number. */
  parts: AssemblyBoardPart[]
}

export interface AssemblyBoard {
  /** Active orders, and those on hold (read-only), each with its machines. */
  machines: (Batch & { serials: { serial: number; name: string }[] })[]
  /** Sorted by order, then assembly code. */
  assemblies: AssemblyBoardAssembly[]
}

/** One row of the Director's readiness strip (GET /api/projects/:code/assemblies): piece counts only. */
export interface ProjectAssembly {
  code: string
  name: string
  parts: number
  pieces: number
  ok: number
  awaiting: number
  rework: number
  rejected: number
  reordered: number
  notDelivered: number
  status: AssemblyStatus
  issue: boolean
  /** Machines of the order, complete kits, and machines that started and completed the assembly. */
  units: number
  kits: number
  started: number
  completed: number
}
