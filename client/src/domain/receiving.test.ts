import { describe, expect, it } from 'vitest'
import { deliveryDelay, dueRange } from './receiving'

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

describe('how late a vendor order is', () => {
  const order = (deliveryStatus: 'Not ordered' | 'Ordered' | 'Received', extra: { revisedDate?: string; receivedDate?: string } = {}) =>
    ({ ...line('2026-10-20'), deliveryStatus, ...extra })

  it('counts an open order from its due day to today, and nothing before it is late', () => {
    expect(deliveryDelay(order('Ordered'), '2026-10-20')).toBeUndefined()
    expect(deliveryDelay(order('Ordered'), '2026-10-23')).toBe(3)
    // A revised day moves the count: the vendor warned of the delay.
    expect(deliveryDelay(order('Ordered', { revisedDate: '2026-10-22' }), '2026-10-23')).toBe(1)
  })

  it('stops counting on the day it was received, and an early or on-time receipt is 0', () => {
    expect(deliveryDelay(order('Received', { receivedDate: '2026-10-25' }), '2026-11-30')).toBe(5)
    expect(deliveryDelay(order('Received', { receivedDate: '2026-10-18' }))).toBe(0)
    expect(deliveryDelay(order('Received'))).toBeUndefined()
  })

  it('has no delay before the order goes out or without a due day', () => {
    expect(deliveryDelay(order('Not ordered'), '2026-12-01')).toBeUndefined()
    expect(deliveryDelay({ ...line(''), deliveryStatus: 'Ordered' }, '2026-12-01')).toBeUndefined()
  })
})
