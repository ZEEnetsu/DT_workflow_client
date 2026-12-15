import { describe, expect, it } from 'vitest'
import { cncJobs, cncPlan, plannedJob } from './machine-plan-fixtures'
import { beforeKeyFor, compareQueues, filterRows, headTag, laneOf, movable, railOf, sheetRows, timelineOf, whereNow, type Filters } from './machine-sheet'
import { afterWorkingMinutes, formatTick } from './work-time'

const all: Filters = { chip: 'all', soonHours: 4, machinistId: '', search: '', showDone: false }
const codeOf = (id?: string) => ({ cnc: 'CNC-1', vmc: 'VMC-1' } as Record<string, string>)[id ?? ''] ?? 'No machine'

describe('machine planning sheet rows', () => {
  it('orders a machine by the plan: work on it, waiting work by planned start, then blocked and done', () => {
    const jobs = [...cncJobs(), plannedJob('d/op-1', '5069-001-012', undefined, undefined, { status: 'Finished', actualMinutes: 50 })]
    const rows = sheetRows(cncPlan(jobs), 'cnc')
    expect(rows.map((row) => [row.key, row.cls])).toEqual([['r/op-1', 'running'], ['a/op-1', 'ready'], ['b/op-1', 'ready'], ['u/op-2', 'upstream'], ['z/op-1', 'blocked'], ['d/op-1', 'done']])
    expect(rows.filter((row) => movable(row.job)).map((row) => row.key)).toEqual(['a/op-1', 'b/op-1', 'u/op-2'])
    expect(headTag(rows[0], 'CNC-1')).toEqual({ tone: 'run', text: 'On CNC-1 now' })
    expect(sheetRows(cncPlan(), 'needs-machine').map((row) => row.key)).toEqual(['n/op-1'])
  })

  it('says where each part is now: here, upstream with its machine, or why it is blocked', () => {
    const rows = sheetRows(cncPlan(), 'cnc')
    const where = (key: string) => whereNow(rows.find((row) => row.key === key)!, codeOf)
    expect(where('r/op-1')).toMatchObject({ state: 'running', title: 'Running here', detail: 'Sanjay' })
    expect(where('a/op-1')).toMatchObject({ title: 'Waiting here', queuedAt: '2026-12-12T04:00:00.000Z' })
    expect(where('u/op-2')).toMatchObject({ title: 'OP 1 · VMC-1', detail: 'Sanjay · Waiting' })
    expect(where('z/op-1')).toMatchObject({ title: 'Waiting for material', warn: true })
  })

  it('groups the rail by machine type and adds the Needs machine stand-in', () => {
    const rail = railOf(cncPlan())
    expect(rail.groups.map((group) => group.type)).toEqual(['VMC', 'CNC'])
    expect(rail.groups[1].machines[0]).toMatchObject({ code: 'CNC-1', state: 'running', count: 5, nextArrival: 45 })
    expect(rail.needs).toMatchObject({ code: 'Needs machine', count: 1, state: 'blocked' })
    expect(rail.ids).toEqual(['vmc', 'cnc', 'needs-machine'])
  })

  it("splits each machine's open work into OP1 and OP2–OP10, with setup, and counts 0 when it has no OP1", () => {
    const rail = railOf(cncPlan())
    // CNC-1: OP1 of r (30 left), a (60), b (110) and z (60); OP2 of u (60).
    expect(rail.groups[1].machines[0]).toMatchObject({ op1Minutes: 260, restMinutes: 60, loadMinutes: 320 })
    expect(rail.groups[0].machines[0]).toMatchObject({ code: 'VMC-1', op1Minutes: 45, restMinutes: 0 })
    const onlyLater = railOf(cncPlan([plannedJob('u/op-2', '5069-001-003', 0, 60, { setupMinutes: 15 }), plannedJob('v/op-3', '5069-001-004', 60, 90),
      plannedJob('d/op-1', '5069-001-005', 0, 40, { status: 'Finished' })]))
    expect(onlyLater.groups[1].machines[0]).toMatchObject({ op1Minutes: 0, restMinutes: 105, loadMinutes: 105 })
    const twoParts = railOf(cncPlan([plannedJob('a/op-1', '5069-001-001', 0, 90), plannedJob('b/op-1', '5069-001-002', 90, 120, { setupMinutes: 10 })]))
    expect(twoParts.groups[1].machines[0]).toMatchObject({ op1Minutes: 130, restMinutes: 0 })
  })

  it('counts every smart filter and narrows by arrival window, search and machinist', () => {
    const rows = sheetRows(cncPlan(), 'cnc')
    expect(filterRows(rows, all).counts).toMatchObject({ all: 5, at: 3, soon: 1, upstream: 1, paused: 0, blocked: 1, over: 0, done: 0 })
    expect(filterRows(rows, { ...all, chip: 'soon', soonHours: 2 }).rows.map((row) => row.key)).toEqual(['u/op-2'])
    expect(filterRows(rows, { ...all, chip: 'soon', soonHours: 0.5 }).rows).toEqual([])
    expect(filterRows(rows, { ...all, search: 'en8' }).rows.map((row) => row.key)).toEqual(['a/op-1', 'u/op-2'])
    expect(filterRows(rows, { ...all, machinistId: 'nobody' }).rows).toEqual([])
  })

  it('turns a drop into the server move, also when filters hide part of the queue', () => {
    const rows = sheetRows(cncPlan(), 'cnc')
    // Plate below Shaft: it goes ahead of the next waiting job after its new place.
    expect(beforeKeyFor('a/op-1', ['r/op-1', 'b/op-1', 'a/op-1', 'u/op-2', 'z/op-1'], rows)).toBe('u/op-2')
    // Back where it was: nothing to save.
    expect(beforeKeyFor('a/op-1', ['r/op-1', 'a/op-1', 'b/op-1', 'u/op-2', 'z/op-1'], rows)).toBeUndefined()
    // Bracket to the top: ahead of Plate, still behind the running job.
    expect(beforeKeyFor('u/op-2', ['r/op-1', 'u/op-2', 'a/op-1', 'b/op-1', 'z/op-1'], rows)).toBe('a/op-1')
    // Only EN8 parts shown: Plate dropped after Bracket goes to the end of the waiting queue.
    expect(beforeKeyFor('a/op-1', ['u/op-2', 'a/op-1'], rows)).toBeNull()
  })

  it('compares a proposed queue with the current one: positions and earlier or later starts', () => {
    const before = cncPlan()
    const after = cncPlan(cncJobs().map((job) => job.key === 'a/op-1' ? { ...job, startMinutes: 140 } : job.key === 'b/op-1' ? { ...job, startMinutes: 30 } : job))
    const compared = compareQueues(before, after, 'cnc', 'a/op-1')
    expect(compared.current.map((job) => job.key)).toEqual(['r/op-1'])
    expect(compared.lines.map((line) => [line.job.key, line.position, line.delta])).toEqual([['b/op-1', 1, -60], ['a/op-1', 2, 110], ['u/op-2', 3, 0], ['z/op-1', 4, undefined]])
    expect([compared.from, compared.to]).toEqual([1, 2])
  })

  it('draws each Timeline row from the plan: work before it, the arrival, the wait and its slot here', () => {
    const rows = sheetRows(cncPlan(), 'cnc'), line = (key: string) => timelineOf(rows.find((row) => row.key === key)!)
    expect(line('r/op-1')).toEqual([{ kind: 'slot', start: 0, end: 30, state: 'running' }])
    expect(line('a/op-1')).toEqual([{ kind: 'gap', start: 0, end: 30 }, { kind: 'slot', start: 30, end: 90, state: 'waiting' }])
    expect(line('u/op-2')).toEqual([
      { kind: 'up', start: 0, end: 45, state: 'waiting', op: expect.objectContaining({ key: 'u/op-1' }) },
      { kind: 'gap', start: 45, end: 200 }, { kind: 'arrive', at: 45 }, { kind: 'slot', start: 200, end: 260, state: 'waiting' },
    ])
    expect(line('z/op-1')).toEqual([{ kind: 'blocked', text: 'Waiting for material' }])
    expect(laneOf(cncPlan(), 'cnc').map((block) => [block.partNo, block.start, block.end])).toEqual([['5069-001-009', 0, 30], ['5069-001-001', 30, 90], ['5069-001-002', 90, 200], ['5069-001-003', 200, 260]])
  })

  it('counts Timeline hours in the shop\'s working hours, skipping nights and closed days', () => {
    const shift = { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }
    // Friday 11 December 2026, 16:00 India time.
    const friday = new Date('2026-12-11T10:30:00.000Z')
    expect(formatTick(afterWorkingMinutes(shift, friday, 0))).toBe('Fri 16:00')
    expect(formatTick(afterWorkingMinutes(shift, friday, 120))).toBe('Fri 18:00')
    expect(formatTick(afterWorkingMinutes(shift, friday, 180))).toBe('Sat 10:00')
    // Saturday's 9 hours used up: Sunday is closed, so the next hour falls on Monday.
    expect(formatTick(afterWorkingMinutes(shift, friday, 120 + 9 * 60 + 60))).toBe('Mon 10:00')
    // Before the shift opens, "now" is the opening time.
    expect(formatTick(afterWorkingMinutes(shift, new Date('2026-12-14T01:30:00.000Z'), 0))).toBe('Mon 09:00')
  })
})
