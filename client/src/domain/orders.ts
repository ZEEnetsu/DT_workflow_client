/**
 * A model (the design, e.g. 5069) is built for one or more customer orders. An order is keyed by the
 * model code for order #1 and `${model}-${n}` after that; part numbers always start with the model code.
 * Mirrors server/src/shared/domain/orders.ts.
 */
export const ORDER_KEY = /^\d{4}(?:-(?:[2-9]|[1-9]\d{1,2}))?$/

export function parseOrderKey(key: string): { model: string; orderNo: number } {
  const [model, number] = key.split('-')
  return { model, orderNo: number ? Number(number) : 1 }
}

export const orderKey = (model: string, orderNo: number) => orderNo === 1 ? model : `${model}-${orderNo}`
export const modelCodeOf = (key: string) => key.slice(0, 4)

/** "5069 · #2" */
export function orderLabel(key: string) {
  const { model, orderNo } = parseOrderKey(key)
  return `${model} · #${orderNo}`
}
/** "#2" */
export const orderNoLabel = (key: string) => `#${parseOrderKey(key).orderNo}`

/** "Model 5069 #2" on a vendor document → the order key "5069-2". */
export function keyFromVendorLabel(label: string | undefined) {
  const match = /^(\d{4})(?:\s*#(\d+))?$/.exec(label?.trim() ?? '')
  return match ? orderKey(match[1], match[2] ? Number(match[2]) : 1) : undefined
}

/** Model code first, then the order number as a number (5069-2 before 5069-10). */
export function compareOrderKeys(a: string, b: string) {
  const left = parseOrderKey(a), right = parseOrderKey(b)
  return left.model.localeCompare(right.model) || left.orderNo - right.orderNo
}

/** An assembly of an order reads as its part-number prefix: 5069-001, never 5069-2-001. */
export const assemblyLabel = (key: string, assemblyCode: string) => `${modelCodeOf(key)}-${assemblyCode}`

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Part numbers belong to the model: 5069-001-001 in every order of 5069. */
export const partNumberPattern = (key: string) => new RegExp(`^${escapeRegExp(modelCodeOf(key))}-\\d{3}-\\d{3}$`)

export const SERIAL_PREFIX = /^[A-Z][A-Z0-9]{1,5}$/
/** 3-BPM5069: the running number, then the model's prefix and code. Mirrors the server. */
export const serialLabel = (prefix: string, modelCode: string, serial: number) => `${serial}-${prefix}${modelCode}`
/** "6-BPM5069 – 8-BPM5069" for a run, else the names one by one. */
export function serialRange(prefix: string, modelCode: string, serials: readonly number[]) {
  const sorted = [...serials].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const label = (serial: number) => serialLabel(prefix, modelCode, serial)
  const contiguous = sorted.every((serial, index) => index === 0 || serial === sorted[index - 1] + 1)
  return contiguous && sorted.length > 2 ? `${label(sorted[0])} – ${label(sorted.at(-1)!)}` : sorted.map(label).join(', ')
}
/**
 * A serial prefix from the name's initials (Bolt Press Machine → BPM); a one-word name gives its first three
 * letters; a prefix another model has gets a digit (BPM2). Mirrors the server.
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
  return ''
}
