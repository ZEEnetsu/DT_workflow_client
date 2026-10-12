import type { Vendor } from './types'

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
