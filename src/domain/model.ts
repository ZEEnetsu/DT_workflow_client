import { defaultMaterialFlow, defaultVendorFlow, vendors } from '../data/demo'
import type { AppState, AuditEvent, Change, DemoUser, EmailLog, Part, Quote, VendorFlow } from './types'

const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
const dateOnly = (at: string) => at.slice(0, 10)
const clean = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '—'
  if (Array.isArray(value)) return value.length ? value.map(clean).join(', ') : '—'
  return String(value)
}

function trackedFields(part: Part): Record<string, string> {
  const vendor = part.ppc.vendor
  const material = part.ppc.material
  return {
    'Part number': clean(part.partNo),
    'Part name': clean(part.partName),
    'Assembly': clean(part.assemblyName),
    'Priority': clean(part.priority),
    'Required quantity': clean(part.quantity),
    'Material': clean(part.material),
    'Hardening': clean(part.hardening),
    'Surface treatment': clean(part.surfaceTreatment),
    'Drawn by': clean(part.drawnBy),
    'PDF drawing': clean(part.drawing?.name),
    'STEP file': clean(part.step?.name),
    'Route': clean(part.ppc.route),
    'RFQ vendors': clean(vendor?.selectedVendorCodes),
    'RFQ subject': clean(vendor?.rfqSubject),
    'RFQ message': clean(vendor?.rfqBody),
    'RFQ sent': clean(vendor?.rfqSentAt),
    'Quotes': clean(vendor?.quotes.map((quote) => `${quote.vendorCode}: ₹${quote.price || '—'} / ${quote.expectedDate || '—'}`)),
    'Winning vendor': clean(vendor?.winningVendorCode),
    'Order sent': clean(vendor?.orderSentAt),
    'Order date': clean(vendor?.orderDate),
    'Delivery status': clean(vendor?.deliveryStatus),
    'Raw material supplier': clean(material?.supplier),
    'Raw material price': clean(material?.price),
    'Raw material order date': clean(material?.orderDate),
    'Raw material expected date': clean(material?.expectedDate),
    'Raw material status': clean(material?.status),
    'Assigned Mechanist': clean(material?.assignedMachinist),
  }
}

export function changesBetween(before: Part, after: Part): Change[] {
  const a = trackedFields(before)
  const b = trackedFields(after)
  return Object.keys(a).filter((key) => a[key] !== b[key]).map((field) => ({ field, before: a[field], after: b[field] }))
}

export function commitPart(state: AppState, candidate: Part, user: DemoUser, reason: string, at = new Date().toISOString()): AppState {
  if (!reason.trim()) throw new Error('Enter a reason before saving this change.')
  const index = state.parts.findIndex((part) => part.id === candidate.id)
  if (index < 0) throw new Error('This part no longer exists.')
  const before = state.parts[index]
  if (candidate.kind !== before.kind) throw new Error('A part cannot change between MFG and STD lists.')
  if (!candidate.partNo.trim() || !candidate.partName.trim() || !candidate.assemblyName.trim() || !candidate.material.trim()) {
    throw new Error('Part number, name, assembly, and material are required.')
  }
  if (candidate.machineCode !== before.machineCode) throw new Error('A part cannot be moved to another machine.')
  if (!new RegExp(`^${candidate.machineCode}-\\d{3}-\\d{3}$`).test(candidate.partNo)) {
    throw new Error(`Use part number format ${candidate.machineCode}-001-001 (machine–assembly–part).`)
  }
  if (state.parts.some((part) => part.id !== candidate.id && part.machineCode === candidate.machineCode && part.partNo === candidate.partNo)) {
    throw new Error('This part number is already used on the machine.')
  }
  if (!Number.isInteger(candidate.quantity) || candidate.quantity < 1) throw new Error('Required quantity must be a whole number above zero.')
  if (user.role === 'Designer' && JSON.stringify(candidate.ppc) !== JSON.stringify(before.ppc)) {
    throw new Error('Designer cannot edit PPC routing or purchasing fields.')
  }
  if (user.role === 'PPC') {
    const oldDesign = { ...before, ppc: undefined }
    const newDesign = { ...candidate, ppc: undefined }
    if (JSON.stringify(oldDesign) !== JSON.stringify(newDesign)) throw new Error('PPC cannot edit Designer fields or files.')
    if (candidate.kind !== 'MFG' || !candidate.drawing) throw new Error('PPC can work only on MFG parts with a PDF drawing.')
  }

  let after = candidate
  if (before.ppc.route !== candidate.ppc.route) {
    after = {
      ...candidate,
      ppc: candidate.ppc.route === 'Vendor'
        ? { route: 'Vendor', vendor: defaultVendorFlow() }
        : candidate.ppc.route === 'In-house'
          ? { route: 'In-house', material: defaultMaterialFlow() }
          : { route: 'Unassigned' },
    }
  }
  const vendor = after.ppc.vendor
  if (after.ppc.route === 'Vendor') {
    if (!vendor) throw new Error('Vendor route details are missing.')
    if (vendor.selectedVendorCodes.length > 5) throw new Error('Choose no more than five vendors for one part.')
    if (new Set(vendor.selectedVendorCodes).size !== vendor.selectedVendorCodes.length) throw new Error('A vendor cannot be selected twice.')
    if (before.ppc.vendor?.rfqSentAt && JSON.stringify(vendor.selectedVendorCodes) !== JSON.stringify(before.ppc.vendor.selectedVendorCodes)) {
      throw new Error('Vendor selection is locked after RFQs are sent. Change the route with a reason to restart.')
    }
    if (vendor.winningVendorCode && !vendor.selectedVendorCodes.includes(vendor.winningVendorCode)) {
      throw new Error('Choose a winning vendor from the RFQ recipients.')
    }
  }
  if (after.ppc.route === 'In-house' && after.ppc.material?.assignedMachinist && after.ppc.material.status !== 'Received') {
    throw new Error('Raw material must be Received before assigning a Mechanist.')
  }
  const changes = changesBetween(before, after)
  if (!changes.length) throw new Error('No fields changed in this row.')
  const event: AuditEvent = { id: id(), partId: before.id, actor: user.name, role: user.role, at, reason: reason.trim(), changes }
  const parts = [...state.parts]
  parts[index] = after
  return { ...state, parts, audit: [event, ...state.audit] }
}

function fillTemplate(template: string, part: Part, vendorName: string): string {
  return template
    .replaceAll('{partNo}', part.partNo)
    .replaceAll('{partName}', part.partName)
    .replaceAll('{quantity}', String(part.quantity))
    .replaceAll('{vendorName}', vendorName)
}

export function sendRfq(state: AppState, partId: string, user: DemoUser, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  if (!part || part.ppc.route !== 'Vendor' || !part.ppc.vendor || !part.drawing) throw new Error('This part is not ready for an RFQ.')
  const flow = part.ppc.vendor
  if (flow.rfqSentAt) throw new Error('RFQs have already been sent for this part.')
  if (flow.selectedVendorCodes.length < 1 || flow.selectedVendorCodes.length > 5) throw new Error('Choose one to five vendors first.')
  if (!flow.rfqSubject.trim() || !flow.rfqBody.trim()) throw new Error('Enter an RFQ subject and message.')
  const messages: EmailLog[] = flow.selectedVendorCodes.map((vendorCode) => {
    const vendor = vendors.find((item) => item.code === vendorCode)
    if (!vendor) throw new Error(`Unknown vendor ${vendorCode}.`)
    return {
      id: id(), partId, vendorCode, kind: 'RFQ',
      subject: fillTemplate(flow.rfqSubject, part, vendor.name),
      body: fillTemplate(flow.rfqBody, part, vendor.name),
      attachmentNames: [part.drawing!.name, ...(part.step ? [part.step.name] : [])],
      actor: user.name, at,
    }
  })
  const nextPart: Part = { ...part, ppc: { ...part.ppc, vendor: { ...flow, rfqSentAt: at } } }
  const changed = commitPart(state, nextPart, user, `Simulated RFQ email to ${flow.selectedVendorCodes.length} vendor${flow.selectedVendorCodes.length === 1 ? '' : 's'}`, at)
  return { ...changed, emails: [...messages, ...changed.emails] }
}

export function winningQuote(flow: VendorFlow): Quote | undefined {
  return flow.quotes.find((quote) => quote.vendorCode === flow.winningVendorCode)
}

export function sendOrder(state: AppState, partId: string, user: DemoUser, at = new Date().toISOString()): AppState {
  const part = state.parts.find((item) => item.id === partId)
  if (!part || part.ppc.route !== 'Vendor' || !part.ppc.vendor?.rfqSentAt || !part.drawing) throw new Error('Send the RFQ first.')
  const flow = part.ppc.vendor
  if (flow.orderSentAt) throw new Error('An order email has already been sent for this part.')
  const quote = winningQuote(flow)
  if (!quote?.price || !quote.expectedDate) throw new Error('Record a winning vendor, price, and expected delivery date first.')
  const vendor = vendors.find((item) => item.code === quote.vendorCode)
  if (!vendor) throw new Error('The winning vendor could not be found.')
  const nextPart: Part = {
    ...part,
    ppc: { ...part.ppc, vendor: { ...flow, orderSentAt: at, orderDate: dateOnly(at), deliveryStatus: 'Ordered' } },
  }
  const changed = commitPart(state, nextPart, user, `Simulated order email to ${vendor.name}`, at)
  const message: EmailLog = {
    id: id(), partId, vendorCode: vendor.code, kind: 'ORDER',
    subject: `Purchase order · ${part.partNo} · ${part.partName}`,
    body: `Dear ${vendor.name},\n\nPlease proceed with ${part.quantity} × ${part.partName} (${part.partNo}) at the agreed price of ₹${quote.price}. Expected delivery: ${quote.expectedDate}. The drawing and optional STEP file are attached.\n\nRegards,\nDenso Tech PPC`,
    attachmentNames: [part.drawing.name, ...(part.step ? [part.step.name] : [])],
    actor: user.name, at,
  }
  return { ...changed, emails: [message, ...changed.emails] }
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
  if (flow?.winningVendorCode) return 'Winner selected'
  if (flow?.rfqSentAt) return 'Awaiting quote decision'
  return 'Choose vendors'
}

export function activityForPart(state: AppState, partId: string) {
  return state.audit.filter((event) => event.partId === partId)
}
