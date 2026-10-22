import type { Vendor } from './types'
import type { FilterField } from '../shared/components/Filters'
import { cleanEmail, cleanLine, emailIssue, gstinIssue, hasHidden, lineIssue, LIMITS, phoneIssue, textIssue } from './input-rules'

/** The supplier register's tabs; a vendor can be several types. Mirrors the server list. */
export const VENDOR_CATEGORIES = ['Job work', 'Other job work', 'Raw material', 'Hardware'] as const
export type VendorCategory = (typeof VENDOR_CATEGORIES)[number]
/** Machine columns of the register's JOB WORK tab, in the register's order. */
export const VENDOR_MACHINES = ['VMC', 'Milling', 'CNC', 'Lathe', 'Big lathe', 'Surface grinder', 'Cup grinder', 'Cylindrical grinder', 'Sheet metal'] as const
export type VendorMachine = (typeof VENDOR_MACHINES)[number]

/** The register's text fields as the form holds them. */
export interface VendorText {
  name: string; email: string; phone: string; alternatePhone: string; gstNumber: string; city: string; contactPerson: string
  address: string; areaOfWork: string; remarks: string; categories: readonly string[]
}
export type VendorIssues = Partial<Record<keyof VendorText, string>>

/** The active vendor (other than `own`) already using `email`, compared ignoring case, with the server's message. */
export function emailTakenBy(vendors: readonly Vendor[], email: string, own?: string) {
  const wanted = cleanEmail(email).toLowerCase()
  const other = wanted ? vendors.find((vendor) => vendor.code !== own && !vendor.deletedAt && (vendor.email ?? '').trim().toLowerCase() === wanted) : undefined
  return other ? `This email is already used by ${other.name} (${other.code}). Each vendor needs its own email.` : undefined
}

/**
 * The server's vendor rules with its messages, shown beside each field before saving. The email goes to every RFQ
 * and purchase order, so it is required and each active vendor has its own; like the server, an unchanged email
 * (`before`) is not compared, so vendors saved before the rule stay editable. A new vendor needs a phone number.
 */
export function vendorIssues(fields: VendorText, { phoneRequired, vendors = [], own, before }: { phoneRequired: boolean; vendors?: readonly Vendor[]; own?: string; before?: string }): VendorIssues {
  const issues: VendorIssues = {}
  const required = (label: string, value: string, issue: string | undefined) => cleanLine(value) || hasHidden(value) ? issue : `${label} is required.`
  const changed = cleanEmail(fields.email).toLowerCase() !== (before ?? '').trim().toLowerCase()
  const found: VendorIssues = {
    name: lineIssue('Company name', fields.name, { min: 2 }),
    email: required('Email', fields.email, emailIssue(fields.email)) ?? (changed ? emailTakenBy(vendors, fields.email, own) : undefined),
    phone: phoneRequired ? required('Phone number', fields.phone, phoneIssue(fields.phone)) : phoneIssue(fields.phone),
    alternatePhone: phoneIssue(fields.alternatePhone, 'Alternate phone number'),
    gstNumber: gstinIssue(fields.gstNumber),
    city: lineIssue('City', fields.city, { max: LIMITS.shortText }),
    contactPerson: lineIssue('Contact person', fields.contactPerson, { max: LIMITS.shortText }),
    address: textIssue('Address', fields.address),
    areaOfWork: textIssue('Area of work', fields.areaOfWork),
    remarks: textIssue('Remarks', fields.remarks),
    categories: fields.categories.length ? undefined : 'Choose at least one vendor type.',
  }
  for (const [key, message] of Object.entries(found) as [keyof VendorText, string | undefined][]) if (message) issues[key] = message
  return issues
}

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
