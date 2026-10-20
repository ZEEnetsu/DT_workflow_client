import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { partNumberPattern } from '../../../shared/domain/orders.js'
import type { AuthContext } from '../../identity/application/identity-service.js'
import { notify, resolveNotices } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { dayOf, istDay } from '../../notifications/domain/time.js'
import { withoutPdfDownloads } from './pdf-access.js'
import { assertDesignInSync, normalizeState } from './models.js'
import { applyDelivery, hasLiveLots, vendorHistoryOf, type ArchivedOrder, type AssemblyBuild, type PartQuality } from './quality.js'
import { partCorrections } from './reason-policy.js'

export interface PartRecord {
  id: string; machineCode: string; kind: 'MFG' | 'STD'; partNo: string; partName: string
  assemblyName: string; priority: 'Urgent' | 'High' | 'Normal'; quantity: number; material: string
  hardening: string; surfaceTreatment: string; drawnBy: string
  drawing?: AttachmentRecord; step?: AttachmentRecord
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
}
/**
 * A model: the design that orders are built from. It owns the one live parts list (state.designParts),
 * the serial prefix and the running serial and order numbers.
 */
export interface ModelRecord {
  code: string; name: string
  /** Serials are the prefix plus a 3-digit number: BPM001. Unique across models. */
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
  drawing?: AttachmentRecord; step?: AttachmentRecord; preview?: AttachmentRecord
  /** The Designer's concurrency token. */
  revision: number
}
export interface AttachmentRecord {
  id: string; name: string; type: 'PDF' | 'STEP' | 'IMAGE'; attachedAt: string; driveFileId?: string
  /** Picture content hash, so re-importing the same workbook leaves the preview unchanged. */
  sha256?: string
}
/** Fields that hold uploaded files; sheet saves never change them. */
export const FILE_FIELDS = ['drawing', 'step', 'preview'] as const
/**
 * A customer order of a model (historically "machine" or "project"). `code` is the order key: the model code
 * for order #1, `${model}-${n}` after that. `name` mirrors the model's name.
 */
export interface MachineRecord {
  projectId?: string; code: string; name: string; status: 'Draft' | 'Active' | 'Completed'; revision?: number
  modelCode?: string; orderNo?: number
  /** Model-level serial numbers of the machines this order builds (1 → BPM001). */
  serials?: number[]
  expectedDeliveryDate?: string; estimatedBudget?: string; codeLocked?: boolean
  client?: { name: string; company: string; email: string; phone: string; gst: string; address: string }
  createdAt?: string; updatedAt?: string; publishedAt?: string; completedAt?: string
}
/** A person PPC can assign in-house work to. Removed machinists stay on record for history. */
export interface MachinistRecord { id: string; employeeId: string; name: string; addedAt: string; addedBy: string; removedAt?: string; removedBy?: string }
export interface WorkflowState {
  version: 3; selectedMachineCode: string; machines: MachineRecord[]; vendors: Record<string, unknown>[]
  importedFiles: Record<string, Record<string, string>>; parts: PartRecord[]
  audit: Record<string, unknown>[]; emails: Record<string, unknown>[]
  /** Absent on workspaces saved before the roster existed. */
  machinists?: MachinistRecord[]
  /** Last purchase-order number issued; the count restarts each calendar year. */
  poCounter?: { year: number; last: number }
  /** Numbers held for single orders not yet sent, so a retry reuses the same number. */
  poReservations?: Record<string, string>
  /** Builds Assembly started or completed, keyed `${machineCode}:${assemblyCode}`. Collecting and Ready are derived. */
  assemblyBuilds?: Record<string, AssemblyBuild>
  /** Filled by normalizeState for workspaces saved before models existed. */
  models?: ModelRecord[]
  designParts?: DesignPart[]
}
/** Deleted vendors stay in the directory so names and history still resolve. */
export const vendorActive = (vendor: Record<string, unknown> | undefined) => !!vendor && !vendor.deletedAt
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

const indiaYear = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' })

/** Issues the next purchase-order number, PO-26-00123: the year, then a 5-digit count that restarts every calendar year (India time). */
export function nextPoNumber(state: WorkflowState, now = new Date()): { state: WorkflowState; poNumber: string } {
  const year = Number(indiaYear.format(now))
  const last = state.poCounter?.year === year ? state.poCounter.last + 1 : 1
  if (last > 99_999) throw new DomainError('conflict', `Purchase-order numbers for ${year} are exhausted.`)
  return { state: { ...state, poCounter: { year, last } }, poNumber: `PO-${String(year).slice(-2)}-${String(last).padStart(5, '0')}` }
}

/** For callers already inside a transaction that holds the workflow lock; a rollback releases the number. */
export async function allocatePoNumber(client: pg.PoolClient, now = new Date()): Promise<string> {
  const row = await client.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1 for update')
  const { state, poNumber } = nextPoNumber(row.rows[0].data, now)
  await client.query('update workflow_state set data=$1, version=$2, updated_at=now() where id=1', [state, row.rows[0].version + 1])
  return poNumber
}

export async function withLockedState<T>(pool: pg.Pool, fn: (state: WorkflowState, version: number, client: pg.PoolClient) => Promise<{ state: WorkflowState; result: T }>, connection?: pg.PoolClient): Promise<T> {
  const client = connection ?? await pool.connect()
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [WORKFLOW_LOCK])
    await client.query('insert into workflow_state(id, data, version, updated_at) values(1, $1, 0, now()) on conflict (id) do nothing', [emptyState()])
    const row = await client.query<{ data: WorkflowState; version: number }>('select data, version from workflow_state where id = 1 for update')
    const current = normalizeState(row.rows[0].data)
    const { state, result } = await fn(current, row.rows[0].version, client)
    const next = normalizeState(state)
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
const fieldChanges = (before: PartRecord, after: PartRecord) => Object.keys(before).filter((key) => key !== 'revision' && !same(before[key as keyof PartRecord], after[key as keyof PartRecord])).map((field) => ({ field, before: JSON.stringify(before[field as keyof PartRecord] ?? null), after: JSON.stringify(after[field as keyof PartRecord] ?? null) }))

export interface VendorFlow {
  selectedVendorCodes: string[]; rfqSubject: string; rfqBody: string; rfqSentAt?: string
  rfqSentTo?: Record<string, string>; quotes: { vendorCode: string; price: string; expectedDate: string }[]
  winningVendorCode?: string; orderSentAt?: string; orderDate: string; deliveryStatus: string; poNumber?: string
  /** Server-set when the winner changes; drives the "order not sent" reminder. */
  winnerChosenAt?: string
  /** 'Direct' orders one vendor at an agreed price without RFQs; absent means the RFQ flow. */
  sourcing?: 'RFQ' | 'Direct'
  /** Server-owned: pieces a re-order asks for; absent means part.quantity. */
  orderQty?: number
  /** Server-owned: set on a fresh order cycle that replaces rejected pieces. */
  reorder?: { lotIds: string[]; startedAt: string; startedBy: string }
}
export interface MaterialFlow { supplier: string; price: string; orderDate: string; expectedDate: string; status: string; assignedMachinist: string }
/** Shape of PartRecord.ppc. `vendorHistory` is server-owned and survives every sheet save. */
export interface PpcFlow { route: 'Unassigned' | 'In-house' | 'Vendor'; vendor?: VendorFlow; material?: MaterialFlow; vendorHistory?: ArchivedOrder[] }
/** Keys of the vendor flow only the server sets: mail actions, and Quality re-orders. */
const SERVER_FLOW_KEYS = ['rfqSentAt', 'rfqSentTo', 'orderSentAt', 'orderDate', 'poNumber'] as const
const QUALITY_FLOW_KEYS = ['orderQty', 'reorder'] as const
export const defaultVendor = (): VendorFlow => ({ selectedVendorCodes: [], rfqSubject: 'Quotation request · {partNo} · {partName}', rfqBody: 'Please quote for this part.', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' })
const defaultMaterial = (): MaterialFlow => ({ supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '' })

/**
 * `machinists` is the roster; when given, a newly assigned Mechanist must be an active member.
 * Archived orders (`ppc.vendorHistory`) always come from `before`, never from the client.
 */
export function validatePlanning(before: PartRecord, proposed: PartRecord, vendors: Record<string, unknown>[], machinists?: MachinistRecord[]): PartRecord {
  const result = planning(before, proposed, vendors, machinists)
  const history = vendorHistoryOf(before)
  return history.length ? { ...result, ppc: { ...result.ppc, vendorHistory: history } } : result
}

function planning(before: PartRecord, proposed: PartRecord, vendors: Record<string, unknown>[], machinists?: MachinistRecord[]): PartRecord {
  const route = proposed.ppc?.route
  if (!['Unassigned', 'In-house', 'Vendor'].includes(String(route))) throw new DomainError('invalid', 'Choose Unassigned, In-house, or Vendor.')
  if (before.ppc.route !== route) {
    if (hasLiveLots(before) || vendorHistoryOf(before).length) throw new DomainError('conflict', `Quality has inspection records for ${before.partNo}, so the route can no longer change.`)
    if ((before.ppc.vendor as VendorFlow | undefined)?.orderSentAt) throw new DomainError('conflict', 'The purchase order was sent, so the route can no longer change.')
    const ppc = route === 'Vendor' ? { route, vendor: defaultVendor() } : route === 'In-house' ? { route, material: defaultMaterial() } : { route: 'Unassigned' }
    const candidate = route === 'Vendor' ? { route, vendor: proposed.ppc.vendor ?? defaultVendor() } : route === 'In-house' ? { route, material: proposed.ppc.material ?? defaultMaterial() } : ppc
    // Validate against a clean route so old actions are cleared but newly entered fields survive.
    return planning({ ...before, ppc }, { ...proposed, ppc: candidate }, vendors, machinists)
  }
  if (route === 'Vendor') {
    const old = before.ppc.vendor as VendorFlow | undefined
    const submitted = proposed.ppc.vendor as VendorFlow | undefined
    if (!submitted || !Array.isArray(submitted.selectedVendorCodes) || !Array.isArray(submitted.quotes)) throw new DomainError('invalid', 'Vendor route details are missing.')
    const sourcing = submitted.sourcing ?? 'RFQ'
    if (sourcing !== 'RFQ' && sourcing !== 'Direct') throw new DomainError('invalid', 'Choose RFQ or Direct order.')
    const previous = old?.sourcing ?? 'RFQ'
    if (sourcing !== previous && old?.orderSentAt) throw new DomainError('forbidden', 'The sent purchase order is final.')
    const direct = sourcing === 'Direct'
    // A direct order may follow RFQs (their record stays). Going back to quotations drops the agreed price
    // and brings back every vendor who already had the RFQ.
    const asked = Object.keys(old?.rfqSentTo ?? {})
    const flow: VendorFlow = previous === 'Direct' && !direct && !old?.orderSentAt
      ? { ...submitted, quotes: [], winningVendorCode: undefined, selectedVendorCodes: [...new Set([...asked, ...submitted.selectedVendorCodes.filter(Boolean)])] }
      : submitted
    const codes = flow.selectedVendorCodes.filter(Boolean)
    if (codes.length > 5 || new Set(codes).size !== codes.length) throw new DomainError('invalid', 'Choose no more than five distinct vendors.')
    if (direct && codes.length > 1) throw new DomainError('invalid', 'A direct order uses one vendor.')
    if (codes.some((code) => !vendors.some((vendor) => vendor.code === code))) throw new DomainError('invalid', 'Choose vendors from the directory.')
    // Vendors already on the part may since have been deleted; only newly chosen ones must be active.
    const added = codes.filter((code) => !old?.selectedVendorCodes?.includes(code))
    if (added.some((code) => !vendorActive(vendors.find((vendor) => vendor.code === code)))) throw new DomainError('invalid', 'This vendor was deleted. Choose an active vendor.')
    if (!direct && asked.some((code) => !codes.includes(code))) throw new DomainError('invalid', 'A vendor who received the RFQ cannot be removed from this route.')
    for (const key of SERVER_FLOW_KEYS) if (!same(flow[key], old?.[key])) throw new DomainError('forbidden', `${key} is set only by the server mail action.`)
    for (const key of QUALITY_FLOW_KEYS) if (!same(flow[key], old?.[key])) throw new DomainError('forbidden', `${key} is set only by Quality returns.`)
    if (old?.orderSentAt && (!same(flow.quotes, old.quotes) || flow.winningVendorCode !== old.winningVendorCode)) throw new DomainError('forbidden', 'The sent purchase order is final.')
    for (const quote of flow.quotes) {
      if (!codes.includes(quote.vendorCode)) throw new DomainError('invalid', direct ? 'A direct-order price belongs to the chosen vendor.' : 'A quotation needs a vendor who received the RFQ.')
      if (!direct && !flow.rfqSentTo?.[quote.vendorCode]) throw new DomainError('invalid', 'A quotation needs a vendor who received the RFQ.')
      if (quote.price && (!Number.isFinite(Number(quote.price)) || Number(quote.price) < 0)) throw new DomainError('invalid', 'Quotation price must be non-negative.')
      if (quote.expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(quote.expectedDate)) throw new DomainError('invalid', 'Quotation delivery date is invalid.')
    }
    // A direct order's vendor wins as soon as its price is agreed; the server decides, not the client.
    if (direct && !old?.orderSentAt) flow.winningVendorCode = codes[0] && flow.quotes.some((quote) => quote.vendorCode === codes[0] && quote.price) ? codes[0] : undefined
    if (flow.winningVendorCode && (!codes.includes(flow.winningVendorCode) || !flow.quotes.some((quote) => quote.vendorCode === flow.winningVendorCode && quote.price))) throw new DomainError('invalid', 'The winning vendor needs a recorded price.')
    if (!old?.orderSentAt && flow.deliveryStatus !== 'Not ordered') throw new DomainError('invalid', 'Delivery tracking begins after the order is sent.')
    if (!['Not ordered', 'Ordered', 'In transit', 'Delayed', 'Delivered'].includes(flow.deliveryStatus)) throw new DomainError('invalid', 'Invalid delivery status.')
    const { winnerChosenAt: _submitted, winningVendorCode, sourcing: _sourcing, ...vendor } = flow
    const chosenAt = !winningVendorCode ? undefined : winningVendorCode === old?.winningVendorCode ? old?.winnerChosenAt : new Date().toISOString()
    return { ...proposed, ppc: { route, vendor: { ...vendor, selectedVendorCodes: codes, ...(winningVendorCode ? { winningVendorCode } : {}), ...(direct ? { sourcing } : {}), ...(chosenAt ? { winnerChosenAt: chosenAt } : {}) } } }
  }
  if (route === 'In-house') {
    const material = proposed.ppc.material as MaterialFlow | undefined
    if (!material || !['Needed', 'Ordered', 'Received'].includes(material.status)) throw new DomainError('invalid', 'Invalid raw-material status.')
    if (material.assignedMachinist && material.status !== 'Received') throw new DomainError('invalid', 'Receive raw material before assigning a Mechanist.')
    const previous = (before.ppc.material as MaterialFlow | undefined)?.assignedMachinist
    if (machinists && material.assignedMachinist && material.assignedMachinist !== previous && !machinists.some((person) => !person.removedAt && person.name === material.assignedMachinist)) throw new DomainError('invalid', 'Choose a Mechanist from the machinist roster.')
    if (material.price && (!Number.isFinite(Number(material.price)) || Number(material.price) < 0)) throw new DomainError('invalid', 'Raw-material price must be non-negative.')
    for (const date of [material.orderDate, material.expectedDate]) if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new DomainError('invalid', 'Raw-material date is invalid.')
    return { ...proposed, ppc: { route, material } }
  }
  return { ...proposed, ppc: { route: 'Unassigned' } }
}

/**
 * Quality's "parts delivered" notice for one machine and IST day lists the parts with pieces delivered
 * today that are still delivered; each change refreshes it, and withdrawing the last one closes it.
 * Pieces Assembly sent back are not deliveries: they have their own "assembly issue" notice.
 */
export async function syncDeliveredNotice(client: pg.PoolClient, state: WorkflowState, machineCode: string, now = new Date()) {
  const machine = state.machines.find((item) => item.code === machineCode && item.status === 'Active')
  if (!machine) return
  const today = istDay(now)
  const partNos = state.parts.filter((part) => part.machineCode === machineCode && part.quality?.lots.some((lot) => !lot.voidedAt && lot.source !== 'Assembly issue' && dayOf(lot.deliveredAt) === today)).map((part) => part.partNo)
  const notice = handoffs.partsDelivered(machine, partNos, today)
  if (partNos.length) await notify(client, notice, { refresh: true })
  else await resolveNotices(client, notice.dedupeKey!)
}

/** PPC and quotation sheet saves on an order's parts; the Designer saves model parts (design.ts saveDesignParts). */
export async function saveParts(pool: pg.Pool, auth: AuthContext, input: { sheet: 'PPC' | 'Quotation'; parts: PartRecord[]; reason: string }) {
  if (!auth.permissions.includes('parts.planning:write')) throw new DomainError('forbidden', 'Missing permission: parts.planning:write.')
  const reason = input.reason.trim()
  if (!input.parts.length || input.parts.length > 500) throw new DomainError('invalid', 'Save between 1 and 500 parts.')
  return withLockedState(pool, async (state, _, client) => {
    const parts = [...state.parts]
    const events: Record<string, unknown>[] = []
    // One Save all is one entry in the sheet history, however many parts it touched.
    const batchId = randomUUID()
    // Machines where a save handed pieces to Quality or withdrew them.
    const deliveries = new Set<string>()
    for (const proposed of input.parts) {
      const index = parts.findIndex((part) => part.id === proposed.id)
      if (index < 0) throw new DomainError('not_found', `Part ${proposed.id} no longer exists.`)
      const before = parts[index]
      if ((proposed.revision ?? 0) !== (before.revision ?? 0)) throw new DomainError('conflict', `${before.partNo} changed after you opened it. Refresh the list.`)
      if (proposed.id !== before.id || proposed.machineCode !== before.machineCode || proposed.kind !== before.kind) throw new DomainError('invalid', 'A part cannot move between machines or lists.')
      // A view-only user round-trips public metadata; hidden Drive IDs remain server-owned.
      const visible = withoutPdfDownloads(before, auth)
      if (DESIGN_FIELDS.some((field) => !same(proposed[field], visible[field]) && !same(proposed[field], before[field]))) throw new DomainError('forbidden', 'PPC cannot edit Designer fields.')
      if (before.kind !== 'MFG' || !before.drawing) throw new DomainError('forbidden', 'PPC can update only MFG parts with drawings.')
      const planning = { ...before, ppc: structuredClone(proposed.ppc) }
      if (!auth.permissions.includes('drawings:download') && before.ppc.route === 'Vendor' && planning.ppc.route === 'Vendor') {
        const stored = before.ppc.vendor as VendorFlow | undefined, submitted = planning.ppc.vendor as VendorFlow | undefined
        // Saving an unrelated cell must not replace hidden links in custom RFQ wording.
        for (const field of ['rfqBody', 'rfqSubject'] as const) if (stored && submitted && same(submitted[field], withoutPdfDownloads(stored[field], auth))) submitted[field] = stored[field]
      }
      const candidate = validatePlanning(before, planning, state.vendors, state.machinists ?? [])
      validatePart(candidate, parts, proposed.id)
      const changes = fieldChanges(before, candidate)
      if (!changes.length) continue
      const corrections = partCorrections(before, candidate)
      if (corrections.length && !reason) throw new DomainError('invalid', `Enter a reason before correcting ${corrections[0]} on ${before.partNo}.`)
      const at = new Date().toISOString()
      // Delivered hands the pieces to Quality as a lot; undoing it withdraws an uninspected lot.
      const delivery = applyDelivery(before, candidate, { id: auth.userId, name: auth.displayName }, at, reason)
      if (delivery.created || delivery.voided) deliveries.add(before.machineCode)
      const after = { ...delivery.part, revision: (before.revision ?? 0) + 1 }
      parts[index] = after
      const event = { id: randomUUID(), batchId, partId: before.id, actor: auth.displayName, actorId: auth.userId, role: 'PPC', at, reason, changes }
      events.push(event)
      await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, event.partId, auth.userId, auth.displayName, event.role, reason, JSON.stringify(changes), event.at])
    }
    for (const code of deliveries) await syncDeliveredNotice(client, { ...state, parts }, code)
    return { state: { ...state, parts, audit: [...events, ...state.audit] }, result: { parts: input.parts.map((part) => parts.find((saved) => saved.id === part.id)), events } }
  })
}
