import { describe, expect, it } from 'vitest'
import { BATCH_LIMIT, batchLine, compareBatches, latestBatches, matchesBatch, pickerBatches } from './batches'
import type { Batch } from './types'

const batch = (code: string, since: string | undefined, extra: Partial<Batch> = {}): Batch => {
  const [model, orderNo = '1'] = code.split('-')
  return { code, name: 'Bearing Press Machine', status: 'Active', modelCode: model, orderNo: Number(orderNo), firstSerial: `1-BPM${model}`, serialNames: [`1-BPM${model}`], machineCount: 1, ...(since ? { since } : {}), ...extra }
}
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T06:00:00.000Z`

describe('batches', () => {
  it('reads as one line: first serial │ model │ name ×machines', () => {
    const third = batch('5069-2', day(2), { firstSerial: '3-BPM5069', serialNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, internal: true })
    expect(batchLine(third)).toMatchObject({ serial: '3-BPM5069', model: '5069', count: 3, orderNo: 2, client: 'Internal', text: '3-BPM5069 │ 5069 │ Bearing Press Machine ×3' })
    expect(batchLine(batch('5070', day(1), { company: 'Bajaj' })).client).toBe('Bajaj')
  })

  it('sorts newest first, then by model and order number, with undated batches last', () => {
    const sorted = [batch('5069', day(1)), batch('5070', undefined), batch('5069-2', day(3)), batch('5069-3', undefined), batch('5071', day(3)), batch('5069-4', day(3))].sort(compareBatches)
    expect(sorted.map((item) => item.code)).toEqual(['5071', '5069-4', '5069-2', '5069', '5070', '5069-3'])
  })

  it('finds a batch by any of its serials, its model, name, order or client', () => {
    const third = batch('5069-2', day(2), { firstSerial: '3-BPM5069', serialNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, internal: true })
    for (const query of ['4-bpm5069', '5-BPM', '5069', 'bearing', '5069 · #2', 'internal']) expect(matchesBatch(third, query)).toBe(true)
    expect(matchesBatch(third, '6-BPM5069')).toBe(false)
    expect(matchesBatch(batch('5070', day(1), { company: 'Bajaj' }), 'baj')).toBe(true)
  })

  it('lists the 10 newest, keeps an older selected batch, and searches every batch with a count of the rest', () => {
    const all = Array.from({ length: 14 }, (_, index) => batch(`5069-${index + 2}`, day(index + 1)))
    expect(latestBatches(all).map((item) => item.code)).toEqual(Array.from({ length: BATCH_LIMIT }, (_, index) => `5069-${15 - index}`))
    const plain = pickerBatches(all, '')
    expect(plain.items).toHaveLength(BATCH_LIMIT)
    expect(plain.more).toBe(0)
    // The selected batch is older than the ten: it stays in the list, last.
    expect(pickerBatches(all, '', '5069-2').items.map((item) => item.code).at(-1)).toBe('5069-2')
    expect(pickerBatches(all, '', '5069-2').items).toHaveLength(BATCH_LIMIT + 1)
    // A search reaches all fourteen: the first ten and how many more.
    const found = pickerBatches(all, 'bpm5069')
    expect(found.items).toHaveLength(BATCH_LIMIT)
    expect(found.more).toBe(4)
    expect(pickerBatches(all, '5069 · #3').items.map((item) => item.code)).toEqual(['5069-3'])
  })
})
