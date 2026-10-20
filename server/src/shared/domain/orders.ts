/**
 * A model (the design, e.g. 5069) is built for one or more customer orders. Each order is keyed by the
 * model code for order #1 and `${model}-${n}` for later orders, so records made before orders existed
 * (keyed by the plain 4-digit code) are order #1 without any re-keying. Part numbers always start with
 * the MODEL code: 5069-001-001 in every order of model 5069.
 */
export const MODEL_CODE = /^\d{4}$/
export const ORDER_KEY = /^\d{4}(?:-(?:[2-9]|[1-9]\d{1,2}))?$/

export const isOrderKey = (value: unknown): value is string => typeof value === 'string' && ORDER_KEY.test(value)

export function parseOrderKey(key: string): { model: string; orderNo: number } {
  const [model, number] = key.split('-')
  return { model, orderNo: number ? Number(number) : 1 }
}

export const orderKey = (model: string, orderNo: number) => orderNo === 1 ? model : `${model}-${orderNo}`
export const modelCodeOf = (key: string) => key.slice(0, 4)

/** "5069 · #2", inside the app. */
export function orderLabel(key: string) {
  const { model, orderNo } = parseOrderKey(key)
  return `${model} · #${orderNo}`
}
/** "5069 #2", on vendor documents (whose text layout uses · between fields). */
export function vendorOrderLabel(key: string) {
  const { model, orderNo } = parseOrderKey(key)
  return `${model} #${orderNo}`
}

/** Model code first, then the order number as a number (5069-2 before 5069-10). */
export function compareOrderKeys(a: string, b: string) {
  const left = parseOrderKey(a), right = parseOrderKey(b)
  return left.model.localeCompare(right.model) || left.orderNo - right.orderNo
}

/** An assembly of an order reads as its part-number prefix: 5069-001, never 5069-2-001. */
export const assemblyLabel = (key: string, assemblyCode: string) => `${modelCodeOf(key)}-${assemblyCode}`

export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Part numbers belong to the model: 5069-001-001 for every order of 5069. */
export const partNumberPattern = (key: string) => new RegExp(`^${escapeRegExp(modelCodeOf(key))}-\\d{3}-\\d{3}$`)
