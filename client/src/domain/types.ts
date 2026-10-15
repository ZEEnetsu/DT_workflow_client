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

export interface AuditEvent {
  id: string
  /** Events saved together by one sheet save share a batch. */
  batchId?: string
  partId: string
  actor: string
  role: Role | 'System'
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
