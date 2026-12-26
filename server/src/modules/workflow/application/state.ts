import { randomUUID } from 'node:crypto'
import type { MaterialTerms } from '../../../shared/domain/vendor-terms.js'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { priorityIssue, priorityOf } from '../../../shared/domain/design-rules.js'
import { cleanLine, dayIssue, dueDayIssue, lineIssue, LIMITS, moneyIssue, quotationRefIssue, reasonIssue, textIssue } from '../../../shared/domain/input-rules.js'
import { partNumberPattern } from '../../../shared/domain/orders.js'
import type { EmployeeRole } from '../../../shared/domain/employee-rules.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import type { PoTextTerms, RfqTextTerms } from '../../procurement/domain/email-templates.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { withoutPdfDownloads } from './pdf-access.js'
import { assertDesignInSync, normalizeState } from './models.js'
import { applyDelivery, arrivalLots, assemblyCodeOf, buildsOf, hasLiveLots, liveLots, MAX_PO_QTY, portionsOf, vendorHistoryOf, type ArchivedOrder, type AssemblyBuild, type PartQuality } from './quality.js'
import type { PhasePlan } from './phase-plan.js'
import { partCorrections } from './reason-policy.js'
import { validateOperations, type OperationStep } from './operation-plan.js'
import { applyPartAssignments, type JobAssignment } from './machine-assignments.js'
import { machinePlan, type WorkCalendar } from './machine-plan.js'
import { autoStartReady } from './auto-machine-work.js'
import type { OperationQueue } from './operation-queue.js'
import { assertWorkable } from './order-status.js'

export interface PartRecord {
  id: string; machineCode: string; kind: 'MFG' | 'STD'; partNo: string; partName: string
  assemblyName: string; priority: 'Urgent' | 'High' | 'Normal'; quantity: number; material: string
  hardening: string; surfaceTreatment: string; drawnBy: string
  /**
   * PPC's priority for this order only; absent means the Designer's `priority`. It is not a design field, so the
   * Designer's later changes leave it alone and a new order starts from the Designer's value (models.ts partPriority).
   */
  batchPriority?: 'Urgent' | 'High' | 'Normal'
  drawing?: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord
  /** Part picture, normally imported with the workbook row (the SolidWorks thumbnail). */
  preview?: AttachmentRecord
  ppc: Record<string, unknown>; revision?: number
  /** Inspection lots, rework and assembly issues; server-owned, so sheet saves carry it unchanged. */
  quality?: PartQuality
  /**
   * The model part this order's copy follows (state.designParts). Its design fields always equal the model
   * part's while the order is open; a completed order keeps the copy it was built with.
   */
  designId?: string
  /** Server-owned: machines its order builds (normalizeState stamps it); absent means one. */
  units?: number
  /** Server-owned: the drawing revision that sent this copy back to PPC for a new route; shown while it is Unassigned. */
  rerouteRev?: number
  /** Server-owned: operation ids of machine work a drawing revision removed; never handed out again. */
  retiredStepIds?: string[]
}
/**
 * A model: the design that orders are built from. It owns the one live parts list (state.designParts),
 * the serial prefix and the running serial and order numbers.
 */
export interface ModelRecord {
  code: string; name: string
  /** Serials read as the running number, the prefix and the model code: 1-BPM5069. Prefixes are unique across models. */
  serialPrefix: string
  /** Highest serial and order number handed out; numbers are never reused. */
  lastSerial: number; lastOrderNo: number
  revision: number; createdAt?: string; createdBy?: string
  /** The model whose parts list this one was copied from. */
  copiedFrom?: string
  codeLocked?: boolean
}
/** A part of a model's parts list: design fields only; `quantity` is per machine. */
export interface DesignPart {
  id: string; modelCode: string; kind: 'MFG' | 'STD'; partNo: string; partName: string
  assemblyName: string; priority: 'Urgent' | 'High' | 'Normal'; quantity: number; material: string
  hardening: string; surfaceTreatment: string; drawnBy: string
  drawing?: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord; preview?: AttachmentRecord
  /** The Designer's concurrency token. */
  revision: number
  /** Drawing versions that approved revisions replaced, oldest first; the current drawing is Rev `revisions.length`. */
  revisions?: DrawingVersion[]
}
/** A drawing (with its CAD files) that an approved revision replaced. */
export interface DrawingVersion {
  rev: number; drawing: AttachmentRecord; step?: AttachmentRecord; dxf?: AttachmentRecord
  replacedAt: string; requestedBy: string; approvedBy: string; reason: string
}
export interface AttachmentRecord {
  id: string; name: string; type: 'PDF' | 'STEP' | 'DXF' | 'IMAGE'; attachedAt: string; driveFileId?: string
  /** New PDF uploads retain their source and selected storage sizes. */
  originalBytes?: number; storedBytes?: number
  /** Picture content hash, so re-importing the same workbook leaves the preview unchanged. */
  sha256?: string
  /** A PDF drawing's revision number; absent means Rev 0. */
  rev?: number
}
/** Fields that hold uploaded files; sheet saves never change them. */
export const FILE_FIELDS = ['drawing', 'step', 'dxf', 'preview'] as const
/**
 * A customer order of a model (historically "machine" or "project"). `code` is the order key: the model code
 * for order #1, `${model}-${n}` after that. `name` mirrors the model's name.
 */
export type OrderStatus = 'Draft' | 'Active' | 'On hold' | 'Completed' | 'Deleted'
/**
 * A spell the Director paused an order: `hold` (Active → On hold) or `delete` (any stage → Deleted). `from` is the
 * stage it returns to; a hold stays open underneath a delete. Paused days do not count against the order's clocks.
 */
export interface OrderPause { kind: 'hold' | 'delete'; from: Exclude<OrderStatus, 'Deleted'>; at: string; by: string; reason: string; endedAt?: string; endedBy?: string }
export interface MachineRecord {
  projectId?: string; code: string; name: string; status: OrderStatus; revision?: number
  modelCode?: string; orderNo?: number
  /** Model-level serial numbers of the machines this order builds (1 → 1-BPM5069). */
  serials?: number[]
  expectedDeliveryDate?: string; estimatedBudget?: string; codeLocked?: boolean
  /** `kind` is stored only for an internal order (built for Denso Tech's own use), whose client fields stay blank. */
  client?: { kind?: 'internal'; name: string; company: string; email: string; phone: string; gst: string; address: string }
  createdAt?: string; updatedAt?: string; publishedAt?: string; completedAt?: string
  /** The Director's phase plan for this batch (phase-plan.ts); absent means it follows `phasePlanDefault`. */
  phasePlan?: PhasePlan
  /** Holds and deletes, oldest first (order-status.ts). */
  pauses?: OrderPause[]
}
/**
 * A machinist: an employee with the role Machinist (`employeeRef`), with the skills PPC sets. The entry is kept in
 * step with the employee record on every read (machinists.ts normalizeMachinists): `code` is the EMP Id and `name`,
 * `phone` and `email` come from the record; `removedAt` + `inactive` say when and why they are no longer offered.
 * Entries without `employeeRef` are from PPC's older list ("not in the directory yet"): they keep their MCH code
 * until the Director moves them into the directory, which keeps their id, so machine and job references stay.
 * `employeeId` and `accountLoginId` are only on those older entries.
 */
export interface MachinistRecord {
  id: string; code: string; name: string; skills: string[]; phone?: string; email?: string; employeeId?: string
  /** The employee record this machinist is; absent on entries from PPC's older list. */
  employeeRef?: string
  /** Why a directory machinist is not offered: their record is deleted or on hold, or their role is no longer Machinist. */
  inactive?: 'Deleted' | 'On hold' | 'Not a machinist'
  /** Older entries only: a Mechanist login PPC once linked. No longer used. */
  accountLoginId?: string
  addedAt: string; addedBy: string; revision?: number; updatedAt?: string; updatedBy?: string
  removedAt?: string; removedBy?: string; restoredAt?: string; restoredBy?: string
}
/**
 * A person in the Director's employee directory, the one place a person is recorded. `empId` is typed by the
 * Director, unique in any case (deleted records included) and never changes; it is also their login ID.
 * `name` is the full name made from the parts (normalizeEmployees). Records saved before the parts and the fixed
 * role list existed may lack a last name, email or phone, or carry a free-text `legacyRole` instead of `role`,
 * until the Director edits them. Deleted records stay for history and can be restored.
 */
export interface EmployeeRecord {
  id: string; empId: string; name: string; firstName: string; middleName?: string; lastName?: string
  /** A key from EMPLOYEE_ROLES (shared/domain/employee-rules.ts); absent while a `legacyRole` waits to be picked. */
  role?: EmployeeRole; legacyRole?: string
  email?: string; phone?: string; address?: string
  status: 'Active' | 'On hold'; revision: number
  addedAt: string; addedBy: string; updatedAt?: string; updatedBy?: string
  heldAt?: string; heldBy?: string
  removedAt?: string; removedBy?: string; restoredAt?: string; restoredBy?: string
}
export interface ShopMachineRecord {
  id: string; code: string; type: OperationStep['type']; status: 'Active' | 'Out of service'; revision: number
  /** Fixed changeover before each job on this machine, in minutes. */
  setupMinutes?: number
  /** Seconds of recorded work on this machine; absent on machines from before the total was kept (machine-plan.ts recordedSeconds). */
  workedSeconds?: number
  /**
   * The machinist who runs this machine now; PPC sets it in Machine settings. Every planned operation on the machine is
   * theirs. Undefined: never set (machinists.ts normalizeMachineCrew may fill it from older job records); null: cleared by PPC.
   */
  machinistId?: string | null
  createdAt: string; createdBy: string; updatedAt?: string; updatedBy?: string
}
export interface MachineJobRecord {
  machineId?: string
  /** Quick work: the free machinist who took this job on the shared Job Floor screen. */
  takenBy?: string
  /** Older records only: operations were once assigned to a machinist. The machine's machinist now runs its operations. */
  machinistId?: string
  /** Machinists who started, held, recorded or finished this operation, in order: the machine's machinist can change mid-job. */
  workedBy?: string[]
  /** First assignment to this physical machine; unchanged by work progress or machinist edits. */
  queuedAt?: string
  status: 'Queued' | 'Running' | 'Paused' | 'Stopped' | 'Finished'
  completedPieces: number; actualSeconds: number; progressAtSeconds?: number; startedAt?: string
  updatedAt?: string; updatedBy?: string
  /** Why work on the machine is on hold (shop-floor reasons, or "Shift end"). */
  holdReason?: string
  /** Who marked it done on the shop floor (the machine's machinist, or whoever did a quick job). */
  doneBy?: string
}
export interface MachineWorkEvent {
  id: string; key: string; action: 'Start' | 'Pause' | 'Resume' | 'Record' | 'Stop' | 'Finish' | 'Take' | 'Leave' | 'Done' | 'Undo'; at: string
  actorId: string; actor: string; machineId: string; completedPieces: number; elapsedSeconds?: number
  /** PPC's reason when it stepped in for the machinist (an emergency override), or the hold reason. */
  reason?: string
  /** The machinist the shared Job Floor screen acted for. */
  machinistId?: string
  /** The job's record before this action, so the shop floor can undo it straight away; absent when it cannot be undone. */
  before?: MachineJobRecord | null
  /** Set once the action was undone. */
  undoneAt?: string
}
export interface MachinePriority { edges: { before: string; after: string }[]; updatedAt: string; updatedBy: string }
/** A stable STD item identity on a model. Stock and procurement never live here. */
export interface StdCatalogPart {
  id: string; modelCode: string; partNo: string; assemblyName: string; category: string
  description: string; modelNo: string; make: string; shortForm?: string; remarks?: string
}
/**
 * `reference`: the vendor's own quotation number and date, printed on the purchase order as "Your quotation".
 * The lead time: `dispatchDays` is what the vendor quotes, days from our PO to its dispatch; `transitDays` is our own
 * allowance from its dispatch to arrival here (the vendor profile's, unless changed for this quote). `expectedAt` is
 * an older quote's delivery day, kept only where no days were given ('' otherwise).
 */
export interface StdQuote { vendorCode: string; price: string; expectedAt: string; dispatchDays?: number; transitDays?: number; reference?: string }
export interface StdExternalVendor { code: string; orderCode: string; name: string; email?: string; phone?: string; note?: string; transitDays?: number; revision: number }
export interface StdReceipt { id: string; quantity: number; receivedAt: string; actorId: string; actor: string }
/** Pieces the vendor dispatched, noted by Purchase while following up a PO: a day and an optional LR, docket or invoice no. */
export interface StdShipment { id: string; quantity: number; dispatchedAt: string; reference?: string; actorId: string; actor: string; at: string }
export interface StdDispatch {
  id: string; lineId: string; kind: 'RFQ' | 'ORDER' | 'CANCEL' | 'WITHDRAW'; vendorCode: string
  /** New combined vendor emails include every line; old single-line records use lineId. */
  lineIds?: string[]; requestId?: string
  status: 'sending' | 'sent' | 'failed' | 'uncertain' | 'superseded'; signature: string
  to: string; poNumber?: string; sentAt?: string; error?: string
  /** RFQ emails: the request's own number, RFQ-26-00118. */
  rfqNumber?: string
  vendorName?: string
  /** Sending account for mailbox review. Absent on dispatches made before the Purchase cutover. */
  senderMailbox?: string
  /** Written PO terms frozen with this send attempt for review and retry. */
  poTerms?: PoTextTerms
  /** Requested RFQ terms frozen with this send attempt for review and retry. */
  rfqTerms?: RfqTextTerms
  /** CANCEL and WITHDRAW: the internal reason and the note the vendor reads, applied once the email went out. */
  reason?: string; note?: string; cancellationId?: string
}
/** A purchase order cancelled or an RFQ withdrawn on an STD line, kept for the registers after the line moves on. */
export interface StdCancellation {
  /** Shared by every line cancelled together. */
  id: string; kind: 'PO' | 'RFQ'; vendorCode: string; vendorName: string
  poNumber?: string; offSystem?: boolean; quantity: number; price?: string
  /** The day the PO was placed or the RFQ went out. */
  placedAt?: string
  at: string; by: string; byId: string; reason: string; note?: string; dispatchId?: string
}
/** One machine order's independently approved stock and purchasing record. */
export interface StdOrderLine {
  id: string; catalogId: string; orderCode: string; reqQtyPerMachine: number; inStock: number; orderQty: number
  revision: number; approvedById?: string; approvedBy?: string; approvedAt?: string
  /** Where the current approval came from; absent on historical rows. */
  approvalSource?: 'workbook' | 'electrical'
  archivedAt?: string; archivedBy?: string
  assigneeId?: string; assigneeName?: string
  /** Absent on older assignments, which are Purchase Major. */
  purchaseRoute?: 'major' | 'minor'; routedAt?: string
  sourcing?: 'RFQ' | 'Direct'; rfqVendorCodes?: string[]; rfqSentTo?: Record<string, string>
  rfqSource?: Record<string, 'manual'>
  quotes?: StdQuote[]; chosenVendorCode?: string
  /**
   * Fixed when the PO is placed: `dispatchDueAt` the vendor's dispatch day (PO day + quoted days), `transitDays` our
   * allowance, `expectedAt` the arrival day here (dispatch + transit). Older POs have only `expectedAt`.
   * `revisedExpectedAt` is a revised arrival day; the dispatch day moves with it by the same transit.
   */
  poNumber?: string; poSentAt?: string; dispatchDueAt?: string; transitDays?: number; expectedAt?: string; revisedExpectedAt?: string
  shipments?: StdShipment[]
  poSource?: 'manual'; manualPoId?: string
  /** The price actually present on the sent PO; later price entries do not change it. */
  sentUnitPrice?: string
  receipts?: StdReceipt[]; cancelledAt?: string; cancelledBy?: string
  /** Cancelled POs and withdrawn RFQs, oldest first. */
  cancellations?: StdCancellation[]
  /**
   * Partial ordering (std-split.ts): `poQty` is Purchase's quantity for the next PO (absent: all of `orderQty`);
   * `splitOf` marks a line holding what was still to order when an earlier line's PO asked for less.
   */
  poQty?: number
  splitOf?: string
}
export interface WorkflowState {
  version: 3; selectedMachineCode: string; machines: MachineRecord[]; vendors: Record<string, unknown>[]
  importedFiles: Record<string, Record<string, string>>; parts: PartRecord[]
  audit: Record<string, unknown>[]; emails: Record<string, unknown>[]
  /** Absent on workspaces saved before the roster existed. */
  machinists?: MachinistRecord[]
  /** The Director's employee records; never sent with the workspace (employee.routes.ts). */
  employees?: EmployeeRecord[]
  /** Physical shop-floor resources, separate from customer machine orders in `machines`. */
  shopMachines?: ShopMachineRecord[]
  /** One operation job per part/step ID. Historical jobs remain after route changes. */
  machineJobs?: Record<string, MachineJobRecord>
  machinePriorities?: Record<string, MachinePriority>
  /** The most recent shop-floor events only; the full history is in workflow_events. */
  machineWorkEvents?: MachineWorkEvent[]
  /** The shop's working hours, which turn planned working minutes into dates; absent means DEFAULT_CALENDAR. */
  shopCalendar?: WorkCalendar
  /** Last purchase-order number issued; the count restarts each calendar year. */
  poCounter?: { year: number; last: number }
  /** Last RFQ number issued, counted like purchase orders. */
  rfqCounter?: { year: number; last: number }
  /** Numbers held for single orders not yet sent, so a retry reuses the same number. */
  poReservations?: Record<string, string>
  /** Builds Assembly started or completed, keyed `${machineCode}:${assemblyCode}`. Collecting and Ready are derived. */
  assemblyBuilds?: Record<string, AssemblyBuild>
  /** Filled by normalizeState for workspaces saved before models existed. */
  models?: ModelRecord[]
  designParts?: DesignPart[]
  /** Model parts intentionally omitted from one order by Designer; other orders still follow the model. */
  omittedDesignParts?: Record<string, string[]>
  /** Short-lived, one-use grants for missing model STEP and DXF files, keyed by design part id. */
  cadUploadGrants?: Record<string, import('./late-cad-upload.js').CadUploadGrant>
  /** The Designer's requests to change a locked drawing, newest first (drawing-revision.ts). */
  drawingRevisions?: import('./drawing-revision.js').DrawingRevision[]
  stdCatalog?: StdCatalogPart[]
  stdExternalVendors?: StdExternalVendor[]
  stdLines?: StdOrderLine[]
  /** Orders with a committed BOP import; an order can also contain manually added parts. */
  stdImportedOrders?: string[]
  stdDispatches?: StdDispatch[]
  /** Original legacy STD records remain available for audit after the workflow migration. */
  legacyStdParts?: PartRecord[]
  legacyStdDesignParts?: DesignPart[]
  /** The phase plan a new batch starts with; batches without their own plan follow it too. */
  phasePlanDefault?: PhasePlan
  /** PPC's machinist plan per batch code: the operations in working order, pins and machinists (operation-queue.ts). */
  operationQueues?: Record<string, OperationQueue>
}
/** Deleted vendors stay in the directory so names and history still resolve. */
export const vendorActive = (vendor: Record<string, unknown> | undefined) => !!vendor && !vendor.deletedAt

/**
 * PPC plans, emails and orders only on an Active order: a Draft is not published yet, an order on hold waits for
 * the Director, and Completed and Deleted orders are closed, so their parts are read-only.
 */
export function assertOrderActive(state: Pick<WorkflowState, 'machines'>, machineCode: string): MachineRecord {
  const order = state.machines.find((machine) => machine.code === machineCode)
  if (!order) throw new DomainError('not_found', 'Order not found.')
  assertWorkable(order)
  return order
}
export const demoMachines = [
  { code: '5069', name: 'Bolt Press Machine', status: 'Active' as const },
  { code: '5070', name: 'Rotary Indexing Station', status: 'Active' as const },
  { code: '5071', name: 'Conveyor Transfer Unit', status: 'Completed' as const },
  { code: '5072', name: 'Vision Inspection Cell', status: 'Active' as const },
]
// Register attributes for the demo directory (types, machines, ratings); production starts empty.
const demoAttributes: Record<string, unknown>[] = [
  { categories: ['Job work'], contactPerson: 'Balwinder', preferenceRank: 1, machines: { VMC: 1, Milling: 1, Lathe: 3 }, qualityRating: 7, deliveryRating: 8 },
  { categories: ['Job work'], contactPerson: 'Bunty', preferenceRank: 1, machines: { VMC: 1, Milling: 2, Lathe: 2 }, qualityRating: 8, deliveryRating: 7 },
  { categories: ['Job work'], contactPerson: 'Gurmeet', preferenceRank: 2, machines: { VMC: 5, CNC: 1, Lathe: 1 }, qualityRating: 9, deliveryRating: 8 },
  { categories: ['Other job work'], areaOfWork: 'Powder coating, zinc and nickel plating' },
  { categories: ['Job work', 'Hardware'], contactPerson: 'Sanjay', preferenceRank: 3, machines: { Lathe: 2, 'Big lathe': 1 }, qualityRating: 7, deliveryRating: 6 },
  { categories: ['Other job work'], areaOfWork: 'CNC laser cutting, CNC bending, steel fabrication', machines: { 'Sheet metal': 1 }, remarks: 'With laser' },
  { categories: ['Raw material'], contactPerson: 'Mr. Vishal', areaOfWork: 'SS sheets, rods, hex and flat; tool alloy steel' },
]
const demoVendors: Record<string, unknown>[] = [
  ['VEN-001', 'Apex Precision Works', 'quotes@apexprecision.example', 'Pune'],
  ['VEN-002', 'Meridian Toolcraft', 'sales@meridiantoolcraft.example', 'Bengaluru'],
  ['VEN-003', 'Northstar Machining', 'rfq@northstarmachining.example', 'Faridabad'],
  ['VEN-004', 'Kinetic Surface Tech', 'enquiry@kineticsurface.example', 'Ahmedabad'],
  ['VEN-005', 'Blueforge Components', 'orders@blueforge.example', 'Chennai'],
  ['VEN-006', 'Sierra Industrial Fabrication', 'quotes@sierrafab.example', 'Hyderabad'],
  ['VEN-007', 'Prism Motion Parts', 'hello@prismmotion.example', 'Coimbatore'],
].map(([code, name, email, city], index) => ({ code, name, email, city, phone: '', gstNumber: '', address: '', ...demoAttributes[index] }))
export const emptyState = (): WorkflowState => ({ version: 3, selectedMachineCode: '', machines: [], vendors: process.env.APP_ENV === 'production' ? [] : demoVendors, importedFiles: {}, parts: [], audit: [], emails: [], machinists: [] })

export async function readState(pool: pg.Pool | pg.PoolClient): Promise<{ state: WorkflowState; version: number }> {
  const result = await pool.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1')
  return result.rows[0] ? { state: normalizeState(result.rows[0].data), version: result.rows[0].version } : { state: emptyState(), version: 0 }
}

export const WORKFLOW_LOCK = 'denso-workflow-write'

/** Dispatch holds this session lock while using the same connection for short durable transactions. */
export async function withWorkflowLock<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('select pg_advisory_lock(hashtext($1))', [WORKFLOW_LOCK])
    return await run(client)
  } finally {
    try { await client.query('select pg_advisory_unlock(hashtext($1))', [WORKFLOW_LOCK]) }
    finally { client.release() }
  }
}

/**
 * A short transaction under the workflow lock for writers of their own rows (mail dispatches) that may also
 * update the state row directly (allocatePoNumber); the lock is released at commit.
 */
export async function withWorkflowTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>, connection?: pg.PoolClient): Promise<T> {
  const client = connection ?? await pool.connect()
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [WORKFLOW_LOCK])
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally { if (!connection) client.release() }
}

const indiaYear = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' })

/** Issues the next purchase-order number, PO-26-00123: the year, then a 5-digit count that restarts every calendar year (India time). */
export function nextPoNumber(state: WorkflowState, now = new Date()): { state: WorkflowState; poNumber: string } {
  const year = Number(indiaYear.format(now))
  const last = state.poCounter?.year === year ? state.poCounter.last + 1 : 1
  if (last > 99_999) throw new DomainError('conflict', `Purchase-order numbers for ${year} are exhausted.`)
  return { state: { ...state, poCounter: { year, last } }, poNumber: `PO-${String(year).slice(-2)}-${String(last).padStart(5, '0')}` }
}

/** Issues the next RFQ number, RFQ-26-00118, counted like purchase orders. */
export function nextRfqNumber(state: WorkflowState, now = new Date()): { state: WorkflowState; rfqNumber: string } {
  const year = Number(indiaYear.format(now))
  const last = state.rfqCounter?.year === year ? state.rfqCounter.last + 1 : 1
  if (last > 99_999) throw new DomainError('conflict', `RFQ numbers for ${year} are exhausted.`)
  return { state: { ...state, rfqCounter: { year, last } }, rfqNumber: `RFQ-${String(year).slice(-2)}-${String(last).padStart(5, '0')}` }
}

/** For callers already inside a transaction that holds the workflow lock; a rollback releases the number. */
export async function allocateRfqNumber(client: pg.PoolClient, now = new Date()): Promise<string> {
  const row = await client.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1 for update')
  const { state, rfqNumber } = nextRfqNumber(row.rows[0].data, now)
  await client.query('update workflow_state set data=$1, version=$2, updated_at=now() where id=1', [state, row.rows[0].version + 1])
  return rfqNumber
}

/** For callers already inside a transaction that holds the workflow lock; a rollback releases the number. */
export async function allocatePoNumber(client: pg.PoolClient, now = new Date()): Promise<string> {
  const row = await client.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1 for update')
  const { state, poNumber } = nextPoNumber(row.rows[0].data, now)
  await client.query('update workflow_state set data=$1, version=$2, updated_at=now() where id=1', [state, row.rows[0].version + 1])
  return poNumber
}

export async function withLockedState<T>(pool: pg.Pool, fn: (state: WorkflowState, version: number, client: pg.PoolClient) => Promise<{ state: WorkflowState; result: T }>, connection?: pg.PoolClient, options: { autoStart?: boolean } = {}): Promise<T> {
  const client = connection ?? await pool.connect()
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [WORKFLOW_LOCK])
    await client.query('insert into workflow_state(id, data, version, updated_at) values(1, $1, 0, now()) on conflict (id) do nothing', [emptyState()])
    const row = await client.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1 for update')
    const current = normalizeState(row.rows[0].data)
    const { state, result } = await fn(current, row.rows[0].version, client)
    const proposed = normalizeState(state)
    const next = normalizeState(options.autoStart === false ? proposed : (await autoStartReady(proposed, row.rows[0].version + 1, client)).state)
    assertDesignInSync(current, next)
    await client.query('update workflow_state set data=$1, version=$2, updated_at=now() where id=1', [next, row.rows[0].version + 1])
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally { if (!connection) client.release() }
}

export function validatePart(part: PartRecord, all: PartRecord[], previousId?: string) {
  for (const key of ['partNo', 'partName', 'assemblyName', 'priority', 'material'] as const) {
    if (!String(part[key] ?? '').trim()) throw new DomainError('invalid', `${key} is required on ${part.partNo || 'the part'}.`)
  }
  if (!['Urgent', 'High', 'Normal'].includes(part.priority)) throw new DomainError('invalid', `Invalid priority on ${part.partNo}.`)
  if (!Number.isInteger(part.quantity) || part.quantity < 1) throw new DomainError('invalid', `Quantity must be a positive whole number on ${part.partNo}.`)
  if (!partNumberPattern(part.machineCode).test(part.partNo)) throw new DomainError('invalid', `Invalid part number ${part.partNo}.`)
  if (all.some((other) => other.id !== previousId && other.machineCode === part.machineCode && other.partNo === part.partNo)) throw new DomainError('conflict', `Part number ${part.partNo} already exists.`)
}

const DESIGN_FIELDS = ['partNo', 'partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy', ...FILE_FIELDS] as const
// JSONB returns object keys in its own order, so values are compared with sorted keys.
const canonical = (value: unknown) => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  : item)
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const fieldChanges = (before: PartRecord, after: PartRecord) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => key !== 'revision' && !same(before[key as keyof PartRecord], after[key as keyof PartRecord])).map((field) => ({ field, before: JSON.stringify(before[field as keyof PartRecord] ?? null), after: JSON.stringify(after[field as keyof PartRecord] ?? null) }))

/** Ordered is set when the purchase order is sent; PPC marks Received. Delayed is derived (quality.ts deliveryStage). */
export const DELIVERY_STATUSES = ['Not ordered', 'Ordered', 'Partially received', 'Received'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]
/** PPC's request to cancel; `id` is shared by every part asked about together (absent on older requests). */
export interface CancelRequest { id?: string; at: string; by: string; byId: string; reason: string }
export interface VendorFlow {
  selectedVendorCodes: string[]; rfqSubject: string; rfqBody: string; rfqSentAt?: string
  rfqSentTo?: Record<string, string>; quotes: { vendorCode: string; price: string; expectedDate: string; /** The vendor's quotation number and date. */ reference?: string }[]
  winningVendorCode?: string; orderSentAt?: string; orderDate: string; deliveryStatus: DeliveryStatus; poNumber?: string
  /** Server-owned: the India day PPC marked the order Received; cleared when it moves back. */
  receivedDate?: string
  /** PPC's revised expected day (YYYY-MM-DD) after the vendor warned of a delay; the winning quote keeps the agreed day. */
  revisedDate?: string
  /** Server-set when the winner changes; drives the "order not sent" reminder. */
  winnerChosenAt?: string
  /** 'Direct' orders one vendor at an agreed price without RFQs; absent means the RFQ flow. */
  sourcing?: 'RFQ' | 'Direct'
  /** Server-owned: pieces this order asks for (a re-order, a split-off portion or what is still to order); absent means the part's required pieces. */
  orderQty?: number
  /**
   * PPC's quantity for the purchase order about to go out, when it orders only part of what is still to order now
   * (the rest stays to order) or more than needed (spare). Absent orders everything still to order. Cleared when sent.
   */
  poQty?: number
  /** Server-owned: set on a fresh order cycle that replaces rejected pieces. */
  reorder?: { lotIds: string[]; startedAt: string; startedBy: string }
  /** Server-owned: PPC asked the Director to cancel this chosen vendor or open PO; cleared on cancel or dismiss, dropped once Received. */
  cancelRequest?: CancelRequest
  /** Server-owned: PPC asked the Director to withdraw one vendor's open RFQ, by vendor; dropped once that RFQ is no longer open. */
  rfqCancelRequests?: Record<string, CancelRequest>
  /** Terms actually sent to each RFQ recipient, retained for the PO review. */
  rfqTermsByVendor?: Record<string, { instruction: string; material: MaterialTerms }>
  /** Terms on the sent PO. Legacy POs have none. */
  poTerms?: { instruction: string; material: MaterialTerms }
  /** Cumulative leftover material physically returned with this PO. */
  returnedMaterialQty?: number
}
export interface MaterialFlow { supplier: string; price: string; orderDate: string; expectedDate: string; status: string; assignedMachinist: string }
/**
 * Shape of PartRecord.ppc. `vendorHistory` and `portions` are server-owned and survive every sheet save.
 * `portions` are purchase orders split off the live `vendor` flow (partial ordering): each is sent, asks for its own
 * `orderQty` and is received on its own, while `vendor` sources what is still to order or is the latest order.
 */
export interface PpcFlow { route: 'Unassigned' | 'In-house' | 'Vendor'; vendor?: VendorFlow; portions?: VendorFlow[]; material?: MaterialFlow; operations?: OperationStep[]; vendorHistory?: ArchivedOrder[] }
/** Keys of the vendor flow only the server sets: mail actions, the receiving day, PPC's cancellation request, and Quality re-orders. */
const SERVER_FLOW_KEYS = ['rfqSentAt', 'rfqSentTo', 'orderSentAt', 'orderDate', 'poNumber', 'receivedDate', 'cancelRequest', 'rfqCancelRequests'] as const
const QUALITY_FLOW_KEYS = ['orderQty', 'reorder'] as const
export const defaultVendor = (): VendorFlow => ({ selectedVendorCodes: [], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' })
const defaultMaterial = (): MaterialFlow => ({ supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' })

/** The RFQ withdrawal requests still open on `flow`: the vendor has the RFQ, is not the winner, and no order went out. */
export function openRfqRequests(flow: Pick<VendorFlow, 'rfqSentTo' | 'winningVendorCode' | 'orderSentAt' | 'sourcing'>, requests: VendorFlow['rfqCancelRequests']): VendorFlow['rfqCancelRequests'] {
  if (!requests || flow.orderSentAt || flow.sourcing === 'Direct') return undefined
  const open = Object.entries(requests).filter(([code]) => !!flow.rfqSentTo?.[code] && code !== flow.winningVendorCode)
  return open.length ? Object.fromEntries(open) : undefined
}

/** Once a vendor is chosen (an RFQ winner or a direct order's vendor), PPC keeps it; only the Director cancels. */
export const CHOSEN_VENDOR_LOCK = 'Chosen vendor — only the Director can cancel.'
/**
 * Why PPC can no longer change the part's route, or null; the client's routeLockReason says the same.
 * An order the Director cancelled, or sent back with a drawing revision, frees the route, so PPC may start over in-house.
 */
export function routeLockReason(part: PartRecord): string | null {
  if (hasLiveLots(part)) return 'Quality has inspection records for this part, so the route can no longer change.'
  if (vendorHistoryOf(part).some((order) => order.reason !== 'Cancelled' && order.closedByRev === undefined)) return 'An earlier order of this part was re-ordered, so the route can no longer change.'
  if (portionsOf(part).length) return 'Part of the quantity is already on order, so the route can no longer change.'
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
  return flow?.winningVendorCode || flow?.orderSentAt ? CHOSEN_VENDOR_LOCK : null
}

/**
 * `machinists` is the roster; when given, a newly assigned Mechanist must be an active member.
 * Archived orders (`ppc.vendorHistory`) and split-off orders (`ppc.portions`) always come from `before`, never from the client.
 */
export function validatePlanning(before: PartRecord, proposed: PartRecord, vendors: Record<string, unknown>[], machinists?: MachinistRecord[], usedStepIds: readonly string[] = []): PartRecord {
  const result = planning(before, proposed, vendors, machinists, usedStepIds)
  const history = vendorHistoryOf(before)
  const portions = portionsOf(before)
  if (!history.length && !portions.length) return result
  return { ...result, ppc: { ...result.ppc, ...(history.length ? { vendorHistory: history } : {}), ...(portions.length && result.ppc.route === 'Vendor' ? { portions } : {}) } }
}

// What a sheet save may carry, so nothing unknown is stored. A key not listed is still accepted when it is
// stored unchanged on the part, so records written by earlier versions stay saveable.
const PPC_KEYS = ['route', 'vendor', 'portions', 'material', 'operations', 'vendorHistory']
const VENDOR_KEYS = ['selectedVendorCodes', 'rfqSubject', 'rfqBody', 'rfqSentAt', 'rfqSentTo', 'quotes', 'winningVendorCode', 'winnerChosenAt', 'orderSentAt', 'orderDate', 'deliveryStatus', 'poNumber', 'receivedDate', 'revisedDate', 'sourcing', 'orderQty', 'poQty', 'reorder', 'cancelRequest', 'rfqCancelRequests', 'rfqTermsByVendor', 'poTerms', 'returnedMaterialQty']
const QUOTE_KEYS = ['vendorCode', 'price', 'expectedDate', 'reference']
const MATERIAL_KEYS = ['supplier', 'price', 'orderDate', 'expectedDate', 'status', 'assignedMachinist']
const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
function onlyKnownKeys(partNo: string, value: Record<string, unknown>, allowed: readonly string[], stored?: unknown) {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key) && !same(value[key], record(stored)?.[key]))
  if (unknown) throw new DomainError('invalid', `${partNo}: "${unknown}" is not a field of the PPC sheet.`)
}
/** Throws the input standard's message for one part, naming the part. */
const check = (partNo: string, message: string | undefined) => { if (message) throw new DomainError('invalid', `${partNo}: ${message}`) }
const optionalText = (value: unknown) => value === undefined || value === null ? '' : value
const isText = (value: unknown): value is string => typeof value === 'string'

function planning(before: PartRecord, proposed: PartRecord, vendors: Record<string, unknown>[], machinists?: MachinistRecord[], usedStepIds: readonly string[] = []): PartRecord {
  const submittedPpc = record(proposed.ppc)
  if (!submittedPpc) throw new DomainError('invalid', `${before.partNo}: the PPC details are missing.`)
  onlyKnownKeys(before.partNo, submittedPpc, PPC_KEYS, before.ppc)
  const route = submittedPpc.route
  if (!['Unassigned', 'In-house', 'Vendor'].includes(String(route))) throw new DomainError('invalid', 'Choose Unassigned, In-house, or Vendor.')
  if (before.ppc.route !== route) {
    const lock = routeLockReason(before)
    if (lock) throw new DomainError('conflict', `${before.partNo}: ${lock}`)
    const ppc = route === 'Vendor' ? { route, vendor: defaultVendor() } : route === 'In-house' ? { route, material: defaultMaterial() } : { route: 'Unassigned' }
    const candidate = route === 'Vendor' ? { route, vendor: proposed.ppc.vendor ?? defaultVendor() } : route === 'In-house' ? { route, material: proposed.ppc.material ?? defaultMaterial() } : ppc
    // Validate against a clean route so old actions are cleared but newly entered fields survive.
    return planning({ ...before, ppc }, { ...proposed, ppc: candidate }, vendors, machinists)
  }
  if (route === 'Vendor') {
    const old = before.ppc.vendor as VendorFlow | undefined
    const submitted = record(proposed.ppc.vendor) as VendorFlow | undefined
    if (!submitted || !Array.isArray(submitted.selectedVendorCodes) || !Array.isArray(submitted.quotes)) throw new DomainError('invalid', 'Vendor route details are missing.')
    onlyKnownKeys(before.partNo, submitted as unknown as Record<string, unknown>, VENDOR_KEYS, old)
    if (!submitted.selectedVendorCodes.every((code) => isText(code) && code.length <= 40)) throw new DomainError('invalid', 'Choose vendors from the directory.')
    for (const [field, label, max] of [['rfqSubject', 'RFQ subject', 200], ['rfqBody', 'RFQ message', 2000]] as const) {
      const value = optionalText(submitted[field])
      if (!isText(value)) throw new DomainError('invalid', `${before.partNo}: ${label} must be text.`)
      if (!same(value, optionalText(old?.[field]))) check(before.partNo, field === 'rfqSubject' ? lineIssue(label, value, { max }) : textIssue(label, value, { max }))
    }
    const sourcing = submitted.sourcing ?? 'RFQ'
    if (sourcing !== 'RFQ' && sourcing !== 'Direct') throw new DomainError('invalid', 'Choose RFQ or Direct order.')
    const previous = old?.sourcing ?? 'RFQ'
    if (sourcing !== previous && old?.orderSentAt) throw new DomainError('forbidden', 'The sent purchase order is final.')
    // The chosen vendor stays until the Director cancels it; its price and date may still be completed before the PO.
    const chosen = old?.winningVendorCode
    if (chosen && sourcing !== previous) throw new DomainError('forbidden', `${before.partNo}: ${CHOSEN_VENDOR_LOCK}`)
    const direct = sourcing === 'Direct'
    // A direct order may follow RFQs (their record stays). Going back to quotations drops the agreed price
    // and brings back every vendor who already had the RFQ.
    const asked = Object.keys(old?.rfqSentTo ?? {})
    const flow: VendorFlow = previous === 'Direct' && !direct && !old?.orderSentAt
      ? { ...submitted, quotes: [], winningVendorCode: undefined, selectedVendorCodes: [...new Set([...asked, ...submitted.selectedVendorCodes.filter(Boolean)])] }
      : submitted
    const codes = flow.selectedVendorCodes.filter(Boolean)
    if (codes.length > 5 || new Set(codes).size !== codes.length) throw new DomainError('invalid', `${before.partNo}: choose no more than five distinct vendors.`)
    if (direct && codes.length > 1) throw new DomainError('invalid', `${before.partNo}: a direct order uses one vendor.`)
    if (codes.some((code) => !vendors.some((vendor) => vendor.code === code))) throw new DomainError('invalid', 'Choose vendors from the directory.')
    // Vendors already on the part may since have been deleted; only newly chosen ones must be active.
    const added = codes.filter((code) => !old?.selectedVendorCodes?.includes(code))
    if (added.some((code) => !vendorActive(vendors.find((vendor) => vendor.code === code)))) throw new DomainError('invalid', 'This vendor was deleted. Choose an active vendor.')
    if (!direct && asked.some((code) => !codes.includes(code))) throw new DomainError('invalid', 'A vendor who received the RFQ cannot be removed from this route.')
    if (flow.winningVendorCode !== undefined && !isText(flow.winningVendorCode)) throw new DomainError('invalid', 'Choose the winning vendor from the RFQ recipients.')
    for (const key of SERVER_FLOW_KEYS) if (!same(flow[key], old?.[key])) throw new DomainError('forbidden', `${key} is set only by the server.`)
    for (const key of ['rfqTermsByVendor', 'poTerms'] as const) if (!same(flow[key], old?.[key])) throw new DomainError('forbidden', `${key} is set only by vendor mail.`)
    if (flow.returnedMaterialQty !== old?.returnedMaterialQty) {
      const actual = flow.returnedMaterialQty
      if (!old?.orderSentAt || old.poTerms?.material.source !== 'house') throw new DomainError('forbidden', 'A house-supplied purchase order is required to record returned material.')
      if (typeof actual !== 'number' || !Number.isFinite(actual) || actual < 0 || actual > old.poTerms.material.quantity) throw new DomainError('invalid', 'Enter a returned material quantity between zero and the supplied quantity.')
    }
    for (const key of QUALITY_FLOW_KEYS) if (!same(flow[key], old?.[key])) throw new DomainError('forbidden', `${key} is set only by Quality returns.`)
    // PPC's quantity for the next purchase order: a whole number of pieces, fixed once the order went out.
    if (flow.poQty === null) delete flow.poQty
    if (!same(flow.poQty, old?.poQty)) {
      if (old?.orderSentAt) throw new DomainError('forbidden', 'The sent purchase order is final.')
      if (flow.poQty !== undefined && (typeof flow.poQty !== 'number' || !Number.isInteger(flow.poQty) || flow.poQty < 1 || flow.poQty > MAX_PO_QTY)) throw new DomainError('invalid', `${before.partNo}: the quantity for this order must be a whole number from 1 to ${MAX_PO_QTY}.`)
    }
    // Prices and dates are checked as the input standard says when they are new or changed; a value stored
    // earlier is kept as it is, so an old record never makes the part unsaveable.
    const quoted = new Set<string>()
    const quotes = flow.quotes.map((raw) => {
      const quote = record(raw)
      if (!quote || !isText(quote.vendorCode) || !isText(optionalText(quote.price)) || !isText(optionalText(quote.expectedDate)) || !isText(optionalText(quote.reference))) throw new DomainError('invalid', `${before.partNo}: a quotation is incomplete.`)
      const stored = old?.quotes?.find((item) => item.vendorCode === quote.vendorCode)
      onlyKnownKeys(before.partNo, quote, QUOTE_KEYS, stored)
      if (quoted.has(quote.vendorCode)) throw new DomainError('invalid', `${before.partNo}: a vendor has one quotation.`)
      quoted.add(quote.vendorCode)
      if (stored && same(quote, stored)) return stored
      const price = String(optionalText(quote.price)).trim(), expectedDate = String(optionalText(quote.expectedDate)).trim()
      if (price && price !== (stored?.price ?? '').trim()) check(before.partNo, moneyIssue(price, { label: 'Unit price' }))
      if (expectedDate && expectedDate !== (stored?.expectedDate ?? '').trim()) check(before.partNo, dueDayIssue(expectedDate, 'Delivery date'))
      const reference = cleanLine(String(optionalText(quote.reference)))
      if (reference && reference !== (stored?.reference ?? '')) check(before.partNo, quotationRefIssue(reference))
      const { reference: _, ...rest } = quote
      return { ...rest, vendorCode: quote.vendorCode, price, expectedDate, ...(reference ? { reference } : {}) } as VendorFlow['quotes'][number]
    })
    flow.quotes = quotes
    // After a direct order is sent, its unit price may still be filled in (or corrected, with a reason); it is internal and never re-sent.
    const terms = (items: VendorFlow['quotes']) => direct ? items.map((quote) => quote.vendorCode === old?.winningVendorCode ? { ...quote, price: '' } : quote) : items
    if (old?.orderSentAt && (!same(terms(flow.quotes), terms(old.quotes)) || flow.winningVendorCode !== old.winningVendorCode)) throw new DomainError('forbidden', 'The sent purchase order is final.')
    for (const quote of flow.quotes) {
      if (!codes.includes(quote.vendorCode)) throw new DomainError('invalid', direct ? 'A direct-order price belongs to the chosen vendor.' : 'A quotation needs a vendor who received the RFQ.')
      if (!direct && !flow.rfqSentTo?.[quote.vendorCode]) throw new DomainError('invalid', 'A quotation needs a vendor who received the RFQ.')
    }
    // A direct order's vendor wins as soon as it is chosen, priced or not; the server decides, not the client.
    if (direct && !old?.orderSentAt) flow.winningVendorCode = codes[0] || undefined
    if (chosen && (flow.winningVendorCode !== chosen || !codes.includes(chosen))) throw new DomainError('forbidden', `${before.partNo}: ${CHOSEN_VENDOR_LOCK}`)
    if (flow.winningVendorCode && (!codes.includes(flow.winningVendorCode) || (!direct && !flow.quotes.some((quote) => quote.vendorCode === flow.winningVendorCode && quote.price)))) throw new DomainError('invalid', 'The winning vendor needs a recorded price.')
    if (!DELIVERY_STATUSES.includes(flow.deliveryStatus)) throw new DomainError('invalid', 'Invalid delivery status.')
    if (flow.deliveryStatus === 'Partially received' && old?.deliveryStatus !== 'Partially received') throw new DomainError('forbidden', 'Use Add arrival to record a partial receipt.')
    if (old && arrivalLots(before, old).some((lot) => lot.requestId) && flow.deliveryStatus !== old.deliveryStatus) throw new DomainError('forbidden', 'Use Add arrival or void an uninspected arrival to change the receipt status.')
    if (!old?.orderSentAt && flow.deliveryStatus !== 'Not ordered') throw new DomainError('invalid', 'Delivery tracking begins after the order is sent.')
    if (old?.orderSentAt && flow.deliveryStatus === 'Not ordered') throw new DomainError('invalid', 'A sent purchase order is Ordered or Received.')
    if (flow.deliveryStatus === 'Received' && old?.poTerms?.material.source === 'house' && (flow.returnedMaterialQty ?? 0) < (old.poTerms.material.expectedReturn ?? 0)) throw new DomainError('invalid', 'Record the expected leftover material return before marking the parts Received.')
    // The vendor's revised day belongs to a sent order; once the parts are received it no longer changes.
    if (flow.revisedDate !== undefined && flow.revisedDate !== null && !isText(flow.revisedDate)) throw new DomainError('invalid', 'Revised date must be a real date.')
    const revisedDate = flow.revisedDate?.trim() || undefined
    if (revisedDate !== (old?.revisedDate || undefined)) {
      if (revisedDate) check(before.partNo, dayIssue(revisedDate, 'Revised date'))
      if (!old?.orderSentAt) throw new DomainError('invalid', 'A revised date follows a sent purchase order.')
      if (old.deliveryStatus === 'Received' && flow.deliveryStatus === 'Received') throw new DomainError('forbidden', 'The parts were received, so the date is final.')
      if (revisedDate) {
        check(before.partNo, dueDayIssue(revisedDate, 'Revised date'))
        if (old.orderDate && revisedDate < old.orderDate) check(before.partNo, `Revised date cannot be before the order date (${old.orderDate}).`)
      }
    }
    // Received is stamped with the India day PPC records it; moving back clears it.
    const receivedDate = flow.deliveryStatus !== 'Received' ? undefined : old?.deliveryStatus === 'Received' ? old.receivedDate : istDay(new Date())
    // A request to cancel an order ends once its parts are received.
    const cancelRequest = flow.deliveryStatus === 'Received' ? undefined : old?.cancelRequest
    const { winnerChosenAt: _submitted, winningVendorCode, sourcing: _sourcing, revisedDate: _revised, receivedDate: _received, cancelRequest: _request, rfqCancelRequests: _rfqRequests, ...vendor } = flow
    // A request to withdraw an RFQ ends once that vendor wins or the part goes direct.
    const rfqCancelRequests = openRfqRequests({ ...flow, winningVendorCode, sourcing: direct ? 'Direct' : flow.sourcing }, old?.rfqCancelRequests)
    const chosenAt = !winningVendorCode ? undefined : winningVendorCode === old?.winningVendorCode ? old?.winnerChosenAt : new Date().toISOString()
    return { ...proposed, ppc: { route, vendor: { ...vendor, selectedVendorCodes: codes, ...(winningVendorCode ? { winningVendorCode } : {}), ...(direct ? { sourcing } : {}), ...(chosenAt ? { winnerChosenAt: chosenAt } : {}), ...(revisedDate ? { revisedDate } : {}), ...(receivedDate ? { receivedDate } : {}), ...(cancelRequest ? { cancelRequest } : {}), ...(rfqCancelRequests ? { rfqCancelRequests } : {}) } } }
  }
  if (route === 'In-house') {
    const material = record(proposed.ppc.material) as MaterialFlow | undefined
    if (!material || !['Needed', 'Ordered', 'Received'].includes(material.status)) throw new DomainError('invalid', 'Invalid raw-material status.')
    const stored = before.ppc.material as MaterialFlow | undefined
    onlyKnownKeys(before.partNo, material as unknown as Record<string, unknown>, MATERIAL_KEYS, stored)
    const text = (key: Exclude<keyof MaterialFlow, 'status'>) => {
      const value = optionalText(material[key])
      if (!isText(value)) throw new DomainError('invalid', `${before.partNo}: raw-material details must be text.`)
      return { value, changed: !same(value, optionalText(stored?.[key])) }
    }
    const supplier = text('supplier'), price = text('price'), orderDate = text('orderDate'), expectedDate = text('expectedDate'), assigned = text('assignedMachinist')
    if (assigned.value && material.status !== 'Received') throw new DomainError('invalid', 'Receive raw material before assigning a Mechanist.')
    const previous = stored?.assignedMachinist
    if (machinists && assigned.value && assigned.value !== previous && !machinists.some((person) => !person.removedAt && person.name === assigned.value)) throw new DomainError('invalid', 'Choose a Mechanist from the machinist roster.')
    if (supplier.changed) check(before.partNo, lineIssue('Material supplier', supplier.value, { max: LIMITS.name }))
    if (price.changed && price.value.trim()) check(before.partNo, moneyIssue(price.value, { label: 'Material price' }))
    if (orderDate.changed && orderDate.value.trim()) check(before.partNo, dayIssue(orderDate.value.trim(), 'Material order date'))
    if (expectedDate.changed && expectedDate.value.trim()) {
      check(before.partNo, dueDayIssue(expectedDate.value.trim(), 'Material expected date'))
      if (orderDate.value.trim() && expectedDate.value.trim() < orderDate.value.trim()) check(before.partNo, 'Material expected date cannot be before the order date.')
    }
    const cleaned: MaterialFlow = {
      ...material,
      supplier: supplier.changed ? cleanLine(supplier.value) : supplier.value,
      price: price.value.trim(), orderDate: orderDate.value.trim(), expectedDate: expectedDate.value.trim(), status: material.status, assignedMachinist: assigned.value,
    }
    // Older clients may omit this newer field while saving material; that must not erase a plan.
    const submittedOperations = submittedPpc.operations === undefined ? before.ppc.operations : submittedPpc.operations
    const operations = submittedOperations === undefined ? [] : validateOperations(before.partNo, submittedOperations, Array.isArray(before.ppc.operations) ? before.ppc.operations : [], usedStepIds)
    return { ...proposed, ppc: { route, material: cleaned, ...(operations.length ? { operations } : {}) } }
  }
  return { ...proposed, ppc: { route: 'Unassigned' } }
}

/**
 * Quality's "parts received" notice for one machine and IST day lists the parts with pieces received
 * today that are still received; each change refreshes it, and withdrawing the last one closes it.
 * Pieces Assembly sent back are not receipts: they have their own "assembly issue" notice.
 */
export async function syncDeliveredNotice(client: pg.PoolClient, state: WorkflowState, machineCode: string, now = new Date()) {
  const machine = state.machines.find((item) => item.code === machineCode && item.status === 'Active')
  if (!machine) return
  const today = istDay(now)
  const partNos = state.parts.filter((part) => part.machineCode === machineCode && part.quality?.lots.some((lot) => !lot.voidedAt && lot.supersededByRev === undefined && lot.source !== 'Assembly issue' && dayOf(lot.deliveredAt) === today)).map((part) => part.partNo)
  const notice = handoffs.partsDelivered(machine, partNos, today)
  if (partNos.length) await notify(client, notice, { refresh: true })
  else await resolveNotices(client, notice.dedupeKey!)
}

/** Vendor-flow fields the quotation sheet owns (quotations:write); every other PPC field is planning (parts.planning:write). */
const QUOTE_TERMS = ['sourcing', 'selectedVendorCodes', 'quotes', 'winningVendorCode', 'winnerChosenAt', 'rfqSubject', 'rfqBody'] as const
function changedAreas(before: PartRecord, after: PartRecord) {
  const terms = (part: PartRecord) => part.ppc.route === 'Vendor' ? Object.fromEntries(QUOTE_TERMS.map((key) => [key, record(part.ppc.vendor)?.[key]])) : {}
  const rest = (part: PartRecord) => ({ ...part.ppc, vendor: part.ppc.vendor && Object.fromEntries(Object.entries(part.ppc.vendor).filter(([key]) => !(QUOTE_TERMS as readonly string[]).includes(key))) })
  return { quotation: before.ppc.route === after.ppc.route && !same(terms(before), terms(after)), planning: !same(rest(before), rest(after)) || before.batchPriority !== after.batchPriority }
}

/** PPC's priority for the order, checked; the Designer's own value means none, so the order follows the Designer again. */
function batchPriorityOf(before: PartRecord, proposed: PartRecord): PartRecord['batchPriority'] {
  const raw: unknown = proposed.batchPriority
  if (raw === undefined || raw === null || raw === '') return undefined
  const value = typeof raw === 'string' ? priorityOf(raw) : undefined
  if (!value) throw new DomainError('invalid', `${before.partNo}: ${priorityIssue(String(raw))}`)
  return value === before.priority ? undefined : value
}

/** What a sheet save may change on an order on hold: whether the vendor's parts were received, and the vendor's revised day. */
const RECEIVING_KEYS = ['deliveryStatus', 'revisedDate', 'receivedDate', 'cancelRequest', 'rfqCancelRequests', 'returnedMaterialQty']
const withoutReceiving = (part: PartRecord) => ({
  ...part, revision: undefined,
  ppc: { ...part.ppc, vendor: record(part.ppc.vendor) && Object.fromEntries(Object.entries(record(part.ppc.vendor)!).filter(([key]) => !RECEIVING_KEYS.includes(key))) },
})

/** Parts in a vendor email being handed to the mail service right now (or whose send was cut off): their terms wait for its outcome. */
async function partsBeingSent(client: pg.PoolClient) {
  const ids = new Set<string>()
  for (const kind of ['RFQ', 'ORDER']) {
    const { rows } = await client.query<{ status: string; data: { lines?: { partId: string }[] } }>("select * from workflow_mail_dispatches where kind=$1 and status in ('sending')", [kind])
    for (const row of rows) if (row.status === 'sending') for (const line of row.data.lines ?? []) ids.add(line.partId)
  }
  return ids
}

/** Operation ids this part used before, in machine jobs, PPC's queue priorities or the legacy machinist plan: never handed out again. */
export function usedStepIds(state: WorkflowState, part: PartRecord): string[] {
  const prefix = `${part.id}/`
  const ids = new Set([...part.retiredStepIds ?? [], ...Object.keys(state.machineJobs ?? {}).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))])
  for (const entry of Object.values(state.machinePriorities ?? {})) for (const edge of entry.edges) for (const key of [edge.before, edge.after]) if (key.startsWith(prefix)) ids.add(key.slice(prefix.length))
  for (const item of state.operationQueues?.[part.machineCode]?.items ?? []) if (item.partId === part.id && item.stepId) ids.add(item.stepId)
  return [...ids]
}

/**
 * PPC and quotation sheet saves on an order's parts; the Designer saves model parts (design.ts saveDesignParts).
 * Only an Active order's parts change, apart from receiving on an order on hold. Vendors, quotations and the winner need quotations:write; the route,
 * raw material and receiving need parts.planning:write.
 */
/**
 * `operationAssignments` sets each operation's physical machine with the route (operation sheet); a change bumps
 * the part's revision, so the part revision guards assignments too. `reinspect` lists the parts whose save may
 * withdraw an In-house machining lot from Quality (an operation added after machining finished), with the Quality
 * revision PPC reviewed; without it such a save is refused.
 */
export async function saveParts(pool: pg.Pool, auth: AuthContext, input: { sheet: 'PPC' | 'Quotation'; parts: PartRecord[]; reason: string; operationAssignments?: { partId: string; assignments: (Omit<JobAssignment, 'stepId'> & { index: number })[] }[]; reinspect?: { partId: string; qualityRevision: number }[] }) {
  const permission = input.sheet === 'Quotation' ? 'quotations:write' : 'parts.planning:write'
  if (!auth.permissions.includes(permission)) throw new DomainError('forbidden', `Missing permission: ${permission}.`)
  // A reason is checked whenever one is given, and stored cleaned.
  if (input.reason.trim()) { const problem = reasonIssue(input.reason); if (problem) throw new DomainError('invalid', problem) }
  const reason = cleanLine(input.reason)
  if (!input.parts.length || input.parts.length > 500) throw new DomainError('invalid', 'Save between 1 and 500 parts.')
  return withLockedState(pool, async (state, _version, client) => {
    const parts = [...state.parts]
    const events: Record<string, unknown>[] = []
    // One Save all is one entry in the sheet history, however many parts it touched.
    const batchId = randomUUID()
    // Machines where a save handed pieces to Quality or withdrew them.
    const deliveries = new Set<string>()
    let sending: Set<string> | undefined
    for (const proposed of input.parts) {
      const index = parts.findIndex((part) => part.id === proposed.id)
      if (index < 0) throw new DomainError('not_found', `Part ${proposed.id} no longer exists.`)
      const before = parts[index]
      if ((proposed.revision ?? 0) !== (before.revision ?? 0)) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      if (proposed.id !== before.id || proposed.machineCode !== before.machineCode || proposed.kind !== before.kind) throw new DomainError('invalid', 'A part cannot move between machines or lists.')
      // Vendors are not told about a hold, so PPC still records what arrives on an order on hold; nothing else changes.
      const held = state.machines.find((machine) => machine.code === before.machineCode)?.status === 'On hold'
      if (!held) assertOrderActive(state, before.machineCode)
      // A view-only user round-trips public metadata; hidden Drive IDs remain server-owned.
      const visible = withoutPdfDownloads(before, auth)
      if (DESIGN_FIELDS.some((field) => !same(proposed[field], visible[field]) && !same(proposed[field], before[field]))) throw new DomainError('forbidden', 'PPC cannot edit Designer fields.')
      if (before.kind !== 'MFG' || !before.drawing) throw new DomainError('forbidden', 'PPC can update only MFG parts with drawings.')
      const { batchPriority: _stored, ...rest } = before
      const batchPriority = batchPriorityOf(before, proposed)
      const planning: PartRecord = { ...rest, ...(batchPriority ? { batchPriority } : {}), ppc: structuredClone(proposed.ppc) }
      if (!auth.permissions.includes('drawings:download') && before.ppc.route === 'Vendor' && planning.ppc?.route === 'Vendor') {
        const stored = before.ppc.vendor as VendorFlow | undefined, submitted = record(planning.ppc.vendor) as VendorFlow | undefined
        // Saving an unrelated cell must not replace hidden links in custom RFQ wording.
        for (const field of ['rfqBody', 'rfqSubject'] as const) if (stored && submitted && same(submitted[field], withoutPdfDownloads(stored[field], auth))) submitted[field] = stored[field]
      }
      const candidate = validatePlanning(before, planning, state.vendors, state.machinists ?? [], usedStepIds(state, before))
      const started = Object.entries(state.machineJobs ?? {}).some(([key, work]) => key.startsWith(`${before.id}/`) && work.status !== 'Queued')
      const oldSteps = (before.ppc.operations ?? []) as OperationStep[], nextSteps = (candidate.ppc.operations ?? []) as OperationStep[]
      const appended = started && before.ppc.route === 'In-house' && candidate.ppc.route === 'In-house' && nextSteps.length > oldSteps.length
        && oldSteps.every((step, index) => same(step, nextSteps[index]))
      if (started && !appended && (before.ppc.route !== candidate.ppc.route || !same(oldSteps, nextSteps)))
        throw new DomainError('conflict', `${before.partNo} has machine work history. Its route and operation times cannot change.`)
      const previousMachinist = before.ppc.route === 'In-house' ? (before.ppc.material as MaterialFlow | undefined)?.assignedMachinist ?? '' : ''
      const proposedMachinist = candidate.ppc.route === 'In-house' ? (candidate.ppc.material as MaterialFlow | undefined)?.assignedMachinist ?? '' : ''
      if (proposedMachinist && proposedMachinist !== previousMachinist) throw new DomainError('forbidden', 'PPC machinist assignment is currently unavailable.')
      validatePart(candidate, parts, proposed.id)
      const changes = fieldChanges(before, candidate)
      if (!changes.length) continue
      if (held && !same(withoutReceiving(before), withoutReceiving(candidate))) assertOrderActive(state, before.machineCode)
      const areas = changedAreas(before, candidate)
      for (const [changed, needed] of [[areas.quotation, 'quotations:write'], [areas.planning, 'parts.planning:write']] as const) {
        if (changed && !auth.permissions.includes(needed)) throw new DomainError('forbidden', `Missing permission: ${needed}.`)
      }
      // A sheet save never changes terms an email is carrying to a vendor at this moment.
      sending ??= await partsBeingSent(client)
      if (sending.has(before.id)) throw new DomainError('conflict', `An email with ${before.partNo} is being sent, or its delivery is uncertain. Wait for the result, or settle it after checking the sending mailbox, then save again.`)
      const corrections = partCorrections(before, candidate)
      if (corrections.length && !reason) throw new DomainError('invalid', `Enter a reason before correcting ${corrections[0]} on ${before.partNo}.`)
      const at = new Date().toISOString()
      // Received hands the pieces to Quality as a lot; undoing it withdraws an uninspected lot.
      const delivery = applyDelivery(before, candidate, { id: auth.userId, name: auth.displayName }, at, reason)
      if (delivery.created || delivery.voided) deliveries.add(before.machineCode)
      let delivered = delivery.part
      if (appended) {
        const current = liveLots(before).filter((lot) => lot.source === 'In-house machining')
        if (current.length) {
          const code = assemblyCodeOf(before.partNo)
          if (buildsOf(state, before.machineCode, code).length)
            throw new DomainError('conflict', `${before.partNo} is already in Assembly. Correct its Assembly build before adding an operation.`)
          const quality = before.quality!
          const reviewed = input.reinspect?.find((item) => item.partId === before.id)
          if (!reviewed) throw new DomainError('conflict', `${before.partNo} has pieces with Quality. Review the reinspection in the save summary before adding an operation.`)
          if (reviewed.qualityRevision !== quality.revision) throw new DomainError('conflict', `Quality updated ${before.partNo} after you reviewed it. Refresh and review the reinspection again.`)
          if (quality.reworks.length || quality.issues.length || quality.reorderBacklog?.qty || current.some((lot) =>
            (lot.verdict?.counts.rework ?? 0) > 0 || (lot.verdict?.counts.reject ?? 0) > 0))
            throw new DomainError('conflict', `${before.partNo} has Quality rework, rejection, or return history. Correct that flow before adding an operation.`)
          const ids = new Set(current.map((lot) => lot.id))
          const newStepId = nextSteps[nextSteps.length - 1].id!
          delivered = { ...delivered, quality: { ...quality, revision: quality.revision + 1,
            lots: quality.lots.map((lot) => ids.has(lot.id) ? { ...lot, supersededAt: at, supersededBy: auth.displayName, supersededByStepId: newStepId } : lot) } }
          const approved = current.reduce((sum, lot) => sum + (lot.verdict?.counts.ok ?? 0), 0)
          changes.push({ field: 'Quality handoff', before: approved ? `${approved} pcs approved` : 'Awaiting inspection', after: `Superseded by operation ${nextSteps.length}; reinspection required` })
        }
      }
      const after = { ...delivered, revision: (before.revision ?? 0) + 1 }
      parts[index] = after
      const event = { id: randomUUID(), batchId, partId: before.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason, changes }
      events.push(event)
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
    }
    for (const code of deliveries) await syncDeliveredNotice(client, { ...state, parts }, code)
    const machineJobs = { ...state.machineJobs }
    if (input.operationAssignments) {
      if (input.sheet !== 'PPC' || input.operationAssignments.length !== input.parts.length || new Set(input.operationAssignments.map((item) => item.partId)).size !== input.parts.length)
        throw new DomainError('invalid', 'Review assignments for every changed part.')
      const changed = { ...state, parts }
      // One plan for the whole save: every part's assignments are checked against it.
      const plan = machinePlan(changed)
      const label = (machineId?: string | null) => state.shopMachines?.find((machine) => machine.id === machineId)?.code ?? 'No machine'
      for (const item of input.operationAssignments) {
        const index = parts.findIndex((candidate) => candidate.id === item.partId)
        const part = parts[index]
        if (!part || !input.parts.some((candidate) => candidate.id === item.partId)) throw new DomainError('invalid', 'Assignment part is not in this sheet save.')
        const steps = (part.ppc.operations ?? []) as OperationStep[]
        if (item.assignments.length !== steps.length || new Set(item.assignments.map((assignment) => assignment.index)).size !== steps.length)
          throw new DomainError('invalid', 'Review every operation before saving assignments.')
        if (!steps.length) continue
        const named = item.assignments.map((assignment) => ({ stepId: steps[assignment.index]?.id ?? '', machineId: assignment.machineId }))
        const ops = applyPartAssignments(changed, part.id, named, auth.displayName, machineJobs, plan)
        if (!ops.length) continue
        const changes = ops.map((op) => {
          const job = plan.jobs.find((candidate) => candidate.partId === part.id && candidate.index === op - 1)!
          const next = named.find((assignment) => assignment.stepId === job.stepId)!
          return { field: `Operation ${op} machine`, before: label(job.machineId), after: label(next.machineId) }
        })
        // The part revision guards assignments as well as the route: bump it once per save.
        const original = state.parts.find((candidate) => candidate.id === part.id)!
        if ((part.revision ?? 0) === (original.revision ?? 0)) parts[index] = { ...part, revision: (part.revision ?? 0) + 1 }
        const event = { id: randomUUID(), batchId, partId: part.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at: new Date().toISOString(), reason, changes }
        events.push(event)
        await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
      }
    }
    return { state: { ...state, parts, machineJobs, audit: [...events, ...state.audit] }, result: { parts: input.parts.map((part) => parts.find((saved) => saved.id === part.id)), events } }
  })
}
