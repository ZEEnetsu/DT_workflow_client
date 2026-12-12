import { expect, it } from 'vitest'
import { moveRouteStep, suggestOperationResources } from './operation-route'
import type { MachinePlanView } from './machine-plan-api'

it('moves the whole operation card and shifts intervening operations', () => {
  const steps = [
    { id: 'op-1', type: 'VMC', hoursPerPiece: '1:00', machineId: 'v', machinistId: 'a' },
    { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: 'c', machinistId: 'b' },
    { id: 'op-3', type: 'Welding', hoursPerPiece: '0:45', machineId: 'w', machinistId: 'd' },
  ]
  expect(moveRouteStep(steps, 0, 2)).toEqual([steps[1], steps[2], steps[0]])
  expect(steps.map((step) => step.id)).toEqual(['op-1', 'op-2', 'op-3'])
})

it('defaults to the least occupied compatible machine and skilled machinist', () => {
  const view: MachinePlanView = { revision: 1, jobs: [], shopMachines: [
    { id: 'busy', code: 'VMC-1', type: 'VMC', status: 'Active', revision: 0 },
    { id: 'free', code: 'VMC-2', type: 'VMC', status: 'Active', revision: 0 },
    { id: 'wrong', code: 'CNC-1', type: 'CNC', status: 'Active', revision: 0 },
  ], machines: [
    { id: 'busy', code: 'VMC-1', type: 'VMC', status: 'Active', jobCount: 4, workedMinutes: 0, remainingMinutes: 300, idleMinutes: 0, queueClearMinutes: 300, incomplete: false },
    { id: 'free', code: 'VMC-2', type: 'VMC', status: 'Active', jobCount: 1, workedMinutes: 0, remainingMinutes: 60, idleMinutes: 0, queueClearMinutes: 60, incomplete: false },
  ], machinistLoad: [{ id: 'busy-worker', code: 'M1', name: 'Busy', jobs: 4 }, { id: 'free-worker', code: 'M2', name: 'Free', jobs: 1 }] }
  const people = [
    { id: 'busy-worker', code: 'M1', name: 'Busy', skills: ['VMC' as const], addedAt: '', addedBy: '' },
    { id: 'free-worker', code: 'M2', name: 'Free', skills: ['VMC' as const], addedAt: '', addedBy: '' },
    { id: 'wrong-worker', code: 'M3', name: 'Wrong', skills: ['CNC' as const], addedAt: '', addedBy: '' },
  ]
  expect(suggestOperationResources(view, people, 'VMC')).toEqual({ machineId: 'free', machinistId: 'free-worker' })
})

it('does not reserve a machine or machinist for blocked work when suggesting a new assignment', () => {
  const view: MachinePlanView = { revision: 1, shopMachines: [
    { id: 'v1', code: 'VMC-1', type: 'VMC', status: 'Active', revision: 0 },
    { id: 'v2', code: 'VMC-2', type: 'VMC', status: 'Active', revision: 0 },
  ], machines: [
    { id: 'v1', code: 'VMC-1', type: 'VMC', status: 'Active', jobCount: 1, workedMinutes: 0, remainingMinutes: 30, idleMinutes: 0, incomplete: true },
    { id: 'v2', code: 'VMC-2', type: 'VMC', status: 'Active', jobCount: 1, workedMinutes: 0, remainingMinutes: 60, idleMinutes: 0, queueClearMinutes: 60, incomplete: false },
  ], machinistLoad: [{ id: 'p1', code: 'P1', name: 'First', jobs: 1 }, { id: 'p2', code: 'P2', name: 'Second', jobs: 1 }], jobs: [
    { key: 'a/s', partId: 'a', stepId: 's', index: 0, steps: 1, modelNo: 'M', modelName: 'Model', orderCode: 'O', partNo: 'A', partName: 'A', type: 'VMC', machineId: 'v1', machinistId: 'p1', priority: 'Normal', pieces: 1, completedPieces: 0, status: 'Queued', estimateMinutes: 30, actualMinutes: 0, remainingMinutes: 30, blocker: 'Waiting for material' },
    { key: 'b/s', partId: 'b', stepId: 's', index: 0, steps: 1, modelNo: 'M', modelName: 'Model', orderCode: 'O', partNo: 'B', partName: 'B', type: 'VMC', machineId: 'v2', machinistId: 'p2', priority: 'Normal', pieces: 1, completedPieces: 0, status: 'Queued', estimateMinutes: 60, actualMinutes: 0, remainingMinutes: 60, startMinutes: 0, finishMinutes: 60 },
  ] }
  const people = [
    { id: 'p1', code: 'P1', name: 'First', skills: ['VMC' as const], addedAt: '', addedBy: '' },
    { id: 'p2', code: 'P2', name: 'Second', skills: ['VMC' as const], addedAt: '', addedBy: '' },
  ]
  expect(suggestOperationResources(view, people, 'VMC')).toEqual({ machineId: 'v1', machinistId: 'p1' })
})
