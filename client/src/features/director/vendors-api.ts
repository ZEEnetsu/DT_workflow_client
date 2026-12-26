import type { DeliveryStage } from '../../domain/receiving'
import type { ArchivedOrder, EmailLog, Priority, Vendor } from '../../domain/types'
import type { VendorCategory, VendorMachine } from '../../domain/vendor-fields'
export interface VendorEvent {
  id: string; vendorCode: string; actor: string; role?: string; at: string; reason: string
  changes: { field: string; before: unknown; after: unknown }[]
}
export interface VendorDirectory { vendors: Vendor[]; history: VendorEvent[] }
/** Every editable detail, all present: the add dialog and the edit form send the full set. */
export interface NewVendor {
  name: string; email: string; phone: string; gstNumber: string; city: string; address: string
  categories: VendorCategory[]; contactPerson: string; alternatePhone: string
  preferenceRank: number | null; machines: Partial<Record<VendorMachine, number>>
  qualityRating: number | null; deliveryRating: number | null; areaOfWork: string; remarks: string
  /** Our days from the vendor to the plant: pre-fills its STD quotes; null when not set. */
  transitDays: number | null
}
async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/vendors${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Vendor request failed (${response.status}).`)
  return result
}
/** Trims text and leaves out machines without a count. */
export const trimmed = (fields: NewVendor): NewVendor => ({
  ...(Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])) as unknown as NewVendor),
  machines: Object.fromEntries(Object.entries(fields.machines).filter(([, count]) => (count ?? 0) > 0)),
})
export const listVendors = (): Promise<VendorDirectory> => request()
export const createVendor = (fields: NewVendor): Promise<Vendor> => request('', 'POST', trimmed(fields))
export const saveVendor = (vendor: Vendor, fields: NewVendor): Promise<Vendor> => request(`/${encodeURIComponent(vendor.code)}`, 'PATCH', { ...trimmed(fields), revision: vendor.revision ?? 0 })
export const deleteVendor = (vendor: Vendor): Promise<Vendor> => request(`/${encodeURIComponent(vendor.code)}`, 'DELETE', { revision: vendor.revision ?? 0 })

/**
 * One order of a part this vendor was asked about, quoted, chosen for or ordered, across all published
 * projects. A part a Quality re-order replaced has a row per order; `key` is unique per row.
 */
export interface VendorPartActivity {
  key: string
  partId: string; machineCode: string; machineName: string; partNo: string; partName: string; assemblyName: string
  /** Pieces that order covered: a re-order asks only for the replaced pieces. */
  quantity: number; priority: Priority; sourcing: 'RFQ' | 'Direct'; rfqSentAt?: string
  quote?: { price: string; expectedDate: string }
  /** This vendor won; `otherWinner` means another vendor was chosen. */
  winner: boolean; otherWinner: boolean; winnerChosenAt?: string
  poNumber?: string; orderSentAt?: string
  /** A sent order's receiving stage on the server's today: Ordered, Delayed or Received. */
  deliveryStage?: DeliveryStage
  /** A sent order's due day: PPC's revised day (`revisedDate`) when the vendor warned of a delay, else the quote's. */
  dueDate?: string; revisedDate?: string
  /** The India day PPC marked the order Received. */
  receivedDate?: string
  /** An earlier order of the part, kept for history after a re-order replaced it or the Director cancelled it. */
  archived?: boolean; archivedAt?: string; archiveReason?: ArchivedOrder['reason']
  /** The Director cancelled this vendor's order (or RFQ) on that archived order. */
  cancelled?: boolean
}
export interface VendorProfileData { vendor: Vendor; parts: VendorPartActivity[]; emails: EmailLog[]; history: VendorEvent[] }
/** PPC and the Director receive activity; Purchase Major receives directory details only. */
export const getVendorProfile = (code: string): Promise<VendorProfileData> => request(`/${encodeURIComponent(code)}/profile`)
