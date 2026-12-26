import { defaultMaterialFlow, defaultVendorFlow } from '../data/demo'
import { istToday } from './days'
import { dayIssue, dueDayIssue, lineIssue, LIMITS, moneyIssue, quotationRefIssue } from './input-rules'
import { modelCodeOf, partNumberPattern } from './orders'
import { deliveryStage } from './receiving'
import { operationField, operationIssues } from './operations'
import type { AppState, AuditEvent, Change, DemoUser, EmailLog, Machine, MailResponse, MailSendResult, Part, Quote, Role, VendorFlow } from './types'

const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
const clean = (value: unknown): string => {
  if (value === undefined || value === null || typeof value === 'string' && !value.trim()) return '—'
  if (Array.isArray(value)) return value.length ? value.map(clean).join(', ') : '—'
  return String(value)
}
const blank = (value: unknown) => value == null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length

/** The priority a batch's part works to: PPC's for that batch, else the Designer's. */
export const partPriority = (part: Pick<Part, 'priority' | 'batchPriority'>) => part.batchPriority ?? part.priority

function trackedFields(part: Part): Record<string, unknown> {
  const vendor = part.ppc.vendor
  const material = part.ppc.material
  const vendorCodes = vendor?.selectedVendorCodes.filter(Boolean)
  const quotes = Object.fromEntries((vendor?.quotes ?? []).flatMap((quote) => [
    [`Quote ${quote.vendorCode} price`, quote.price],
    [`Quote ${quote.vendorCode} delivery`, quote.expectedDate],
    [`Quote ${quote.vendorCode} ref`, quote.reference],
  ]))
  return {
    'Part number': part.partNo,
    'Part name': part.partName,
    'Assembly': part.assemblyName,
    'Priority': partPriority(part),
    'Required quantity': part.quantity,
    'Material': part.material,
    'Hardening': part.hardening,
    'Surface treatment': part.surfaceTreatment,
    'Drawn by': part.drawnBy,
    'PDF drawing': part.drawing?.name,
    'STEP file': part.step?.name,
    'DXF file': part.dxf?.name,
    'Part preview': part.preview?.name,
    'Route': part.ppc.route,
    'Sourcing': part.ppc.route === 'Vendor' ? vendor?.sourcing === 'Direct' ? 'Direct order' : 'RFQ' : undefined,
    'RFQ vendors': vendorCodes,
    'RFQ subject': vendor?.rfqSubject,
    'RFQ message': vendor?.rfqBody,
    'RFQ sent': vendor?.rfqSentAt,
    'RFQ sent to': Object.keys(vendor?.rfqSentTo ?? {}),
    ...quotes,
    'Winning vendor': vendor?.winningVendorCode,
    'PO quantity': vendor?.poQty,
    'Order sent': vendor?.orderSentAt,
    'Order date': vendor?.orderDate,
    'Revised date': vendor?.revisedDate,
    'Status': vendor?.deliveryStatus,
    'Raw material supplier': material?.supplier,
    'Raw material price': material?.price,
    'Raw material order date': material?.orderDate,
    'Raw material expected date': material?.expectedDate,
    'Raw material status': material?.status,
    'Assigned Mechanist': material?.assignedMachinist,
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [
      [operationField(index, 'type'), part.ppc.operations?.[index]?.type],
      [operationField(index, 'hours'), part.ppc.operations?.[index]?.hoursPerPiece],
    ]).flat()),
  }
}

export function changesBetween(before: Part, after: Part): Change[] {
  const a = trackedFields(before)
  const b = trackedFields(after)
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  const replaced = new Set<string>()
  for (const [key, label] of [['drawing', 'PDF drawing'], ['step', 'STEP file'], ['dxf', 'DXF file'], ['preview', 'Part preview']] as const) {
    if (before[key]?.id !== after[key]?.id) replaced.add(label)
  }
  const display = (field: string, value: unknown) => /^Quote .+ price$/.test(field) && !blank(value) ? `₹${value}` : clean(value)
  // Switching to a direct order keeps one vendor; dropping the others is part of that choice.
  const toDirect = isDirect(after.ppc.vendor) && !isDirect(before.ppc.vendor)
  // ...and so is closing the quotations: the agreed price replaces any earlier quote, which stays in the history.
  const planned = (field: string) => toDirect && (field === 'RFQ vendors' || /^Quote .+ (price|delivery|ref)$/.test(field))
  return fields.filter((field) => !(blank(a[field]) && blank(b[field])) && JSON.stringify(a[field] ?? null) !== JSON.stringify(b[field] ?? null) || replaced.has(field))
    .map((field) => ({ field, before: display(field, a[field]), after: display(field, b[field]), ...(a[field] === '—' ? { beforeEmpty: false } : {}), ...(planned(field) ? { planned: true } : {}) }))
}

const materialSteps = ['Needed', 'Ordered', 'Received']
// Moving back from Received needs a reason; Delayed is worked out from the due day, never stored.
const deliveryNextSteps: Record<string, string[]> = {
  'Not ordered': ['Ordered', 'Received'],
  Ordered: ['Received'],
}
const systemDefaults: Record<string, string> = {
  Route: 'Unassigned',
  'RFQ subject': clean(defaultVendorFlow().rfqSubject),
  'RFQ message': clean(defaultVendorFlow().rfqBody),
}

/**
 * A reason is needed only when a value someone already set is overwritten.
 * First-time entries, operation-plan edits, system defaults and normal forward status steps are free.
 */
export function requiresReason({ field, before, after, beforeEmpty, planned }: Change): boolean {
  if (/^Operation [1-5] (machine|operation|hr\/part)$/.test(field)) return false
  if (planned) return false
  if (['PDF drawing', 'STEP file', 'DXF file', 'Part preview'].includes(field)) return !(beforeEmpty ?? before === '—')
  if (beforeEmpty ?? before === '—') return false
  if (before === after && beforeEmpty === undefined) return false
  if (field === 'Raw material status') return !(materialSteps.indexOf(before) >= 0 && materialSteps.indexOf(after) > materialSteps.indexOf(before))
  if (field === 'Status') return !(deliveryNextSteps[before] ?? []).includes(after)
  if (systemDefaults[field] === before) return false
  if (field === 'RFQ message' && before === 'Please quote for this part.') return false
  // Choosing RFQ or a direct order is a planning choice; a dropped price is still its own correction.
  if (field === 'Sourcing') return false
  // So is how much of the part the next purchase order asks for (partial ordering).
  if (field === 'PO quantity') return false
  // Adding vendors (or RFQ recipients) is a first entry for the new ones; removing needs a reason.
  if (field === 'RFQ vendors' || field === 'RFQ sent to') {
    const selected = after.split(', ')
    return !before.split(', ').every((code) => selected.includes(code))
  }
  return true
}

/** Field whose cell note covers a change: route and status edits carry their side effects. */
export function reasonOwner(field: string, pendingFields: string[]): string | undefined {
  if (pendingFields.includes(field)) return field
  if (field === 'Assigned Mechanist' && pendingFields.includes('Raw material status')) return 'Raw material status'
  if (pendingFields.includes('Route')) return 'Route'
  return undefined
}

function noteFor(change: Change, notes: Record<string, string>, reason: string): string {
  const owner = reasonOwner(change.field, Object.keys(notes).filter((field) => notes[field]?.trim()))
  return (owner ? notes[owner] : reason).trim() || reason.trim()
}

export interface FieldIssue {
  field: string
  message: string
}

/** Once a vendor is chosen (an RFQ winner or a direct order's vendor), PPC keeps it; only the Director cancels. */
export const CHOSEN_VENDOR_LOCK = 'Chosen vendor — only the Director can cancel.'

/** The vendor chosen on a part's vendor route, if any. */
export const chosenVendor = (part: Part) => part.ppc.route === 'Vendor' ? part.ppc.vendor?.winningVendorCode : undefined

/**
 * Why PPC can no longer change the saved part's route, or null; the server's routeLockReason says the same.
 * An order the Director cancelled, or sent back with a drawing revision, frees the route, so PPC may start over in-house.
 */
export function routeLockReason(part: Part): string | null {
  if (part.quality?.lots.some((lot) => !lot.voidedAt && !lot.supersededAt)) return 'Quality has inspection records for this part, so the route can no longer change.'
  if (part.ppc.vendorHistory?.some((order) => order.reason !== 'Cancelled' && order.closedByRev === undefined)) return 'An earlier order of this part was re-ordered, so the route can no longer change.'
  if (portionsOf(part).length) return 'Part of the quantity is already on order, so the route can no longer change.'
  return chosenVendor(part) || (part.ppc.route === 'Vendor' && part.ppc.vendor?.orderSentAt) ? CHOSEN_VENDOR_LOCK : null
}

/** The Director cancelled this vendor's order or RFQ for the part before; the vendor may still be chosen again. */
export const cancelledEarlier = (part: Part, vendorCode: string) => !!vendorCode && (part.ppc.vendorHistory ?? []).some((order) => order.cancellation?.vendorCode === vendorCode)

/**
 * Why an order's PPC sheets are read-only and how its rows say so, or null: a completed order is closed and one on
 * hold waits for the Director (the server refuses changes too).
 */
export function orderLock(machines: Pick<Machine, 'code' | 'status' | 'hold'>[], code: string): { reason: string; label: string; held: boolean; receiving: string } | null {
  const machine = machines.find((item) => item.code === code)
  if (machine?.status === 'Completed') return { reason: 'Order completed: its parts are read-only.', label: 'Order completed', held: false, receiving: 'Order completed: its parts are read-only.' }
  if (machine?.status !== 'On hold') return null
  const why = `Order on hold${machine.hold?.reason ? `: ${machine.hold.reason}` : ''}.`
  return { reason: `${why} Its parts are read-only until the Director resumes it.`, label: 'Order on hold', held: true, receiving: `${why} Deliveries can still be marked Received.` }
}
export const orderReadOnly = (machines: Pick<Machine, 'code' | 'status' | 'hold'>[], code: string) => orderLock(machines, code)?.reason ?? null
/** Vendors are not told about a hold, so Receiving still marks deliveries Received and records a vendor's revised day. */
export const RECEIVING_ON_HOLD = ['vendor.revisedDate']

/** A line PPC can ask the Director to cancel: a chosen vendor, or a sent purchase order not received yet. */
export const cancellable = (part: Part) => !!chosenVendor(part) && part.ppc.vendor?.deliveryStatus !== 'Received'

/** Field-level problems for a candidate row, so a sheet can mark the exact cells. */
export function validatePart(state: AppState, candidate: Part): FieldIssue[] {
  const issues: FieldIssue[] = []
  const before = state.parts.find((part) => part.id === candidate.id)
  const required: [string, string][] = [['Part number', candidate.partNo], ['Part name', candidate.partName], ['Assembly', candidate.assemblyName], ['Material', candidate.material]]
  for (const [field, value] of required) if (!value.trim()) issues.push({ field, message: `${field} is required.` })
  if (candidate.partNo.trim() && !partNumberPattern(candidate.machineCode).test(candidate.partNo)) {
    issues.push({ field: 'Part number', message: `Use part number format ${modelCodeOf(candidate.machineCode)}-001-001 (model–assembly–part).` })
  } else if (state.parts.some((part) => part.id !== candidate.id && part.machineCode === candidate.machineCode && part.partNo === candidate.partNo)) {
    issues.push({ field: 'Part number', message: 'This part number is already used on the model.' })
  }
  if (!Number.isInteger(candidate.quantity) || candidate.quantity < 1) issues.push({ field: 'Required quantity', message: 'Required quantity must be a whole number above zero.' })
  issues.push(...operationIssues(candidate))
  const routeLock = before && before.ppc.route !== candidate.ppc.route ? routeLockReason(before) : null
  if (routeLock) issues.push({ field: 'Route', message: routeLock })

  const vendor = candidate.ppc.vendor
  if (candidate.ppc.route === 'Vendor') {
    if (!vendor) issues.push({ field: 'Route', message: 'Vendor route details are missing.' })
    else {
      // Vendor slots may hold gaps while a row is edited; they are compacted on save.
      const codes = vendor.selectedVendorCodes.filter(Boolean)
      if (codes.length > 5) issues.push({ field: 'RFQ vendors', message: 'Choose no more than five vendors for one part.' })
      if (new Set(codes).size !== codes.length) issues.push({ field: 'RFQ vendors', message: 'A vendor cannot be selected twice.' })
      // Each vendor locks once its own RFQ is sent; empty or unsent slots stay open.
      // A direct order may follow RFQs; only the quotation flow keeps every asked vendor.
      const dropped = isDirect(vendor) ? undefined : Object.keys(before?.ppc.vendor?.rfqSentTo ?? {}).find((code) => !codes.includes(code))
      if (dropped) issues.push({ field: 'RFQ vendors', message: `${dropped} already received the RFQ and cannot be removed. Change the route to restart.` })
      const sentTo = vendor.rfqSentTo ?? {}
      if (isDirect(vendor) && codes.length > 1) issues.push({ field: 'RFQ vendors', message: 'A direct order uses one vendor.' })
      // A direct order's price is agreed with its vendor; quotations need the RFQ first.
      const earlyQuote = isDirect(vendor) ? undefined : vendor.quotes.find((quote) => quote.price && !sentTo[quote.vendorCode])
      if (earlyQuote) issues.push({ field: `Quote ${earlyQuote.vendorCode} price`, message: 'Record a price after this vendor has received the RFQ.' })
      const winner = vendor.winningVendorCode
      const ordered = before?.ppc.vendor?.orderSentAt ? before.ppc.vendor : undefined
      // The chosen vendor stays until the Director cancels it; its price and date may still be completed before the PO.
      const saved = before && !ordered ? chosenVendor(before) : undefined
      if (saved && (isDirect(vendor) !== isDirect(before!.ppc.vendor) || winner !== saved || !codes.includes(saved))) issues.push({ field: 'Winning vendor', message: CHOSEN_VENDOR_LOCK })
      else if (winner && !codes.includes(winner)) issues.push({ field: 'Winning vendor', message: 'Choose a winning vendor from the RFQ recipients.' })
      // An RFQ winner needs its quoted price. A direct order's agreed price may follow its vendor here, since it is
      // recorded in the part's details; the purchase order is not sent without it (orderBlocker).
      else if (winner && !isDirect(vendor) && !vendor.quotes.find((quote) => quote.vendorCode === winner)?.price) issues.push({ field: 'Winning vendor', message: 'The winning vendor needs a recorded price.' })
      // Prices and days follow the input standard when they are new or changed, as the server checks them;
      // a value stored earlier stays as it is, so an old record never blocks a save.
      for (const quote of vendor.quotes) {
        const stored = before?.ppc.vendor?.quotes.find((item) => item.vendorCode === quote.vendorCode)
        const price = quote.price.trim(), day = quote.expectedDate.trim()
        const priceIssue = price && price !== (stored?.price ?? '').trim() ? moneyIssue(price, { label: 'Unit price' }) : undefined
        if (priceIssue) issues.push({ field: `Quote ${quote.vendorCode} price`, message: priceIssue })
        const dayProblem = day && day !== (stored?.expectedDate ?? '').trim() ? dueDayIssue(day, 'Delivery date') : undefined
        if (dayProblem) issues.push({ field: `Quote ${quote.vendorCode} delivery`, message: dayProblem })
        const reference = quote.reference?.trim() ?? ''
        const referenceProblem = reference && reference !== (stored?.reference ?? '').trim() ? quotationRefIssue(reference) : undefined
        if (referenceProblem) issues.push({ field: `Quote ${quote.vendorCode} ref`, message: referenceProblem })
      }
      // Partial ordering: the next purchase order asks for a whole number of pieces, fixed once it went out.
      if (vendor.poQty !== undefined && vendor.poQty !== before?.ppc.vendor?.poQty) {
        if (ordered) issues.push({ field: 'PO quantity', message: 'The sent purchase order is final.' })
        else if (!Number.isInteger(vendor.poQty) || vendor.poQty < 1 || vendor.poQty > MAX_PO_QTY) issues.push({ field: 'PO quantity', message: `Order a whole number of pieces, 1 to ${MAX_PO_QTY.toLocaleString('en-IN')}.` })
      }
      const revised = vendor.revisedDate?.trim()
      if (revised && revised !== before?.ppc.vendor?.revisedDate) {
        const orderDate = before?.ppc.vendor?.orderDate
        const message = dayIssue(revised, 'Revised date') ?? dueDayIssue(revised, 'Revised date') ?? (orderDate && revised < orderDate ? `Revised date cannot be before the order date (${orderDate}).` : undefined)
        if (message) issues.push({ field: 'Revised date', message })
      }
      if (ordered) {
        // A sent direct order's unit price can still be filled in internally; nothing else changes.
        const terms = (quote?: Quote) => JSON.stringify(quote && isDirect(ordered) ? { ...quote, price: '' } : quote)
        if (winner !== ordered.winningVendorCode || terms(vendor.quotes.find((quote) => quote.vendorCode === winner)) !== terms(ordered.quotes.find((quote) => quote.vendorCode === ordered.winningVendorCode))) {
          issues.push({ field: 'Winning vendor', message: 'The order has been sent; the winning quotation is final.' })
        }
      }
    }
  }
  const material = candidate.ppc.material
  if (candidate.ppc.route === 'In-house' && material) {
    if (material.assignedMachinist && material.status !== 'Received') issues.push({ field: 'Assigned Mechanist', message: 'Raw material must be Received before assigning a Mechanist.' })
    const stored = before?.ppc.route === 'In-house' ? before.ppc.material : undefined
    const changed = (key: 'supplier' | 'price' | 'orderDate' | 'expectedDate') => (material[key] ?? '') !== (stored?.[key] ?? '') && !!material[key]?.trim()
    const checks: [string, string | undefined][] = [
      ['Raw material supplier', changed('supplier') ? lineIssue('Material supplier', material.supplier, { max: LIMITS.name }) : undefined],
      ['Raw material price', changed('price') ? moneyIssue(material.price, { label: 'Material price' }) : undefined],
      ['Raw material order date', changed('orderDate') ? dayIssue(material.orderDate.trim(), 'Material order date') : undefined],
      ['Raw material expected date', changed('expectedDate') ? dueDayIssue(material.expectedDate.trim(), 'Material expected date')
        ?? (material.orderDate?.trim() && material.expectedDate.trim() < material.orderDate.trim() ? 'Material expected date cannot be before the order date.' : undefined) : undefined],
    ]
    for (const [field, message] of checks) if (message) issues.push({ field, message })
  }
  return issues
}

function guardEdit(before: Part, candidate: Part, user: DemoUser) {
  if (candidate.kind !== before.kind) throw new Error('A part cannot change between MFG and STD lists.')
  if (candidate.machineCode !== before.machineCode) throw new Error('A part cannot be moved to another machine.')
  if (user.role === 'Designer' && JSON.stringify(candidate.ppc) !== JSON.stringify(before.ppc)) {
    throw new Error('Designer cannot edit PPC routing or purchasing fields.')
  }
  if (user.role === 'PPC') {
    // The Drive copy id is mail bookkeeping, not a Designer edit.
    const design = (part: Part) => ({ ...part, ppc: undefined, drawing: part.drawing && { ...part.drawing, driveFileId: undefined }, step: part.step && { ...part.step, driveFileId: undefined }, dxf: part.dxf && { ...part.dxf, driveFileId: undefined } })
    const oldDesign = design(before)
    const newDesign = design(candidate)
    if (JSON.stringify(oldDesign) !== JSON.stringify(newDesign)) throw new Error('PPC cannot edit Designer fields or files.')
    if (candidate.kind !== 'MFG' || !candidate.drawing) throw new Error('PPC can work only on MFG parts with a PDF drawing.')
  }
}

// A new route starts from clean route data; details entered for the new route in the same save are kept.
function normalizeRoute(before: Part, candidate: Part): Part {
  if (before.ppc.route === candidate.ppc.route) return candidate
  const route = candidate.ppc.route
  if (route === 'In-house') return { ...candidate, ppc: { route, material: candidate.ppc.material ?? defaultMaterialFlow() } }
  if (route === 'Vendor') {
    const vendor = candidate.ppc.vendor
    return { ...candidate, ppc: { route, vendor: vendor && !vendor.rfqSentAt && !vendor.orderSentAt ? vendor : defaultVendorFlow() } }
  }
  return { ...candidate, ppc: { route: 'Unassigned' } }
}

// Closes vendor-slot gaps and drops quotes for vendors that are no longer selected.
function tidyVendor(part: Part): Part {
  const vendor = part.ppc.vendor
  if (!vendor) return part
  const codes = vendor.selectedVendorCodes.filter(Boolean)
  const quotes = vendor.quotes.filter((quote) => codes.includes(quote.vendorCode))
  const tidied = tidyDirect({ ...vendor, selectedVendorCodes: codes, quotes })
  if (JSON.stringify(tidied) === JSON.stringify(vendor)) return part
  return { ...part, ppc: { ...part.ppc, vendor: tidied } }
}

export const isDirect = (flow?: VendorFlow) => flow?.sourcing === 'Direct'

/** Pieces every machine of the part's order needs: the parts list's quantity is per machine. */
export const requiredPieces = (part: Pick<Part, 'quantity' | 'units'>) => part.quantity * (part.units ?? 1)

/** Pieces the current vendor order asks for: a re-order covers only the replaced pieces, as on the server. */
export const orderQuantity = (part: Part) => (part.ppc.route === 'Vendor' ? part.ppc.vendor?.orderQty : undefined) ?? requiredPieces(part)

// ---- partial ordering: one part, several purchase orders ----

/** The most pieces one purchase order line may ask for, as on the server. */
export const MAX_PO_QTY = 1_000_000
/** Purchase orders split off the live flow, oldest first; each is sent and received on its own. */
export const portionsOf = (part: Part): VendorFlow[] => part.ppc.route === 'Vendor' ? part.ppc.portions ?? [] : []
/** Every current order of the part: the split-off purchase orders, then the live flow. */
export const orderFlowsOf = (part: Part): VendorFlow[] => [...portionsOf(part), ...(part.ppc.route === 'Vendor' && part.ppc.vendor ? [part.ppc.vendor] : [])]
/** The part's purchase orders that went out, oldest first. */
export const sentFlowsOf = (part: Part) => orderFlowsOf(part).filter((flow) => !!flow.orderSentAt)
/** Pieces one order asks for: its own quantity, else every piece the part needs. */
export const flowQty = (part: Part, flow: VendorFlow) => flow.orderQty ?? requiredPieces(part)
/** What PPC's next purchase order asks for: its chosen quantity, else everything still to order. */
export const nextPoQty = (part: Part) => part.ppc.vendor?.poQty ?? orderQuantity(part)
/** A sent order's reference: its PO number, else the time it went out (as the server keys arrivals). */
export const orderRefOf = (flow: VendorFlow) => flow.poNumber ?? flow.orderSentAt ?? ''

/**
 * How much of the part is on order: pieces already on sent purchase orders, what is still to order (the live flow
 * before its order goes out), and spare beyond the need. `split` once more than one order is involved.
 */
export function orderProgress(part: Part) {
  const required = requiredPieces(part)
  const live = part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
  const ordered = sentFlowsOf(part).filter((flow) => !flow.reorder).reduce((total, flow) => total + flowQty(part, flow), 0)
  const toOrder = live && !live.orderSentAt && !live.reorder ? flowQty(part, live) : 0
  return { required, ordered, toOrder, spare: Math.max(0, ordered - required), split: portionsOf(part).length > 0 }
}

/**
 * Pieces the original purchase orders do not cover while one is still on its way (the order now builds
 * more machines, or the parts list grew). The server adds them to what is still to order at once.
 */
export function orderShort(part: Part) {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
  if (!flow?.orderSentAt || flow.reorder || flow.deliveryStatus === 'Received') return 0
  return Math.max(0, requiredPieces(part) - orderProgress(part).ordered)
}

/** The flow for ordering `vendor` directly at `price` (blank: quantities only), deliverable by `date`; RFQ history is kept. */
export function directOrderFlow(flow: VendorFlow, vendor: string, price: string, date: string): VendorFlow {
  return tidyDirect({ ...flow, sourcing: 'Direct', selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price, expectedDate: date }] })
}

/** A direct order's vendor wins as soon as it is chosen, priced or not, as the server decides; RFQ flows are unchanged. */
export function tidyDirect(flow: VendorFlow): VendorFlow {
  if (!isDirect(flow) || flow.orderSentAt) return flow
  const winner = flow.selectedVendorCodes.find(Boolean)
  if (winner === flow.winningVendorCode) return flow
  const { winningVendorCode: _old, ...rest } = flow
  return winner ? { ...rest, winningVendorCode: winner } : rest
}

export interface CommitOptions {
  at?: string
  batchId?: string
  /** Per-cell notes keyed by part ID, then field name. */
  notes?: Record<string, Record<string, string>>
}

/** Saves several edited rows as one all-or-nothing sheet update. */
export function commitParts(state: AppState, candidates: Part[], user: DemoUser, reason: string, options: CommitOptions = {}): AppState {
  const at = options.at ?? new Date().toISOString()
  const batchId = options.batchId ?? id()
  const parts = [...state.parts]
  const events: AuditEvent[] = []
  for (const candidate of candidates) {
    const index = parts.findIndex((part) => part.id === candidate.id)
    if (index < 0) throw new Error('This part no longer exists.')
    const before = parts[index]
    guardEdit(before, candidate, user)
    const after = tidyVendor(normalizeRoute(before, candidate))
    if (user.role === 'PPC') {
      const previousMachinist = before.ppc.route === 'In-house' ? before.ppc.material?.assignedMachinist ?? '' : ''
      const proposedMachinist = after.ppc.route === 'In-house' ? after.ppc.material?.assignedMachinist ?? '' : ''
      if (proposedMachinist && proposedMachinist !== previousMachinist) throw new Error('PPC machinist assignment is currently unavailable.')
    }
    const issue = validatePart({ ...state, parts }, after)[0]
    if (issue) throw new Error(candidates.length > 1 ? `${before.partNo}: ${issue.message}` : issue.message)
    const changes = changesBetween(before, after)
    if (!changes.length) continue
    const notes = options.notes?.[candidate.id] ?? {}
    const missing = changes.find((change) => requiresReason(change) && !noteFor(change, notes, reason))
    if (missing) throw new Error(`Enter a reason before changing ${missing.field} on ${before.partNo}.`)
    const notedFields = Object.keys(notes).filter((field) => notes[field]?.trim())
    events.push({
      id: id(), batchId, partId: before.id, actor: user.name, role: user.role, at, reason: reason.trim(),
      changes: changes.map((change) => {
        // Side effects that needed a reason carry the note of the cell that caused them.
        const owner = requiresReason(change) ? reasonOwner(change.field, notedFields) : notedFields.includes(change.field) ? change.field : undefined
        const note = owner ? notes[owner].trim() : ''
        return note && note !== reason.trim() ? { ...change, note } : change
      }),
    })
    parts[index] = after
  }
  if (!events.length) throw new Error('No fields changed in this row.')
  return { ...state, parts, audit: [...events, ...state.audit] }
}

export function commitPart(state: AppState, candidate: Part, user: DemoUser, reason: string, at = new Date().toISOString()): AppState {
  return commitParts(state, [candidate], user, reason, { at })
}

export function winningQuote(flow: VendorFlow): Quote | undefined {
  return flow.quotes.find((quote) => quote.vendorCode === flow.winningVendorCode)
}

/** Chosen vendors that have not had an RFQ yet; a direct order never sends RFQs. */
export function unsentVendors(flow: VendorFlow): string[] {
  if (isDirect(flow)) return []
  return flow.selectedVendorCodes.filter((code) => code && !flow.rfqSentTo?.[code])
}


/** Why an order email cannot go yet, or null when it can. */
export function orderBlocker(part: Part): string | null {
  const flow = part.ppc.vendor
  if (part.ppc.route !== 'Vendor' || !flow) return 'This part is not on the vendor route.'
  if (flow.orderSentAt) return 'The order has already been sent.'
  if (!flow.winningVendorCode) return isDirect(flow) ? 'Choose the vendor first.' : 'Choose a winning quotation first.'
  const quote = winningQuote(flow)
  // An RFQ winner carries its quoted price; a direct order may go without one (the PO shows no amount for it).
  if (!isDirect(flow) && !quote?.price?.trim()) return 'The winning vendor needs a price.'
  if (!quote?.expectedDate) return 'Add the delivery date on Get quotation.'
  return null
}

function emailRecord(part: Part, kind: EmailLog['kind'], result: MailSendResult, response: MailResponse, actor: string): EmailLog {
  return {
    id: result.messageId || id(), partId: part.id, vendorCode: result.vendorCode, kind,
    subject: result.subject, body: result.text,
    // The drawing, STEP and DXF travel as attachments, on RFQs and orders alike.
    attachmentNames: response.attachments?.length ? response.attachments : [part.drawing?.name, part.step?.name, part.dxf?.name].filter((name): name is string => !!name),
    actor, at: result.sentAt, to: result.to, messageId: result.messageId, mode: response.mode, links: [],
  }
}

/** Records the vendors the mail server reached; failed vendors stay unsent so they can be retried. */
export function recordRfqEmails(state: AppState, partId: string, user: DemoUser, response: MailResponse, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  const flow = part?.ppc.vendor
  if (!part || part.ppc.route !== 'Vendor' || !flow || !part.drawing) throw new Error('This part is not ready for an RFQ.')
  const sent = response.results.filter((result) => result.ok && flow.selectedVendorCodes.includes(result.vendorCode))
  if (!sent.length) throw new Error(response.results.find((result) => result.error)?.error ?? 'No RFQ email was sent.')
  const nextPart: Part = {
    ...part,
    ppc: { ...part.ppc, vendor: { ...flow, rfqSentAt: flow.rfqSentAt ?? sent[0].sentAt, rfqSentTo: { ...flow.rfqSentTo, ...Object.fromEntries(sent.map((result) => [result.vendorCode, result.sentAt])) } } },
  }
  const changed = commitPart(state, nextPart, user, `RFQ emailed to ${sent.length} vendor${sent.length === 1 ? '' : 's'}`, at)
  return { ...changed, emails: [...sent.map((result) => emailRecord(part, 'RFQ', result, response, user.name)), ...changed.emails] }
}

/** Records a sent purchase order: the winner becomes final and receiving starts, dated with the India day. */
export function recordOrderEmail(state: AppState, partId: string, user: DemoUser, response: MailResponse, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  if (!part) throw new Error('This part no longer exists.')
  const blocker = orderBlocker(part)
  if (blocker) throw new Error(blocker)
  const flow = part.ppc.vendor!
  const result = response.results.find((item) => item.ok && item.vendorCode === flow.winningVendorCode)
  if (!result) throw new Error(response.results.find((item) => item.error)?.error ?? 'The order email was not sent.')
  const vendorName = state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode
  const nextPart: Part = {
    ...part,
    ppc: { ...part.ppc, vendor: { ...flow, orderSentAt: result.sentAt, orderDate: istToday(new Date(result.sentAt)), deliveryStatus: 'Ordered' } },
  }
  const changed = commitPart(state, nextPart, user, `Order emailed to ${vendorName}`, at)
  return { ...changed, emails: [emailRecord(part, 'ORDER', result, response, user.name), ...changed.emails] }
}

export function partStatus(part: Part, today = istToday()): string {
  if (!part.drawing && part.kind === 'MFG') return 'Drawing pending'
  if (part.kind === 'STD') return 'Designer list'
  if (part.ppc.route === 'Unassigned') return 'Needs route'
  if (part.ppc.route === 'In-house') {
    const material = part.ppc.material
    if (material?.assignedMachinist) return 'Mechanist assigned'
    return material?.status === 'Received' ? 'Material received' : `Material ${material?.status?.toLowerCase() ?? 'needed'}`
  }
  const flow = part.ppc.vendor
  if (flow?.orderSentAt) return deliveryStage(flow, today)
  if (isDirect(flow)) return flow?.winningVendorCode ? 'Ready to order' : 'Direct order'
  if (flow?.winningVendorCode) return 'Winner selected'
  if (flow?.rfqSentAt) return 'Awaiting quote decision'
  return 'Choose vendors'
}

/** A part's history; an order's copy also shows what the Designer and Director did to its model part. */
export function activityForPart(state: AppState, partId: string) {
  const designId = state.parts.find((part) => part.id === partId)?.designId
  return state.audit.filter((event) => event.partId === partId || (!!designId && event.partId === designId && (event.role === 'Designer' || event.role === 'Director')))
}

export interface SheetBatch {
  id: string
  actor: string
  role: AuditEvent['role']
  at: string
  reason: string
  events: AuditEvent[]
}

/** One entry per sheet save for a machine; the Designer sheet also shows system entries and parts the Director added. */
export function sheetHistory(state: AppState, machineCode: string, sheet: Role): SheetBatch[] {
  const machineParts = new Set(state.parts.filter((part) => part.machineCode === machineCode).map((part) => part.id))
  const batches = new Map<string, SheetBatch>()
  let previous: { key: string; event: AuditEvent } | undefined
  for (const event of state.audit) {
    if (!machineParts.has(event.partId) || !(event.role === sheet || (sheet === 'Designer' && (event.role === 'System' || event.role === 'Director')))) continue
    // Older saves have no batch id: entries written by the same person, with the same reason, within a
    // few seconds of each other came from one Save all.
    const sameSave = !event.batchId && previous && !previous.event.batchId && previous.event.actor === event.actor && previous.event.reason === event.reason
      && Math.abs(Date.parse(previous.event.at) - Date.parse(event.at)) < 5000
    const key = event.batchId ?? (sameSave ? previous!.key : event.id)
    previous = { key, event }
    const batch = batches.get(key) ?? { id: key, actor: event.actor, role: event.role, at: event.at, reason: event.reason, events: [] }
    batch.events.push(event)
    batches.set(key, batch)
  }
  return [...batches.values()]
}
