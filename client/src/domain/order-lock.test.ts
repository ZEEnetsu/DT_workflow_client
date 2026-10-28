import { describe, expect, it } from 'vitest'
import { orderLock, orderReadOnly, RECEIVING_ON_HOLD } from './model'
import { lockedColumns, ppcColumns } from '../features/ppc/columns'

const machines = [
  { code: '5069', status: 'Active' as const },
  { code: '5070', status: 'On hold' as const, hold: { since: '2026-10-28T05:00:00.000Z', reason: 'Client payment pending' } },
  { code: '5071', status: 'Completed' as const },
]

describe('read-only orders on the PPC sheets', () => {
  it('says why an order is locked: completed, or on hold with the Director\'s reason', () => {
    expect(orderLock(machines, '5069')).toBeNull()
    expect(orderLock(machines, '5070')).toEqual({
      reason: 'Order on hold: Client payment pending. Its parts are read-only until the Director resumes it.', label: 'Order on hold', held: true,
      receiving: 'Order on hold: Client payment pending. Deliveries can still be marked Received.',
    })
    expect(orderReadOnly(machines, '5071')).toBe('Order completed: its parts are read-only.')
  })

  it('keeps only the receiving columns open on an order on hold', () => {
    const all = ppcColumns([])
    const columns = lockedColumns(all, orderReadOnly(machines, '5070'), RECEIVING_ON_HOLD)
    // Open columns come back as they were; every other one is locked with the hold's reason.
    const open = columns.filter((column, index) => column === all[index]).map((column) => column.key)
    expect(open.sort()).toEqual([...RECEIVING_ON_HOLD].sort())
  })
})
