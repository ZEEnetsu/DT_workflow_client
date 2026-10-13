import type { Vendor } from './types'
import type { FilterField } from '../shared/components/Filters'

/** The supplier register's tabs; a vendor can be several types. Mirrors the server list. */
export const VENDOR_CATEGORIES = ['Job work', 'Other job work', 'Raw material', 'Hardware'] as const
export type VendorCategory = (typeof VENDOR_CATEGORIES)[number]
/** Machine columns of the register's JOB WORK tab, in the register's order. */
export const VENDOR_MACHINES = ['VMC', 'Milling', 'CNC', 'Lathe', 'Big lathe', 'Surface grinder', 'Cup grinder', 'Cylindrical grinder', 'Sheet metal'] as const
export type VendorMachine = (typeof VENDOR_MACHINES)[number]

/** "VMC × 2, Lathe × 3"; empty when the vendor records no machines. */
export const machineSummary = (vendor: Pick<Vendor, 'machines'>) =>
  VENDOR_MACHINES.filter((machine) => (vendor.machines?.[machine] ?? 0) > 0).map((machine) => `${machine} × ${vendor.machines![machine]}`).join(', ')

/** Vendors that machine parts: the ones PPC normally asks for quotations. */
export const jobWork = (vendor: Pick<Vendor, 'categories'>) => !!vendor.categories?.some((category) => category === 'Job work' || category === 'Other job work')

/** Directory order: preference rank first (1 = most preferred, unranked last), then name. */
export const byPreference = (a: Vendor, b: Vendor) => (a.preferenceRank ?? Infinity) - (b.preferenceRank ?? Infinity) || a.name.localeCompare(b.name)

/** RFQ picker order: job-work vendors first, then by preference. Nobody is left out. */
export const vendorPickerOrder = (a: Vendor, b: Vendor) => Number(jobWork(b)) - Number(jobWork(a)) || byPreference(a, b)

/** "8/10", or a dash when not rated. */
export const ratingLabel = (rating: number | null | undefined) => rating ? `${rating}/10` : '—'

const ratingBand = (rating: number | null | undefined) => !rating ? '' : rating >= 9 ? '9–10' : rating >= 7 ? '7–8' : '6 or less'

/** Vendor directory filters; `full` adds the Director's ratings and rank. */
export function vendorFilterFields(full: boolean): FilterField<Vendor>[] {
  return [
    { key: 'type', label: 'Type', values: (vendor) => vendor.categories ?? [], order: VENDOR_CATEGORIES },
    { key: 'city', label: 'City', values: (vendor) => vendor.city },
    { key: 'machines', label: 'Machines', values: (vendor) => VENDOR_MACHINES.filter((machine) => (vendor.machines?.[machine] ?? 0) > 0), order: VENDOR_MACHINES },
    { key: 'quality', label: 'Quality rating', values: (vendor) => ratingBand(vendor.qualityRating), order: ['9–10', '7–8', '6 or less'], hidden: !full },
    { key: 'delivery', label: 'On-time rating', values: (vendor) => ratingBand(vendor.deliveryRating), order: ['9–10', '7–8', '6 or less'], hidden: !full },
    { key: 'rank', label: 'Rank', values: (vendor) => vendor.preferenceRank ? 'Ranked' : 'Unranked', order: ['Ranked', 'Unranked'], hidden: !full },
  ]
}
