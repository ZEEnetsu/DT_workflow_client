import { describe, expect, it } from 'vitest'
import { emptyState, nextPoNumber, nextRfqNumber } from '../../src/modules/workflow/application/state.js'

describe('purchase-order numbers', () => {
  it('issues PO-YY-NNNNN in sequence', () => {
    const first = nextPoNumber(emptyState(), new Date('2026-10-11T06:00:00Z'))
    expect(first.poNumber).toBe('PO-26-00001')
    const second = nextPoNumber(first.state, new Date('2026-10-12T06:00:00Z'))
    expect(second.poNumber).toBe('PO-26-00002')
    expect(second.state.poCounter).toEqual({ year: 2026, last: 2 })
  })

  it('restarts the count each calendar year, in India time', () => {
    const lateDecember = { ...emptyState(), poCounter: { year: 2026, last: 412 } }
    // 31 Dec 23:59 IST is still 2026; 1 Jan 00:01 IST is already 2027 although UTC is still 31 Dec.
    expect(nextPoNumber(lateDecember, new Date('2026-12-31T18:29:00Z')).poNumber).toBe('PO-26-00413')
    expect(nextPoNumber(lateDecember, new Date('2026-12-31T18:31:00Z')).poNumber).toBe('PO-27-00001')
  })

  it('refuses to wrap past 99999 in one year', () => {
    expect(nextPoNumber({ ...emptyState(), poCounter: { year: 2026, last: 99_998 } }, new Date('2026-06-01T00:00:00Z')).poNumber).toBe('PO-26-99999')
    expect(() => nextPoNumber({ ...emptyState(), poCounter: { year: 2026, last: 99_999 } }, new Date('2026-06-01T00:00:00Z'))).toThrow('exhausted')
  })

  it('issues RFQ-YY-NNNNN from its own counter', () => {
    const po = nextPoNumber(emptyState(), new Date('2026-10-11T06:00:00Z'))
    const first = nextRfqNumber(po.state, new Date('2026-10-11T06:00:00Z'))
    expect(first.rfqNumber).toBe('RFQ-26-00001')
    expect(first.state.poCounter).toEqual({ year: 2026, last: 1 })
    const second = nextRfqNumber(first.state, new Date('2026-12-31T18:31:00Z'))
    expect(second.rfqNumber).toBe('RFQ-27-00001')
    expect(second.state.rfqCounter).toEqual({ year: 2027, last: 1 })
  })
})
