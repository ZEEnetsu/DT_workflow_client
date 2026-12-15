import { expect, it } from 'vitest'
import { jobKey, machinePlan } from '../../src/modules/workflow/application/machine-plan.js'
import { applyPartAssignments } from '../../src/modules/workflow/application/machine-assignments.js'
import type { PartRecord, WorkflowState } from '../../src/modules/workflow/application/state.js'

const drawing = { id: 'pdf-1', name: 'drawing.pdf', type: 'PDF' as const, attachedAt: '2026-12-07T00:00:00.000Z' }
const part = (id: string, machineCode: string, operations: { id: string; type: 'VMC' | 'CNC'; hoursPerPiece: string }[]): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: `${machineCode}-001-001`, partName: id, assemblyName: 'Assembly', priority: 'Normal', quantity: 1,
  material: 'Steel', hardening: '', surfaceTreatment: '', drawnBy: 'Designer', drawing,
  ppc: { route: 'In-house', material: { status: 'Received' }, operations },
})
const state = (): WorkflowState => ({ version: 3, selectedMachineCode: '5060', importedFiles: {}, vendors: [], audit: [], emails: [],
  machines: [{ code: '5060', name: 'Model A', status: 'Active' }, { code: '5070', name: 'Model B', status: 'Completed' }],
  parts: [part('a', '5060', [{ id: 'op-1', type: 'VMC', hoursPerPiece: '2:00' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '1:00' }]),
    part('b', '5060', [{ id: 'op-1', type: 'CNC', hoursPerPiece: '3:00' }]), part('old', '5070', [{ id: 'op-1', type: 'CNC', hoursPerPiece: '4:00' }])],
  shopMachines: [
    { id: 'v', code: 'VMC-1', type: 'VMC', status: 'Active', machinistId: 'vman', revision: 0, createdAt: '', createdBy: '' },
    { id: 'c', code: 'CNC-1', type: 'CNC', status: 'Active', machinistId: 'cman', revision: 0, createdAt: '', createdBy: '' },
  ],
  machinists: [
    { id: 'vman', code: 'MCH-1', name: 'V Operator', skills: ['VMC'], addedAt: '', addedBy: '' },
    { id: 'cman', code: 'MCH-2', name: 'C Operator', skills: ['CNC'], addedAt: '', addedBy: '' },
  ],
  machineJobs: {
    [jobKey('a', 'op-1')]: { machineId: 'v', machinistId: 'vman', status: 'Queued', completedPieces: 0, actualSeconds: 0 },
    [jobKey('a', 'op-2')]: { machineId: 'c', machinistId: 'cman', status: 'Queued', completedPieces: 0, actualSeconds: 0 },
    [jobKey('b', 'op-1')]: { machineId: 'c', machinistId: 'cman', status: 'Queued', completedPieces: 0, actualSeconds: 0 },
    [jobKey('old', 'op-1')]: { machineId: 'c', machinistId: 'cman', status: 'Queued', completedPieces: 0, actualSeconds: 0 },
  },
})

it('returns exact worked seconds and a server snapshot for a running countdown', () => {
  const input = state()
  input.machineJobs![jobKey('a', 'op-1')] = { ...input.machineJobs![jobKey('a', 'op-1')], status: 'Running', actualSeconds: 9,
    startedAt: '2026-12-09T09:00:00.000Z' }
  const view = machinePlan(input, 3, new Date('2026-12-09T09:00:04.000Z'))
  expect(view.asOf).toBe('2026-12-09T09:00:04.000Z')
  expect(view.jobs.find((job) => job.key === jobKey('a', 'op-1'))).toMatchObject({ workedSeconds: 13, estimateMinutes: 120 })
})

it('live queue omits completed orders and keeps OP2 after OP1', () => {
  const result = machinePlan(state())
  expect(result.jobs.some((job) => job.partId === 'old')).toBe(false)
  const first = result.jobs.find((job) => job.key === jobKey('a', 'op-1'))!
  const second = result.jobs.find((job) => job.key === jobKey('a', 'op-2'))!
  expect(second.startMinutes!).toBeGreaterThanOrEqual(first.finishMinutes!)
  expect(result.machines.find((machine) => machine.code === 'CNC-1')?.jobCount).toBe(2)
})

it('paused work reserves its machine without adding pause time to worked hours', () => {
  const input = state()
  input.machineJobs![jobKey('b', 'op-1')] = { machineId: 'c', machinistId: 'cman', status: 'Paused', completedPieces: 0, actualSeconds: 1800 }
  const result = machinePlan(input, 0, new Date('2026-12-07T08:00:00.000Z'))
  const machine = result.machines.find((item) => item.code === 'CNC-1')!
  const paused = result.jobs.find((job) => job.key === jobKey('b', 'op-1'))!
  expect(machine.workedMinutes).toBe(30)
  expect(paused.startMinutes).toBe(0)
  expect(result.jobs.find((job) => job.key === jobKey('a', 'op-2'))!.startMinutes!).toBeGreaterThanOrEqual(paused.finishMinutes!)
})

it('keeps recorded machine hours on the original physical machine after reassignment', () => {
  const input = state()
  input.shopMachines!.push({ id: 'v2', code: 'VMC-2', type: 'VMC', status: 'Active', revision: 0, createdAt: '', createdBy: '' })
  input.machineJobs![jobKey('a', 'op-1')] = { machineId: 'v2', machinistId: 'vman', status: 'Stopped', completedPieces: 0, actualSeconds: 1800 }
  input.machineWorkEvents = [{ id: 'event-1', key: jobKey('a', 'op-1'), action: 'Stop', at: '', actorId: '', actor: '', machineId: 'v', completedPieces: 0, elapsedSeconds: 1800 }]
  const result = machinePlan(input)
  expect(result.machines.find((machine) => machine.code === 'VMC-1')?.workedMinutes).toBe(30)
  expect(result.machines.find((machine) => machine.code === 'VMC-2')?.workedMinutes).toBe(0)
})

const arrivalState = () => {
  const input = state()
  input.parts = [part('older', '5060', [{ id: 'op-1', type: 'VMC', hoursPerPiece: '3:00' }]), part('newer', '5060', [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:10' }])]
  input.machineJobs = {
    [jobKey('older', 'op-1')]: { machineId: 'v', machinistId: 'vman', status: 'Queued', completedPieces: 0, actualSeconds: 0, queuedAt: '2026-12-07T08:00:00.000Z' },
    [jobKey('newer', 'op-1')]: { machineId: 'v', machinistId: 'vman', status: 'Queued', completedPieces: 0, actualSeconds: 0, queuedAt: '2026-12-07T09:00:00.000Z' },
  }
  return input
}

it('puts a shorter new operation after older equally ready work on the same machine', () => {
  const view = machinePlan(arrivalState())
  expect(view.jobs.find((job) => job.partId === 'older')?.startMinutes).toBe(0)
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBe(180)
})

it('lets urgent work override arrival order but never the active machine reservation', () => {
  const input = arrivalState()
  input.parts[1].priority = 'Urgent'
  let view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBe(0)
  input.machineJobs![jobKey('older', 'op-1')].status = 'Paused'
  view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBeGreaterThanOrEqual(view.jobs.find((job) => job.partId === 'older')!.finishMinutes!)
})

it('skips an older operation that is not ready and keeps a manual move ahead of the arrival tie', () => {
  const input = arrivalState()
  input.parts[0].ppc.operations = [{ id: 'op-0', type: 'CNC', hoursPerPiece: '2:00' }, ...input.parts[0].ppc.operations as object[]]
  input.machineJobs![jobKey('older', 'op-0')] = { machineId: 'c', machinistId: 'cman', status: 'Queued', completedPieces: 0, actualSeconds: 0 }
  let view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBe(0)
  input.parts[0].ppc.operations = [{ id: 'op-1', type: 'VMC', hoursPerPiece: '3:00' }]
  input.machinePriorities = { v: { edges: [{ before: jobKey('newer', 'op-1'), after: jobKey('older', 'op-1') }], updatedAt: '', updatedBy: 'PPC' } }
  view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBe(0)
})

it('keeps legacy waiting work ahead of a newly timestamped assignment', () => {
  const input = arrivalState()
  delete input.machineJobs![jobKey('older', 'op-1')].queuedAt
  expect(machinePlan(input).jobs.find((job) => job.partId === 'older')?.startMinutes).toBe(0)
})

it('excludes blocked work, then restores its original arrival position when it becomes ready', () => {
  const input = arrivalState()
  input.parts[0].ppc.material = { status: 'Pending' }
  let view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'older')?.blocker).toBe('Waiting for material')
  expect(view.jobs.find((job) => job.partId === 'newer')?.startMinutes).toBe(0)
  input.parts[0].ppc.material = { status: 'Received' }
  view = machinePlan(input)
  expect(view.jobs.find((job) => job.partId === 'older')?.startMinutes).toBe(0)
})

it('appends a new ready job after an existing manual queue sequence and updates workload totals', () => {
  const input = arrivalState()
  input.parts.splice(1, 0, part('middle', '5060', [{ id: 'op-1', type: 'VMC', hoursPerPiece: '0:30' }]))
  input.machineJobs![jobKey('middle', 'op-1')] = { machineId: 'v', machinistId: 'vman', status: 'Queued', completedPieces: 0, actualSeconds: 0, queuedAt: '2026-12-07T08:30:00.000Z' }
  input.machinePriorities = { v: { edges: [{ before: jobKey('middle', 'op-1'), after: jobKey('older', 'op-1') }], updatedAt: '', updatedBy: 'PPC' } }
  const view = machinePlan(input)
  const queued = view.jobs.filter((job) => job.machineId === 'v').sort((a, b) => a.startMinutes! - b.startMinutes!)
  expect(queued.map((job) => job.partId)).toEqual(['middle', 'older', 'newer'])
  expect(view.machines.find((machine) => machine.id === 'v')?.queueClearMinutes).toBe(220)
  expect(view.machines.find((machine) => machine.id === 'v')?.remainingMinutes).toBe(220)
  expect(view.machinistLoad.find((person) => person.id === 'vman')?.jobs).toBe(3)
})

it('retains a queue arrival when only the machinist changes and resets it on a machine change', () => {
  const input = arrivalState()
  input.shopMachines!.push({ id: 'v2', code: 'VMC-2', type: 'VMC', status: 'Active', revision: 0, createdAt: '', createdBy: '' })
  const jobs = { ...input.machineJobs }
  applyPartAssignments(input, 'older', [{ stepId: 'op-1', machineId: 'v', machinistId: 'vman' }], 'PPC', jobs)
  expect(jobs[jobKey('older', 'op-1')].queuedAt).toBe('2026-12-07T08:00:00.000Z')
  applyPartAssignments(input, 'older', [{ stepId: 'op-1', machineId: 'v2', machinistId: 'vman' }], 'PPC', jobs)
  expect(Date.parse(jobs[jobKey('older', 'op-1')].queuedAt!)).toBeGreaterThan(Date.parse('2026-12-07T08:00:00.000Z'))
  applyPartAssignments(input, 'older', [{ stepId: 'op-1', machineId: null, machinistId: null }], 'PPC', jobs)
  expect(jobs[jobKey('older', 'op-1')].queuedAt).toBeUndefined()
})

it('adds each machine setup before a waiting job, but not to running work', () => {
  const input = state()
  input.shopMachines = input.shopMachines!.map((machine) => machine.id === 'c' ? { ...machine, setupMinutes: 20 } : machine)
  input.machineJobs![jobKey('a', 'op-1')] = { ...input.machineJobs![jobKey('a', 'op-1')], status: 'Finished', completedPieces: 1 }
  input.machineJobs![jobKey('a', 'op-2')] = { ...input.machineJobs![jobKey('a', 'op-2')], status: 'Running', startedAt: '2026-12-09T09:00:00.000Z' }
  const view = machinePlan(input, 0, new Date('2026-12-09T09:00:00.000Z'))
  const running = view.jobs.find((job) => job.key === jobKey('a', 'op-2'))!, waiting = view.jobs.find((job) => job.key === jobKey('b', 'op-1'))!
  expect(running).toMatchObject({ setupMinutes: 0, finishMinutes: 60 })
  expect(waiting).toMatchObject({ setupMinutes: 20, startMinutes: 60, finishMinutes: 260 })
  expect(view.machines.find((machine) => machine.id === 'c')).toMatchObject({ setupMinutes: 20, queueClearMinutes: 260 })
})

it('lets pieces flow: the next operation starts after the first piece and ends after the last one', () => {
  const input = state()
  input.parts = input.parts.map((item) => item.id === 'a' ? { ...item, quantity: 3 } : item)
  input.machineJobs = { [jobKey('a', 'op-1')]: input.machineJobs![jobKey('a', 'op-1')], [jobKey('a', 'op-2')]: input.machineJobs![jobKey('a', 'op-2')] }
  const view = machinePlan(input)
  const first = view.jobs.find((job) => job.key === jobKey('a', 'op-1'))!, second = view.jobs.find((job) => job.key === jobKey('a', 'op-2'))!
  expect(first).toMatchObject({ startMinutes: 0, finishMinutes: 360 })
  // OP2 (1 h a piece) starts when OP1's first piece is done at 2 h and ends 1 h after OP1's last piece.
  expect(second).toMatchObject({ startMinutes: 120, finishMinutes: 420 })
})

it('ranks equally ready work by priority, then the machining due day', () => {
  const input = state()
  input.audit = [
    { partId: 'b', at: '2026-12-01T05:00:00.000Z', changes: [{ field: 'Imported row' }] },
    { partId: 'late', at: '2026-12-05T05:00:00.000Z', changes: [{ field: 'Imported row' }] },
  ]
  input.phasePlanDefault = { drawing: 1, rfq: 1, vendor: 1, po: 1, received: 3, quality: 1, assembled: 1 }
  input.parts = [...input.parts.filter((item) => item.id === 'b'), { ...part('late', '5060', [{ id: 'op-1', type: 'CNC', hoursPerPiece: '1:00' }]), partNo: '5060-001-000' }]
  input.machineJobs = { [jobKey('b', 'op-1')]: input.machineJobs![jobKey('b', 'op-1')], [jobKey('late', 'op-1')]: { machineId: 'c', machinistId: 'cman', status: 'Queued', completedPieces: 0, actualSeconds: 0 } }
  const view = machinePlan(input, 0, new Date('2026-12-02T05:00:00.000Z'))
  const early = view.jobs.find((job) => job.partId === 'b')!, late = view.jobs.find((job) => job.partId === 'late')!
  expect(early.due).toBe('2026-12-08')
  expect(late.due).toBe('2026-12-12')
  // The later-due part has the smaller part number and is shorter, yet the earlier due day goes first.
  expect(early.startMinutes).toBe(0)
  expect(late.startMinutes).toBe(180)
})

it('flags an overrunning job and plans it as a bounded allowance, not one minute', () => {
  const input = state()
  input.machineJobs![jobKey('b', 'op-1')] = { ...input.machineJobs![jobKey('b', 'op-1')], status: 'Running', actualSeconds: 4 * 3600, startedAt: '2026-12-09T09:00:00.000Z' }
  const job = machinePlan(input, 0, new Date('2026-12-09T09:00:00.000Z')).jobs.find((item) => item.key === jobKey('b', 'op-1'))!
  expect(job).toMatchObject({ overrun: true, remainingMinutes: 60 })
})

it('turns working minutes into dates inside the shop working hours', () => {
  const input = state()
  input.shopCalendar = { start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] }
  // Friday 16:00 India time: B's 3 h on CNC-1 run one hour on Friday and two on Monday.
  input.machineJobs = { [jobKey('b', 'op-1')]: input.machineJobs![jobKey('b', 'op-1')] }
  const view = machinePlan(input, 0, new Date('2026-12-11T10:30:00.000Z'))
  const job = view.jobs.find((item) => item.key === jobKey('b', 'op-1'))!
  expect(job.startAt).toBe('2026-12-11T10:30:00.000Z')
  expect(job.finishAt).toBe('2026-12-14T05:30:00.000Z')
  expect(view.machines.find((machine) => machine.id === 'c')?.queueClearAt).toBe('2026-12-14T05:30:00.000Z')
})
