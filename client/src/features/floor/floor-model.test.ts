import { describe, expect, it } from 'vitest'
import { floorView } from './floor-fixtures'
import { machineOf, minutesToShiftEnd, plannedOf, quickBoard, splitPeople, startableOf, waitReason } from './floor-model'

const codeOf = (id?: string) => ({ cnc: 'CNC-1', cnc2: 'CNC-2', vmc: 'VMC-1' } as Record<string, string>)[id ?? ''] ?? 'Machine'

describe('shop-floor model', () => {
  it('gives each machinist their job now and their queue, never quick jobs', () => {
    const view = floorView()
    expect(plannedOf(view, 'ar').current?.key).toBe('p/op-1')
    expect(plannedOf(view, 'ar').queue.map((job) => job.key)).toEqual(['a/op-1'])
    expect(machineOf(view, 'ar')).toBe('cnc')
    // Nothing can start while the machine is busy.
    expect(startableOf(view, 'ar')).toBeUndefined()
    expect(splitPeople(view.people).helpers.map((person) => person.name)).toEqual(['Sana'])
  })

  it('lets a job start when only an open quick job before it is in the way, and says why others wait', () => {
    const view = floorView()
    expect(startableOf(view, 'ro')?.key).toBe('m/op-3')
    const motor = view.jobs.find((job) => job.key === 'm/op-3')!
    expect(waitReason(view, motor, codeOf)).toBe('Tapping (quick job) not marked done yet')
    expect(waitReason(view, view.jobs.find((job) => job.key === 'a/op-1')!, codeOf)).toBe('After the work ahead of it · in about 0:30 hr')
  })

  it('lists quick jobs that have arrived, the ones a planned machine waits for first', () => {
    const drilling = quickBoard(floorView(), codeOf).find((column) => column.type === 'Drilling M/C')!
    expect(drilling.jobs.map(({ job, urgency }) => [job.key, urgency?.text])).toEqual([['q/op-2', 'VMC-1 is waiting for this'], ['k/op-1', undefined]])
    expect(quickBoard(floorView(), codeOf).find((column) => column.type === 'Tapping')!.jobs.map(({ job }) => job.key)).toEqual(['m/op-2'])
  })

  it('counts down to the end of the shift in India time, only on working days during the shift', () => {
    const shift = { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }
    expect(minutesToShiftEnd(shift, new Date('2026-12-12T12:20:00.000Z'))).toBe(10)
    expect(minutesToShiftEnd(shift, new Date('2026-12-12T12:40:00.000Z'))).toBeUndefined()
    expect(minutesToShiftEnd(shift, new Date('2026-12-13T06:00:00.000Z'))).toBeUndefined()
  })
})
