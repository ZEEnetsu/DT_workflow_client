import { defaultMaterialFlow, defaultVendorFlow } from '../data/demo'
import { modelCodeOf, partNumberPattern } from './orders'
import type { AppState, AuditEvent, Change, DemoUser, EmailLog, MailResponse, MailSendResult, Part, Quote, Role, VendorFlow } from './types'

const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
const dateOnly = (at: string) => at.slice(0, 10)
const clean = (value: unknown): string => {
  if (value === undefined || value === null || typeof value === 'string' && !value.trim()) return '—'
  if (Array.isArray(value)) return value.length ? value.map(clean).join(', ') : '—'
  return String(value)
}
const blank = (value: unknown) => value == null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length

function trackedFields(part: Part): Record<string, unknown> {
  const vendor = part.ppc.vendor
  const material = part.ppc.material
  const vendorCodes = vendor?.selectedVendorCodes.filter(Boolean)
  const quotes = Object.fromEntries((vendor?.quotes ?? []).flatMap((quote) => [
    [`Quote ${quote.vendorCode} price`, quote.price],
    [`Quote ${quote.vendorCode} delivery`, quote.expectedDate],
  ]))
  return {
    'Part number': part.partNo,
    'Part name': part.partName,
    'Assembly': part.assemblyName,
    'Priority': part.priority,
    'Required quantity': part.quantity,
    'Material': part.material,
    'Hardening': part.hardening,
    'Surface treatment': part.surfaceTreatment,
    'Drawn by': part.drawnBy,
    'PDF drawing': part.drawing?.name,
    'STEP file': part.step?.name,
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
    'Order sent': vendor?.orderSentAt,
    'Order date': vendor?.orderDate,
    'Delivery status': vendor?.deliveryStatus,
    'Raw material supplier': material?.supplier,
    'Raw material price': material?.price,
    'Raw material order date': material?.orderDate,
    'Raw material expected date': material?.expectedDate,
    'Raw material status': material?.status,
    'Assigned Mechanist': material?.assignedMachinist,
  }
}

export function changesBetween(before: Part, after: Part): Change[] {
  const a = trackedFields(before)
  const b = trackedFields(after)
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  const replaced = new Set<string>()
  for (const [key, label] of [['drawing', 'PDF drawing'], ['step', 'STEP file'], ['preview', 'Part preview']] as const) {
    if (before[key]?.id !== after[key]?.id) replaced.add(label)
  }
  const display = (field: string, value: unknown) => /^Quote .+ price$/.test(field) && !blank(value) ? `₹${value}` : clean(value)
  // Switching to a direct order keeps one vendor; dropping the others is part of that choice.
  const toDirect = isDirect(after.ppc.vendor) && !isDirect(before.ppc.vendor)
  // ...and so is closing the quotations: the agreed price replaces any earlier quote, which stays in the history.
  const planned = (field: string) => toDirect && (field === 'RFQ vendors' || /^Quote .+ (price|delivery)$/.test(field))
  return fields.filter((field) => !(blank(a[field]) && blank(b[field])) && JSON.stringify(a[field] ?? null) !== JSON.stringify(b[field] ?? null) || replaced.has(field))
    .map((field) => ({ field, before: display(field, a[field]), after: display(field, b[field]), ...(a[field] === '—' ? { beforeEmpty: false } : {}), ...(planned(field) ? { planned: true } : {}) }))
}

const materialSteps = ['Needed', 'Ordered', 'Received']
const deliveryNextSteps: Record<string, string[]> = {
  'Not ordered': ['Ordered', 'In transit', 'Delayed', 'Delivered'],
  Ordered: ['In transit', 'Delayed', 'Delivered'],
  'In transit': ['Delayed', 'Delivered'],
  Delayed: ['In transit', 'Delivered'],
}
const systemDefaults: Record<string, string> = {
  Route: 'Unassigned',
  'RFQ subject': clean(defaultVendorFlow().rfqSubject),
  'RFQ message': clean(defaultVendorFlow().rfqBody),
}

/**
 * A reason is needed only when a value someone already set is overwritten.
 * First-time entries, system defaults and normal forward status steps are free.
 */
export function requiresReason({ field, before, after, beforeEmpty, planned }: Change): boolean {
  if (planned) return false
  if (['PDF drawing', 'STEP file', 'Part preview'].includes(field)) return !(beforeEmpty ?? before === '—')
  if (beforeEmpty ?? before === '—') return false
  if (before === after && beforeEmpty === undefined) return false
  if (field === 'Raw material status') return !(materialSteps.indexOf(before) >= 0 && materialSteps.indexOf(after) > materialSteps.indexOf(before))
  if (field === 'Delivery status') return !(deliveryNextSteps[before] ?? []).includes(after)
  if (systemDefaults[field] === before) return false
  if (field === 'RFQ message' && before === 'Please quote for this part.') return false
  // Choosing RFQ or a direct order is a planning choice; a dropped price is still its own correction.
  if (field === 'Sourcing') return false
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
      if (winner && !codes.includes(winner)) issues.push({ field: 'Winning vendor', message: 'Choose a winning vendor from the RFQ recipients.' })
      else if (winner && !vendor.quotes.find((quote) => quote.vendorCode === winner)?.price) issues.push({ field: 'Winning vendor', message: 'The winning vendor needs a recorded price.' })
      const ordered = before?.ppc.vendor?.orderSentAt ? before.ppc.vendor : undefined
      if (ordered) {
        const orderedQuote = JSON.stringify(ordered.quotes.find((quote) => quote.vendorCode === ordered.winningVendorCode))
        if (winner !== ordered.winningVendorCode || JSON.stringify(vendor.quotes.find((quote) => quote.vendorCode === winner)) !== orderedQuote) {
          issues.push({ field: 'Winning vendor', message: 'The order has been sent; the winning quotation is final.' })
        }
      }
    }
  }
  const material = candidate.ppc.material
  if (candidate.ppc.route === 'In-house' && material) {
    if (material.assignedMachinist && material.status !== 'Received') issues.push({ field: 'Assigned Mechanist', message: 'Raw material must be Received before assigning a Mechanist.' })
    if (material.price && !(Number(material.price) >= 0)) issues.push({ field: 'Raw material price', message: 'Enter a price of 0 or more.' })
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
    const design = (part: Part) => ({ ...part, ppc: undefined, drawing: part.drawing && { ...part.drawing, driveFileId: undefined }, step: part.step && { ...part.step, driveFileId: undefined } })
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

/**
 * Pieces the original purchase order did not ask for while it is still on its way (the order now builds
 * more machines, or the parts list grew). They are re-ordered once it is delivered.
 */
export function orderShort(part: Part) {
  const flow = part.ppc.route === 'Vendor' ? part.ppc.vendor : undefined
  if (!flow?.orderSentAt || flow.reorder || flow.deliveryStatus === 'Delivered') return 0
  return Math.max(0, requiredPieces(part) - orderQuantity(part))
}

/** The flow for ordering `vendor` directly at `price`, deliverable by `date`; RFQ history is kept. */
export function directOrderFlow(flow: VendorFlow, vendor: string, price: string, date: string): VendorFlow {
  return tidyDirect({ ...flow, sourcing: 'Direct', selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price, expectedDate: date }] })
}

/** A direct order's vendor wins once its price is agreed, as the server decides; RFQ flows are unchanged. */
export function tidyDirect(flow: VendorFlow): VendorFlow {
  if (!isDirect(flow) || flow.orderSentAt) return flow
  const vendor = flow.selectedVendorCodes.find(Boolean)
  const winner = vendor && flow.quotes.some((quote) => quote.vendorCode === vendor && quote.price) ? vendor : undefined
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
  if (!flow.winningVendorCode) return isDirect(flow) ? 'Choose the vendor and unit price first.' : 'Choose a winning quotation first.'
  const quote = winningQuote(flow)
  if (!quote?.price) return 'The winning vendor needs a price.'
  if (!quote.expectedDate) return 'Add the delivery date on Get quotation.'
  return null
}

// Remembers the Drive copies so later emails reuse them instead of uploading again.
function withDriveIds(part: Part, links: MailResponse['links']): Part {
  return {
    ...part,
    drawing: part.drawing && { ...part.drawing, driveFileId: links.drawing.fileId },
    step: part.step && links.step ? { ...part.step, driveFileId: links.step.fileId } : part.step,
  }
}

function emailRecord(part: Part, kind: EmailLog['kind'], result: MailSendResult, response: MailResponse, actor: string): EmailLog {
  return {
    id: result.messageId || id(), partId: part.id, vendorCode: result.vendorCode, kind,
    subject: result.subject, body: result.text,
    attachmentNames: [part.drawing?.name, part.step?.name].filter((name): name is string => !!name),
    actor, at: result.sentAt, to: result.to, messageId: result.messageId, mode: response.mode,
    links: [{ label: 'Drawing (PDF)', url: response.links.drawing.url }, ...(response.links.step ? [{ label: '3D model (STEP)', url: response.links.step.url }] : [])],
  }
}

/** Records the vendors the mail server reached; failed vendors stay unsent so they can be retried. */
export function recordRfqEmails(state: AppState, partId: string, user: DemoUser, response: MailResponse, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  const flow = part?.ppc.vendor
  if (!part || part.ppc.route !== 'Vendor' || !flow || !part.drawing) throw new Error('This part is not ready for an RFQ.')
  const sent = response.results.filter((result) => result.ok && flow.selectedVendorCodes.includes(result.vendorCode))
  if (!sent.length) throw new Error(response.results.find((result) => result.error)?.error ?? 'No RFQ email was sent.')
  const nextPart = withDriveIds({
    ...part,
    ppc: { ...part.ppc, vendor: { ...flow, rfqSentAt: flow.rfqSentAt ?? sent[0].sentAt, rfqSentTo: { ...flow.rfqSentTo, ...Object.fromEntries(sent.map((result) => [result.vendorCode, result.sentAt])) } } },
  }, response.links)
  const changed = commitPart(state, nextPart, user, `RFQ emailed to ${sent.length} vendor${sent.length === 1 ? '' : 's'}`, at)
  return { ...changed, emails: [...sent.map((result) => emailRecord(part, 'RFQ', result, response, user.name)), ...changed.emails] }
}

/** Records a sent purchase order: the winner becomes final and delivery tracking starts. */
export function recordOrderEmail(state: AppState, partId: string, user: DemoUser, response: MailResponse, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  if (!part) throw new Error('This part no longer exists.')
  const blocker = orderBlocker(part)
  if (blocker) throw new Error(blocker)
  const flow = part.ppc.vendor!
  const result = response.results.find((item) => item.ok && item.vendorCode === flow.winningVendorCode)
  if (!result) throw new Error(response.results.find((item) => item.error)?.error ?? 'The order email was not sent.')
  const vendorName = state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode
  const nextPart = withDriveIds({
    ...part,
    ppc: { ...part.ppc, vendor: { ...flow, orderSentAt: result.sentAt, orderDate: dateOnly(result.sentAt), deliveryStatus: 'Ordered' } },
  }, response.links)
  const changed = commitPart(state, nextPart, user, `Order emailed to ${vendorName}`, at)
  return { ...changed, emails: [emailRecord(part, 'ORDER', result, response, user.name), ...changed.emails] }
}

export function partStatus(part: Part): string {
  if (!part.drawing && part.kind === 'MFG') return 'Drawing pending'
  if (part.kind === 'STD') return 'Designer list'
  if (part.ppc.route === 'Unassigned') return 'Needs route'
  if (part.ppc.route === 'In-house') {
    const material = part.ppc.material
    if (material?.assignedMachinist) return 'Mechanist assigned'
    return material?.status === 'Received' ? 'Ready to assign' : `Material ${material?.status?.toLowerCase() ?? 'needed'}`
  }
  const flow = part.ppc.vendor
  if (flow?.deliveryStatus === 'Delivered') return 'Delivered'
  if (flow?.orderSentAt) return flow.deliveryStatus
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
