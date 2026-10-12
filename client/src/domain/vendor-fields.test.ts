import { describe, expect, it } from 'vitest'
import type { Vendor } from './types'
import { machineSummary, vendorPickerOrder } from './vendor-fields'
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
})
