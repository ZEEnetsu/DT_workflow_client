import { describe, expect, it } from 'vitest'
import type { Vendor } from './types'
import { machineSummary, vendorIssues, vendorPickerOrder } from './vendor-fields'
import { vendorDetailLine } from '../features/ppc/quoteColumns'

const vendor = (code: string, extra: Partial<Vendor> = {}): Vendor => ({ code, name: code, email: `${code}@vendor.example`, phone: '', gstNumber: '', city: 'Mohali', address: '', ...extra })

describe('vendor register attributes', () => {
  it('orders the RFQ picker job-work first, then by preference rank, without hiding anyone', () => {
    const vendors = [
      vendor('steel', { categories: ['Raw material'], preferenceRank: 1 }),
      vendor('older'),
      vendor('lathe', { categories: ['Job work'], preferenceRank: 2 }),
      vendor('plating', { categories: ['Other job work'] }),
      vendor('vmc', { categories: ['Job work', 'Hardware'], preferenceRank: 1 }),
    ]
    expect([...vendors].sort(vendorPickerOrder).map((item) => item.code)).toEqual(['vmc', 'lathe', 'plating', 'steel', 'older'])
  })

  it('describes machines and the picker line, skipping what is not recorded', () => {
    expect(machineSummary(vendor('a', { machines: { Lathe: 3, VMC: 1, CNC: 0 } }))).toBe('VMC × 1, Lathe × 3')
    expect(vendorDetailLine(vendor('VEN-001', { categories: ['Job work'], qualityRating: 8, deliveryRating: 7 }))).toBe('VEN-001 · Mohali · Job work · Quality 8/10 · On-time 7/10')
    expect(vendorDetailLine(vendor('VEN-002', { city: '' }))).toBe('VEN-002')
    expect(vendorDetailLine(vendor('VEN-003', { deletedAt: '2026-10-01' }))).toBe('VEN-003 · deleted')
  })

  it('checks the register fields like the server: email required and unique among active vendors, phone required for a new vendor', () => {
    const form = { name: 'Precision Works', email: 'sales@precision.example', phone: '+91 98765 43210', alternatePhone: '', gstNumber: '', city: '', contactPerson: '', address: '', areaOfWork: '', remarks: '', categories: ['Job work'] }
    const vendors = [vendor('VEN-001', { name: 'Apex', email: 'Sales@Precision.example' }), vendor('VEN-002', { email: 'old@works.example', deletedAt: '2026-10-01' })]
    const taken = 'This email is already used by Apex (VEN-001). Each vendor needs its own email.'
    expect(vendorIssues(form, { phoneRequired: true, vendors })).toEqual({ email: taken })
    expect(vendorIssues({ ...form, email: 'old@works.example' }, { phoneRequired: true, vendors })).toEqual({})
    // Editing: the vendor itself, and an email it already had, are not compared.
    expect(vendorIssues(form, { phoneRequired: false, vendors, own: 'VEN-001' })).toEqual({})
    expect(vendorIssues(form, { phoneRequired: false, vendors, own: 'VEN-003', before: 'sales@precision.example' })).toEqual({})
    expect(vendorIssues({ ...form, email: '', phone: '' }, { phoneRequired: true })).toEqual({ email: 'Email is required.', phone: 'Phone number is required.' })
    expect(vendorIssues({ ...form, phone: '' }, { phoneRequired: false })).toEqual({})
    expect(vendorIssues({ ...form, name: ' ', alternatePhone: 'abc', contactPerson: 'c'.repeat(81), remarks: 'r'.repeat(601), categories: [] }, { phoneRequired: true })).toEqual({
      name: 'Company name is required.', alternatePhone: 'Enter a valid alternate phone number (7 to 15 digits).', contactPerson: 'Contact person can be at most 80 characters.',
      remarks: 'Remarks can be at most 600 characters.', categories: 'Choose at least one vendor type.',
    })
  })
})
