import type { Vendor } from '../../domain/types'
export interface VendorEvent {
  id: string; vendorCode: string; actor: string; at: string; reason: string
  changes: { field: string; before: unknown; after: unknown }[]
}
export interface VendorDirectory { vendors: Vendor[]; history: VendorEvent[] }
export type NewVendor = Omit<Vendor, 'code' | 'revision'>
async function request(path = '', method = 'GET', body?: unknown) {
  const response = await fetch(`/api/vendors${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? `Vendor request failed (${response.status}).`)
  return result
}
export const listVendors = (): Promise<VendorDirectory> => request()
export const createVendor = (fields: NewVendor): Promise<Vendor> => request('', 'POST', fields)
export const saveVendorContact = (vendor: Vendor, email: string, phone: string, reason: string): Promise<Vendor> => request(`/${encodeURIComponent(vendor.code)}`, 'PATCH', { email: email.trim(), phone: phone.trim(), revision: vendor.revision ?? 0, reason })
