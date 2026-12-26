import { z } from 'zod'
import { LIMITS } from '../../../shared/domain/input-rules.js'
import { line, phone, text } from '../../../shared/domain/input-schemas.js'

/** The supplier register's tabs; a vendor can be several types. */
export const VENDOR_CATEGORIES = ['Job work', 'Other job work', 'Raw material', 'Hardware'] as const
/** Machine columns of the register's JOB WORK tab; the vendor records how many of each it runs. */
export const VENDOR_MACHINES = ['VMC', 'Milling', 'CNC', 'Lathe', 'Big lathe', 'Surface grinder', 'Cup grinder', 'Cylindrical grinder', 'Sheet metal'] as const

const score = (label: string) => z.number().int(`${label} must be a whole number from 1 to 10.`).min(1, `${label} must be from 1 to 10.`).max(10, `${label} must be from 1 to 10.`).nullable().default(null)

/** Register attributes added to the original contact details; all but the type are optional. */
export const vendorAttributes = {
  categories: z.array(z.enum(VENDOR_CATEGORIES, 'Choose a vendor type from the list.')).min(1, 'Choose at least one vendor type.').max(VENDOR_CATEGORIES.length)
    .transform((values) => VENDOR_CATEGORIES.filter((category) => values.includes(category))),
  contactPerson: line('Contact person', { max: LIMITS.shortText }).default(''),
  alternatePhone: phone('Alternate phone number').default(''),
  preferenceRank: z.number().int('Preference rank must be a whole number.').min(1, 'Preference rank starts at 1.').max(999).nullable().default(null),
  machines: z.partialRecord(z.enum(VENDOR_MACHINES, 'Choose machines from the list.'), z.number().int('Machine counts must be whole numbers.').min(0, 'Machine counts cannot be negative.').max(99)).default({})
    // Zero means "none", so it is not stored; keys follow the register's column order.
    .transform((counts) => Object.fromEntries(VENDOR_MACHINES.filter((machine) => (counts[machine] ?? 0) > 0).map((machine) => [machine, counts[machine]!]))),
  qualityRating: score('Quality rating'),
  deliveryRating: score('On-time delivery rating'),
  /** Our allowance from the vendor's dispatch to arrival at our plant (e.g. Pune 4); it pre-fills STD quotes. Blank is unknown. */
  transitDays: z.number().int('Transit days must be a whole number.').min(0, 'Transit days cannot be negative.').max(90, 'Transit days can be at most 90.').nullable().default(null),
  areaOfWork: text('Area of work').default(''),
  remarks: text('Remarks').default(''),
}

/** History shows lists and machine counts as text, and a cleared value as blank. */
export function historyValue(value: unknown): unknown {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.join(', ')
  // JSONB reorders keys, so machines are listed in the register's column order.
  if (typeof value === 'object') {
    const counts = value as Record<string, unknown>
    return VENDOR_MACHINES.filter((machine) => counts[machine]).map((machine) => `${machine} ${counts[machine]}`).join(', ')
  }
  return value
}
