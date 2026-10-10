import type { Vendor } from '../../domain/types'
export interface VendorEvent {
  id: string; vendorCode: string; actor: string; role?: string; at: string; reason: string
  changes: { field: string; before: unknown; after: unknown }[]
}
export interface VendorDirectory { vendors: Vendor[]; history: VendorEvent[] }
export type NewVendor = Omit<Vendor, 'code' | 'revision' | 'deletedAt' | 'deletedBy'>
async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/vendors${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Vendor request failed (${response.status}).`)
  return result
}
const trimmed = (fields: NewVendor): NewVendor => ({ name: fields.name.trim(), email: fields.email.trim(), phone: fields.phone.trim(), gstNumber: fields.gstNumber.trim(), city: fields.city.trim(), address: fields.address.trim() })
export const listVendors = (): Promise<VendorDirectory> => request()
export const createVendor = (fields: NewVendor): Promise<Vendor> => request('', 'POST', fields)
export const saveVendor = (vendor: Vendor, fields: NewVendor): Promise<Vendor> => request(`/${encodeURIComponent(vendor.code)}`, 'PATCH', { ...trimmed(fields), revision: vendor.revision ?? 0 })
export const deleteVendor = (vendor: Vendor): Promise<Vendor> => request(`/${encodeURIComponent(vendor.code)}`, 'DELETE', { revision: vendor.revision ?? 0 })
