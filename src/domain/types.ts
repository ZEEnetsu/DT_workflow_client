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
  type: 'PDF' | 'STEP'
  attachedAt: string
}

export interface Quote {
  vendorCode: string
  price: string
  expectedDate: string
}

export interface VendorFlow {
  selectedVendorCodes: string[]
  rfqSubject: string
  rfqBody: string
  rfqSentAt?: string
  quotes: Quote[]
  winningVendorCode?: string
  orderSentAt?: string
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
  ppc: PpcFlow
}

export interface Vendor {
  code: string
  name: string
  email: string
  phone: string
  gstNumber: string
  city: string
  address: string
}

export interface Change {
  field: string
  before: string
  after: string
}

export interface AuditEvent {
  id: string
  partId: string
  actor: string
  role: Role | 'System'
  at: string
  reason: string
  changes: Change[]
}

export interface EmailLog {
  id: string
  partId: string
  vendorCode: string
  kind: 'RFQ' | 'ORDER'
  subject: string
  body: string
  attachmentNames: string[]
  actor: string
  at: string
}

export interface AppState {
  version: 2
  selectedMachineCode: string
  importedFiles: Record<string, Partial<Record<PartKind, string>>>
  parts: Part[]
  audit: AuditEvent[]
  emails: EmailLog[]
}

export interface DemoUser {
  name: string
  role: Role
  initials: string
}
