import { describe, expect, it } from 'vitest'
import { dueRange } from './receiving'

const line = (expectedDate: string, revisedDate?: string) => ({ quotes: [{ vendorCode: 'V1', price: '', expectedDate }], winningVendorCode: 'V1', ...(revisedDate ? { revisedDate } : {}) })

describe('a purchase order due range', () => {
  it('reads one day, a range within a month, across months and across years, as the PO email heads it', () => {
    expect(dueRange([line('2026-11-12'), line('2026-11-12')])).toEqual({ from: '2026-11-12', to: '2026-11-12', label: '12 Nov' })
    expect(dueRange([line('2026-11-21'), line('2026-11-12')])?.label).toBe('12–21 Nov')
    expect(dueRange([line('2026-10-28'), line('2026-11-03')])?.label).toBe('28 Oct – 3 Nov')
    expect(dueRange([line('2026-12-28'), line('2027-01-03')])?.label).toBe('28 Dec 2026 – 3 Jan 2027')
  })

  it("follows each line's revised day and skips lines without one", () => {
    expect(dueRange([line('2026-11-12', '2026-11-30'), line('2026-11-14'), line('')])?.label).toBe('14–30 Nov')
    expect(dueRange([line('')])).toBeUndefined()
  })
})
