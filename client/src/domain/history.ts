import { changesBetween } from './model'
import type { AppState, AuditEvent, Change, Part, Vendor } from './types'

/** How a value should be shown: as a status chip, money, a date, a list of vendors or plain text. */
export type ValueKind = 'text' | 'status' | 'money' | 'date' | 'datetime' | 'vendors' | 'file' | 'long'

/**
 * One change in words people use. `field` is the sheet column it belongs to (so Jump and the
 * column filters keep working); `label` is how it reads, e.g. "Apex Precision Works · quoted price".
 */
export interface ReadableChange extends Change { label: string; kind: ValueKind }
export type ReadableEvent = Omit<AuditEvent, 'changes'> & { changes: ReadableChange[] }

const EMPTY = '—'
// Keys the server stores for a part, and the sheet column each one is.
const PART_LABELS: Record<string, string> = {
  partNo: 'Part number', partName: 'Part name', assemblyName: 'Assembly', priority: 'Priority', batchPriority: 'Priority', quantity: 'Required quantity',
  material: 'Material', hardening: 'Hardening', surfaceTreatment: 'Surface treatment', drawnBy: 'Drawn by',
  drawing: 'PDF drawing', step: 'STEP file', dxf: 'DXF file', preview: 'Part preview',
}
const STATUS_FIELDS = new Set(['Route', 'Priority', 'Sourcing', 'Status', 'Delivery status', 'Raw material status'])
const VENDOR_FIELDS = new Set(['RFQ vendors', 'RFQ sent to', 'Winning vendor'])
const DATE_FIELDS = new Set(['Order date', 'Revised date', 'Raw material order date', 'Raw material expected date'])
const DATETIME_FIELDS = new Set(['RFQ sent', 'Order sent'])
const MONEY_FIELDS = new Set(['Raw material price'])
const FILE_FIELDS = new Set(['PDF drawing', 'STEP file', 'DXF file', 'Part preview'])
const LONG_FIELDS = new Set(['RFQ message', 'RFQ subject'])

/** Older entries stored values as JSON text ("\"Bracket\"", "{…}", "[…]"); read them back as values. */
export function parseStored(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!/^(["{[]|null$|true$|false$|-?\d)/.test(text)) return value
  try { return JSON.parse(text) } catch { return value }
}

const isBlank = (value: unknown) => value === undefined || value === null || value === '' || value === EMPTY || (Array.isArray(value) && !value.length)
const vendorName = (vendors: Vendor[], code: string) => vendors.find((vendor) => vendor.code === code)?.name ?? code
const longDate = (value: string, withTime: boolean) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
  return withTime ? `${day} · ${new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(date)}` : day
}

function kindOf(field: string): ValueKind {
  if (STATUS_FIELDS.has(field)) return 'status'
  if (VENDOR_FIELDS.has(field)) return 'vendors'
  if (DATE_FIELDS.has(field) || /^Quote .+ delivery$/.test(field) || /^Rework · .+ · (Expected return|Revised date)$/.test(field)) return 'date'
  if (DATETIME_FIELDS.has(field)) return 'datetime'
  if (MONEY_FIELDS.has(field) || /^Quote .+ price$/.test(field)) return 'money'
  if (FILE_FIELDS.has(field)) return 'file'
  if (LONG_FIELDS.has(field)) return 'long'
  return 'text'
}

/** Turns one stored value into text for its field: names for vendor codes, ₹ for prices, dates, file names. */
export function readableValue(field: string, raw: unknown, vendors: Vendor[]): string {
  const value = parseStored(raw)
  if (isBlank(value)) return EMPTY
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    if (typeof record.name === 'string') return record.name
    return Object.entries(record).filter(([, item]) => !isBlank(item)).map(([key, item]) => `${key} ${String(item)}`).join(', ') || EMPTY
  }
  const kind = kindOf(field)
  if (kind === 'vendors') {
    const codes = Array.isArray(value) ? value.map(String) : String(value).split(/,\s*/)
    return codes.filter(Boolean).map((code) => vendorName(vendors, code)).join(', ') || EMPTY
  }
  if (Array.isArray(value)) return value.map(String).join(', ') || EMPTY
  const text = String(value)
  if (kind === 'money') {
    const amount = Number(text.replace(/[₹,\s]/g, ''))
    return Number.isFinite(amount) ? `₹${amount.toLocaleString('en-IN')}` : text
  }
  if (kind === 'date' && /^\d{4}-\d{2}-\d{2}/.test(text)) return longDate(text, false)
  if (kind === 'datetime' && /^\d{4}-\d{2}-\d{2}T/.test(text)) return longDate(text, true)
  return text
}

/** How a field reads: quote fields name the vendor instead of its code. */
export function readableLabel(field: string, vendors: Vendor[]) {
  const quote = /^Quote (.+) (price|delivery|ref)$/.exec(field)
  if (quote) return `${vendorName(vendors, quote[1])} · ${{ price: 'quoted price', delivery: 'quoted delivery', ref: 'quotation ref.' }[quote[2]]}`
  return field
}

const readable = (field: string, before: unknown, after: unknown, vendors: Vendor[], extra: Partial<Change> = {}): ReadableChange =>
  ({ ...extra, field, label: readableLabel(field, vendors), kind: kindOf(field), before: readableValue(field, before, vendors), after: readableValue(field, after, vendors) })

/** A stand-in part, so a stored planning blob can be compared field by field even if the part is gone. */
const shell = (part: Part | undefined): Part => part ?? ({ id: '', machineCode: '', kind: 'MFG', partNo: '', partName: '', assemblyName: '', priority: 'Normal', quantity: 1, material: '', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' } } as Part)

/**
 * The changes of one history entry in plain words. Old and new entries both work: a whole stored
 * planning object ("ppc") is split into the columns that actually changed.
 */
export function readableChanges(event: Pick<AuditEvent, 'partId' | 'changes'>, state: Pick<AppState, 'parts' | 'vendors'>): ReadableChange[] {
  const part = state.parts.find((item) => item.id === event.partId)
  return event.changes.flatMap((change): ReadableChange[] => {
    const extra = { ...(change.note ? { note: change.note } : {}) }
    if (change.field === 'ppc') {
      const before = parseStored(change.before), after = parseStored(change.after)
      const base = shell(part)
      const asPlan = (value: unknown) => (value && typeof value === 'object' ? value : { route: 'Unassigned' }) as Part['ppc']
      return changesBetween({ ...base, ppc: asPlan(before) }, { ...base, ppc: asPlan(after) })
        .map((item) => readable(item.field, item.before, item.after, state.vendors, extra))
    }
    return [readable(PART_LABELS[change.field] ?? change.field, change.before, change.after, state.vendors, extra)]
  }).filter((change) => change.before !== change.after || change.field === 'Part added')
}

export const readableEvent = (event: AuditEvent, state: Pick<AppState, 'parts' | 'vendors'>): ReadableEvent => ({ ...event, changes: readableChanges(event, state) })
