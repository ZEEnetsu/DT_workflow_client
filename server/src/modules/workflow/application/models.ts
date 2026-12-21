import { DomainError } from '../../../shared/domain/errors.js'
import { compareOrderKeys, modelCodeOf, orderLabel, parseOrderKey } from '../../../shared/domain/orders.js'
import { dayOf } from '../../notifications/domain/time.js'
import { lifecycleOf } from './order-status.js'
import { normalizeMachineCrew, normalizeMachinists } from './machinists.js'
import { normalizeEmployees } from './employees.js'
import { normalizeOperationQueues } from './operation-queue.js'
import type { ArchivedOrder, ReworkBatch } from './quality.js'
import type { AttachmentRecord, DesignPart, MachineRecord, ModelRecord, PartRecord, VendorFlow, WorkflowState } from './state.js'

/** Design fields an order's copy takes from its model part. Files are compared without Drive ids. */
export const DESIGN_TEXT_FIELDS = ['partNo', 'partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy'] as const
export const DESIGN_FILE_FIELDS = ['drawing', 'step', 'dxf', 'preview'] as const

/** The priority an order's copy works to: PPC's for that order, else the Designer's. */
export const partPriority = (part: Pick<PartRecord, 'priority' | 'batchPriority'>) => part.batchPriority ?? part.priority

export const SERIAL_PREFIX = /^[A-Z][A-Z0-9]{1,5}$/
/** 3-BPM5069: the machine's running number, then the model's prefix and code. Numbers run on across the model's orders. */
export const serialLabel = (prefix: string, modelCode: string, serial: number) => `${serial}-${prefix}${modelCode}`

/**
 * A prefix from the name's initials (Bolt Press Machine → BPM); a one-word name gives its first three
 * letters. A prefix already taken by another model gets a digit (BPM2, BPM3…).
 */
export function suggestPrefix(name: string, taken: ReadonlySet<string>, code = '') {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  let base = (words.length > 1 ? words.map((word) => word[0]).join('') : (words[0] ?? '').slice(0, 3)).replace(/^[0-9]+/, '').slice(0, 5)
  if (base.length < 2) base = `M${code}`.slice(0, 5)
  if (!SERIAL_PREFIX.test(base)) base = 'M'
  if (!taken.has(base) && SERIAL_PREFIX.test(base)) return base
  for (let suffix = 2; suffix < 100; suffix++) {
    const candidate = `${base.slice(0, 6 - String(suffix).length)}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  throw new DomainError('conflict', 'Choose a serial prefix for this model.')
}

export const modelOf = (state: WorkflowState, code: string) => (state.models ?? []).find((model) => model.code === code)
export const ordersOf = (state: WorkflowState, modelCode: string) => state.machines.filter((order) => (order.modelCode ?? modelCodeOf(order.code)) === modelCode).sort((a, b) => compareOrderKeys(a.code, b.code))
/**
 * Orders still taking design changes: Draft, Active and On hold, also while deleted, so a restored order carries on
 * with the model's current list. A completed order keeps what it was built with.
 */
export const isOpen = (order: Pick<MachineRecord, 'status' | 'pauses'>) => lifecycleOf(order) !== 'Completed'
export const openOrdersOf = (state: WorkflowState, modelCode: string) => ordersOf(state, modelCode).filter(isOpen)
export const designPartsOf = (state: WorkflowState, modelCode: string) => (state.designParts ?? []).filter((part) => part.modelCode === modelCode)
export const omittedFromOrder = (state: WorkflowState, orderCode: string, designId: string) =>
  (state.omittedDesignParts?.[orderCode] ?? []).includes(designId)

const withoutDrive = ({ driveFileId: _drive, ...file }: AttachmentRecord): AttachmentRecord => file
const fileKey = (file?: AttachmentRecord) => file ? JSON.stringify([file.id, file.name, file.type, file.attachedAt, file.sha256 ?? null, file.originalBytes ?? null, file.storedBytes ?? null]) : ''

/** The model part of an existing copy: design fields only, no Drive ids. */
export function designFrom(part: PartRecord, modelCode: string, id = part.id): DesignPart {
  return {
    id, modelCode, kind: part.kind, partNo: part.partNo, partName: part.partName, assemblyName: part.assemblyName, priority: part.priority,
    quantity: part.quantity, material: part.material, hardening: part.hardening, surfaceTreatment: part.surfaceTreatment, drawnBy: part.drawnBy,
    ...Object.fromEntries(DESIGN_FILE_FIELDS.filter((field) => part[field]).map((field) => [field, withoutDrive(part[field]!)])),
    revision: part.revision ?? 0,
  }
}

/** Takes the model part's design onto the copy; a file that did not change keeps the copy's Drive id. */
export function mergeDesign(copy: PartRecord, design: DesignPart): PartRecord {
  const merged: PartRecord = { ...copy }
  for (const field of DESIGN_TEXT_FIELDS) (merged as unknown as Record<string, unknown>)[field] = design[field]
  for (const field of DESIGN_FILE_FIELDS) {
    const file = design[field], own = copy[field]
    if (!file) delete merged[field]
    else merged[field] = own && own.id === file.id && own.driveFileId ? { ...withoutDrive(file), driveFileId: own.driveFileId } : withoutDrive(file)
  }
  return merged
}

export function sameDesign(copy: PartRecord, design: DesignPart) {
  return copy.kind === design.kind
    && DESIGN_TEXT_FIELDS.every((field) => copy[field] === design[field])
    && DESIGN_FILE_FIELDS.every((field) => fileKey(copy[field]) === fileKey(design[field]))
}

/**
 * Receiving replaced delivery tracking: a Delivered order is Received, dated by the India day of the lot it
 * handed to Quality; In transit and Delayed are Ordered again (Delayed now follows from the due day), and so is
 * a sent order once moved back to Not ordered. Archived orders move too. Rework at a vendor follows the same
 * rules: Delivered is Received on the India day it was marked, In transit is At vendor, and Delayed is At vendor
 * expected back on the day it was marked, so it stays Delayed. Returns the very same part when nothing changes.
 */
export function migrateReceiving(part: PartRecord): PartRecord {
  const lots = part.quality?.lots ?? []
  const migrate = (flow: VendorFlow | undefined): VendorFlow | undefined => {
    const status: string | undefined = flow?.deliveryStatus
    const unsent = status === 'Not ordered' && !!flow?.orderSentAt
    if (!flow || (status !== 'Delivered' && status !== 'In transit' && status !== 'Delayed' && !unsent)) return flow
    if (status !== 'Delivered') return { ...flow, deliveryStatus: 'Ordered' }
    const orderRef = flow.poNumber ?? flow.orderSentAt
    const lot = [...lots].reverse().find((item) => !item.voidedAt && (item.source === 'Delivery' || item.source === 'Replacement') && item.orderRef === orderRef)
    const receivedDate = dayOf(lot?.deliveredAt)
    return { ...flow, deliveryStatus: 'Received', ...(receivedDate ? { receivedDate } : {}) }
  }
  const rework = (batch: ReworkBatch): ReworkBatch => {
    const status: string = batch.status
    if (status === 'Delivered') { const receivedDate = dayOf(batch.statusAt); return { ...batch, status: 'Received', ...(receivedDate ? { receivedDate } : {}) } }
    if (status === 'In transit') return { ...batch, status: 'At vendor' }
    if (status !== 'Delayed') return batch
    const expectedDate = batch.expectedDate ?? dayOf(batch.statusAt)
    return { ...batch, status: 'At vendor', ...(expectedDate ? { expectedDate } : {}) }
  }
  const vendor = migrate(part.ppc.vendor as VendorFlow | undefined)
  const history = Array.isArray(part.ppc.vendorHistory) ? part.ppc.vendorHistory as ArchivedOrder[] : []
  const archived = history.map((order) => { const flow = migrate(order.flow)!; return flow === order.flow ? order : { ...order, flow } })
  const historyChanged = archived.some((order, index) => order !== history[index])
  const batches = part.quality?.reworks ?? []
  const reworks = batches.map(rework)
  const reworksChanged = reworks.some((batch, index) => batch !== batches[index])
  if (vendor === part.ppc.vendor && !historyChanged && !reworksChanged) return part
  return {
    ...part,
    ...(vendor !== part.ppc.vendor || historyChanged ? { ppc: { ...part.ppc, ...(vendor !== part.ppc.vendor ? { vendor } : {}), ...(historyChanged ? { vendorHistory: archived } : {}) } } : {}),
    ...(reworksChanged ? { quality: { ...part.quality!, reworks } } : {}),
  }
}

/**
 * Brings any saved workspace to the current shape. Deterministic and idempotent, and returns the very same
 * object when nothing changes, so it can run on every read and around every write:
 * - every order knows its model and order number, and every model exists (named after its orders, with a
 *   unique serial prefix); an order without serials is one machine;
 * - an order's name mirrors its model's;
 * - every copy follows a model part; copies saved before models existed become the model's parts list;
 * - vendor orders and rework at a vendor use the receiving statuses (migrateReceiving);
 * - every machinist has a machinist ID and a skill list (normalizeMachinists);
 * - every operation has an id and each batch's machinist plan follows its parts (normalizeOperationQueues);
 * - a machine never given a machinist takes the one its older operations named (normalizeMachineCrew).
 */
export function normalizeState(state: WorkflowState): WorkflowState {
  return normalizeMachineCrew(normalizeOperationQueues(normalizeMachinists(normalizeEmployees(normalizeOrders(state)))))
}

function normalizeOrders(state: WorkflowState): WorkflowState {
  let changed = false
  const ordered = [...state.machines].sort((a, b) => compareOrderKeys(a.code, b.code))
  const models = new Map((state.models ?? []).map((model) => [model.code, model]))
  const taken = new Set([...models.values()].map((model) => model.serialPrefix))
  const touchModel = (model: ModelRecord) => { models.set(model.code, model); changed = true }
  const orders = new Map<string, MachineRecord>()

  for (const original of ordered) {
    let order = original
    if (!order.modelCode || !order.orderNo) {
      const { model, orderNo } = parseOrderKey(order.code)
      order = { ...order, modelCode: order.modelCode ?? model, orderNo: order.orderNo ?? orderNo }
    }
    let model = models.get(order.modelCode!)
    if (!model) {
      const serialPrefix = suggestPrefix(order.name, taken, order.modelCode)
      taken.add(serialPrefix)
      model = { code: order.modelCode!, name: order.name, serialPrefix, lastSerial: 0, lastOrderNo: 0, revision: 0, ...(order.createdAt ? { createdAt: order.createdAt } : {}) }
      touchModel(model)
    }
    if (!order.serials) {
      model = { ...model, lastSerial: model.lastSerial + 1 }
      touchModel(model)
      order = { ...order, serials: [model.lastSerial] }
    }
    const lastSerial = Math.max(model.lastSerial, ...order.serials!)
    const lastOrderNo = Math.max(model.lastOrderNo, order.orderNo!)
    if (lastSerial !== model.lastSerial || lastOrderNo !== model.lastOrderNo) { model = { ...model, lastSerial, lastOrderNo }; touchModel(model) }
    if (order.name !== model.name) order = { ...order, name: model.name }
    if (order !== original) changed = true
    orders.set(order.code, order)
  }

  // Copies without a model part: the first copy of each part number becomes the model's part.
  const designParts = [...(state.designParts ?? [])]
  const byNumber = new Map(designParts.map((part) => [`${part.modelCode}:${part.kind}:${part.partNo}`, part]))
  const designIds = new Set(designParts.map((part) => part.id))
  let parts = state.parts
  if (parts.some((part) => !part.designId)) {
    parts = parts.map((part) => {
      if (part.designId) return part
      const modelCode = orders.get(part.machineCode)?.modelCode ?? modelCodeOf(part.machineCode)
      const key = `${modelCode}:${part.kind}:${part.partNo}`
      let design = byNumber.get(key)
      if (!design) {
        design = designFrom(part, modelCode, designIds.has(part.id) ? `${part.id}:model` : part.id)
        designParts.push(design); byNumber.set(key, design); designIds.add(design.id)
      }
      return { ...part, designId: design.id }
    })
    changed = true
  }

  // Every copy knows how many machines its order builds; its required pieces follow from that.
  const unitsOf = new Map([...orders.values()].map((order) => [order.code, order.serials?.length ?? 1]))
  if (parts.some((part) => part.units !== (unitsOf.get(part.machineCode) ?? 1))) {
    parts = parts.map((part) => { const units = unitsOf.get(part.machineCode) ?? 1; return part.units === units ? part : { ...part, units } })
    changed = true
  }

  // Orders and rework saved with delivery statuses move to receiving.
  const received = parts.map(migrateReceiving)
  if (received.some((part, index) => part !== parts[index])) { parts = received; changed = true }

  // Builds saved before machines had serials belong to their order's first machine.
  let assemblyBuilds = state.assemblyBuilds
  if (assemblyBuilds && Object.entries(assemblyBuilds).some(([key, build]) => build.serial === undefined || key !== `${build.machineCode}:${build.assemblyCode}:${build.serial}`)) {
    assemblyBuilds = Object.fromEntries(Object.values(assemblyBuilds).map((build) => {
      const serial = build.serial ?? orders.get(build.machineCode)?.serials?.[0] ?? 1
      return [`${build.machineCode}:${build.assemblyCode}:${serial}`, { ...build, serial }]
    }))
    changed = true
  }

  // Legacy STD rows move to the catalogue and order snapshots without renumbering them.
  const oldStd = designParts.filter((part) => part.kind === 'STD')
  const oldStdCopies = parts.filter((part) => part.kind === 'STD')
  const stdCatalog = [...state.stdCatalog ?? []]
  const stdLines = [...state.stdLines ?? []]
  const legacyStdParts = [...state.legacyStdParts ?? []]
  const legacyStdDesignParts = [...state.legacyStdDesignParts ?? []]
  if (oldStd.length || oldStdCopies.length) {
    for (const design of oldStd) if (!legacyStdDesignParts.some((part) => part.id === design.id)) legacyStdDesignParts.push(design)
    for (const part of state.parts.filter((item) => item.kind === 'STD')) if (!legacyStdParts.some((item) => item.id === part.id)) legacyStdParts.push(part)
    for (const design of oldStd) if (!stdCatalog.some((part) => part.id === design.id)) stdCatalog.push({ id: design.id, modelCode: design.modelCode, partNo: design.partNo, assemblyName: design.assemblyName, category: 'ELEC', description: design.partName, modelNo: '', make: '' })
    for (const part of oldStdCopies) {
      const catalogId = part.designId ?? stdCatalog.find((item) => item.partNo === part.partNo && item.modelCode === modelCodeOf(part.machineCode))?.id
      if (!catalogId || stdLines.some((line) => line.orderCode === part.machineCode && line.catalogId === catalogId)) continue
      const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor as VendorFlow | undefined : undefined
      const orderQty = flow?.orderSentAt && flow.orderQty ? flow.orderQty : part.quantity * (unitsOf.get(part.machineCode) ?? 1)
      const expectedAt = flow?.quotes?.find((quote) => quote.vendorCode === flow.winningVendorCode)?.expectedDate
      stdLines.push({ id: part.id, catalogId, orderCode: part.machineCode, reqQtyPerMachine: part.quantity, inStock: 0, orderQty, revision: part.revision ?? 1,
        ...(flow ? { sourcing: flow.sourcing ?? 'RFQ', rfqVendorCodes: flow.selectedVendorCodes, rfqSentTo: flow.rfqSentTo, quotes: flow.quotes.map((quote) => ({ vendorCode: quote.vendorCode, price: quote.price, expectedAt: quote.expectedDate })), chosenVendorCode: flow.winningVendorCode, poNumber: flow.poNumber, poSentAt: flow.orderSentAt, expectedAt, revisedExpectedAt: flow.revisedDate } : {}),
        ...(flow?.deliveryStatus === 'Received' && flow.receivedDate ? { receipts: [{ id: `${part.id}:legacy-receipt`, quantity: orderQty, receivedAt: flow.receivedDate, actorId: 'legacy', actor: 'Legacy PPC record' }] } : {}),
      })
    }
    parts = parts.filter((part) => part.kind !== 'STD')
    changed = true
  }

  const stdImportedOrders = state.stdImportedOrders ?? [...new Set(stdLines.map((line) => line.orderCode))]
  if (!changed) return state.stdImportedOrders || !stdLines.length ? state : { ...state, stdImportedOrders }
  return {
    ...state,
    machines: state.machines.map((order) => orders.get(order.code) ?? order),
    models: [...models.values()].sort((a, b) => a.code.localeCompare(b.code)),
    designParts: designParts.filter((part) => part.kind !== 'STD'), parts,
    ...(stdCatalog.length ? { stdCatalog } : {}), ...(stdLines.length ? { stdLines } : {}),
    stdImportedOrders,
    ...(legacyStdParts.length ? { legacyStdParts } : {}), ...(legacyStdDesignParts.length ? { legacyStdDesignParts } : {}),
    ...(assemblyBuilds ? { assemblyBuilds } : {}),
  }
}

/**
 * Refuses a write that would leave an open order out of step with its model: every changed copy must equal
 * its model part, and every changed model part must have an equal copy in each open order.
 */
export function assertDesignInSync(before: WorkflowState, after: WorkflowState) {
  if (after === before) return
  const beforeParts = new Map(before.parts.map((part) => [part.id, part]))
  const beforeDesign = new Map((before.designParts ?? []).map((part) => [part.id, part]))
  const design = new Map((after.designParts ?? []).map((part) => [part.id, part]))
  const open = new Map(after.machines.filter(isOpen).map((order) => [order.code, order]))
  const changedDesign = (after.designParts ?? []).filter((part) => beforeDesign.get(part.id) !== part)
  const fail = (partNo: string, key: string) => { throw new DomainError('conflict', `${partNo} on ${orderLabel(key)} is out of step with its model. Refresh and try again.`) }
  for (const part of after.parts) {
    if (!part.designId || !open.has(part.machineCode)) continue
    if (beforeParts.get(part.id) === part && beforeDesign.get(part.designId) === design.get(part.designId)) continue
    const model = design.get(part.designId)
    if (!model || !sameDesign(part, model)) fail(part.partNo, part.machineCode)
  }
  if (!changedDesign.length) return
  const copies = new Set(after.parts.map((part) => `${part.machineCode}:${part.designId}`))
  for (const part of changedDesign) {
    for (const order of open.values()) if ((order.modelCode ?? modelCodeOf(order.code)) === part.modelCode && !omittedFromOrder(after, order.code, part.id) && !copies.has(`${order.code}:${part.id}`)) fail(part.partNo, order.code)
  }
}
