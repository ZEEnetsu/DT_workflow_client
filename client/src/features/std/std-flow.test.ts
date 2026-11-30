import { describe, expect, it } from 'vitest'
import { stdDay, stdDelay, stdPending, stdStatus } from './std-flow'
import type { StdLine } from './std-api'
import { stdReviewMailbox } from './std-api'

const base: StdLine = {
  id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 2, inStock: 0, orderQty: 2, receivedQty: 0, revision: 1,
  approvedAt: '2026-11-16T06:00:00Z', assigneeId: 'buyer', poSentAt: '2026-11-17T06:00:00Z', expectedAt: '2026-11-20',
  part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' },
}

describe('STD delay and pending status', () => {
  it('points legacy uncertain emails to the old PPC mailbox', () => {
    const dispatch = { id: 'd1', lineId: 'line-1', kind: 'ORDER' as const, vendorCode: 'V1', status: 'uncertain' }
    expect(stdReviewMailbox(dispatch)).toBe('the previous PPC mailbox')
    expect(stdReviewMailbox({ ...dispatch, senderMailbox: 'purchase@example.test' })).toBe('purchase@example.test')
  })
  it('matches MFG for open orders: blank before and on the due day, red delay afterwards', () => {
    expect(stdDelay(base, '2026-11-19')).toBeUndefined()
    expect(stdDelay(base, '2026-11-20')).toBeUndefined()
    expect(stdDelay(base, '2026-11-21')).toBe(1)
    expect(stdStatus(base, '2026-11-21')).toBe('Delayed')
    expect(stdPending(base)).toBe(true)
  })
  it('shows signed days when the final quantity arrives early, on time, or late', () => {
    const received = (day: string): StdLine => ({ ...base, receivedQty: 2, receipts: [{ id: 'r1', quantity: 2, receivedAt: day, actor: 'Buyer' }] })
    expect(stdDelay(received('2026-11-18'), '2026-11-25')).toBe(-2)
    expect(stdDelay(received('2026-11-20'), '2026-11-25')).toBe(0)
    expect(stdDelay(received('2026-11-22'), '2026-11-25')).toBe(2)
    expect(stdStatus(received('2026-11-22'), '2026-11-25')).toBe('Received')
    expect(stdPending(received('2026-11-22'))).toBe(false)
  })
  it('uses the revised India date and waits for the final receipt when deliveries are partial', () => {
    const partial: StdLine = { ...base, revisedExpectedAt: '2026-11-22T09:00:00Z', receivedQty: 1, receipts: [{ id: 'r1', quantity: 1, receivedAt: '2026-11-18T08:00:00Z', actor: 'Buyer' }] }
    expect(stdDelay(partial, '2026-11-23')).toBe(1)
    const complete = { ...partial, receivedQty: 2, receipts: [...partial.receipts!, { id: 'r2', quantity: 1, receivedAt: '2026-11-21', actor: 'Buyer' }] }
    expect(stdDelay(complete, '2026-11-25')).toBe(-1)
    expect(stdDay('2026-11-17T20:00:00Z')).toBe('2026-11-18')
  })
  it('does not assign delay to parts without a sent PO or due date', () => {
    expect(stdDelay({ ...base, poSentAt: undefined }, '2026-11-25')).toBeUndefined()
    expect(stdDelay({ ...base, expectedAt: undefined }, '2026-11-25')).toBeUndefined()
  })
  it('shows a direct Minor receipt as Received without a PO', () => {
    const minor = { ...base, purchaseRoute: 'minor' as const, poSentAt: undefined, expectedAt: undefined, receivedQty: 2 }
    expect(stdStatus(minor)).toBe('Received')
    expect(stdPending(minor)).toBe(false)
  })
})
