import type { PartRecord } from './state.js'

export const emptyValue = (value: unknown): boolean => value == null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length
const equal = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
// Moving back from Received needs a reason; Delayed is worked out from the due day, never stored.
const deliveryNext: Record<string, string[]> = {
  'Not ordered': ['Ordered', 'Received'],
  Ordered: ['Received'],
}
const defaultMessages = [
  'Please quote for this part.',
  'Dear {vendorName},\n\nPlease provide your quotation for {quantity} × {partName} ({partNo}) for Denso Tech. The PDF drawing and optional STEP file are attached for reference.\n\nPlease include your price and expected delivery date.\n\nRegards,\nDenso Tech PPC',
]

/** Raw saved values decide whether an edit is a correction; zero and false are filled. */
export function correction(field: string, before: unknown, after: unknown): boolean {
  if (equal(before, after) || emptyValue(before)) return false
  if (field === 'route' && before === 'Unassigned') return false
  // Choosing RFQ or direct ordering is a planning choice; a dropped price is still its own correction.
  if (field === 'vendor.sourcing') return false
  // PPC's cancellation request is the server's to keep; receiving the parts simply ends it.
  if (field === 'vendor.cancelRequest') return false
  if (field === 'material.status') {
    const steps = ['Needed', 'Ordered', 'Received']
    return !(steps.indexOf(String(before)) >= 0 && steps.indexOf(String(after)) > steps.indexOf(String(before)))
  }
  if (field === 'vendor.deliveryStatus') return !(deliveryNext[String(before)] ?? []).includes(String(after))
  if (field === 'vendor.rfqSubject' && before === 'Quotation request · {partNo} · {partName}') return false
  if (field === 'vendor.rfqBody' && defaultMessages.includes(String(before))) return false
  if (field === 'vendor.selectedVendorCodes' && Array.isArray(before) && Array.isArray(after)) return before.some((code) => !after.includes(code))
  return true
}

/** Inspect effective, server-normalized fields, including each quote independently. */
export function partCorrections(before: PartRecord, after: PartRecord): string[] {
  const fields = ['partNo', 'partName', 'assemblyName', 'priority', 'quantity', 'material', 'hardening', 'surfaceTreatment', 'drawnBy', 'drawing', 'step', 'dxf', 'preview'] as const
  // The priority compared is the one the order works to: PPC's for this order, else the Designer's.
  const was = { ...before, priority: before.batchPriority ?? before.priority }, now = { ...after, priority: after.batchPriority ?? after.priority }
  const found = fields.filter((field) => correction(field, was[field], now[field])) as string[]
  if (before.ppc.route !== after.ppc.route) {
    if (correction('route', before.ppc.route, after.ppc.route)) found.push('route')
    return found
  }
  // Switching to a direct order keeps one vendor and closes the quotations; both are part of that choice.
  // The agreed price replaces any earlier quote, which stays in the history.
  const toDirect = record(after.ppc.vendor).sourcing === 'Direct' && record(before.ppc.vendor).sourcing !== 'Direct'
  for (const group of ['vendor', 'material']) {
    const a = record(before.ppc[group]), b = record(after.ppc[group])
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (toDirect && group === 'vendor' && (key === 'selectedVendorCodes' || key === 'quotes')) continue
      if (key === 'quotes') {
        const quotes = Array.isArray(a.quotes) ? a.quotes.map(record) : []
        const next = Array.isArray(b.quotes) ? b.quotes.map(record) : []
        for (const quote of quotes) for (const field of ['price', 'expectedDate']) {
          if (correction(field, quote[field], next.find((item) => item.vendorCode === quote.vendorCode)?.[field])) found.push(`quote.${quote.vendorCode}.${field}`)
        }
      } else if (correction(`${group}.${key}`, a[key], b[key])) found.push(`${group}.${key}`)
    }
  }
  const oldOperations = Array.isArray(before.ppc.operations) ? before.ppc.operations as { type?: string; hoursPerPiece?: string }[] : []
  const newOperations = Array.isArray(after.ppc.operations) ? after.ppc.operations as { type?: string; hoursPerPiece?: string }[] : []
  for (let index = 0; index < 5; index++) {
    for (const key of ['type', 'hoursPerPiece'] as const) {
      if (correction(`operations.${index}.${key}`, oldOperations[index]?.[key], newOperations[index]?.[key])) found.push(`operation ${index + 1} ${key === 'type' ? 'machine' : 'hr/part'}`)
    }
  }
  return found
}
