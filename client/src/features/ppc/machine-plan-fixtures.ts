import type { MachinePlanView, PlannedJob } from './machine-plan-api'

/** A planned job for tests: queued on CNC-1 at the given planned start and finish (working minutes). */
export const plannedJob = (key: string, partNo: string, start: number | undefined, finish: number | undefined, extra: Partial<PlannedJob> = {}): PlannedJob => {
  const [partId, stepId] = key.split('/'), index = Number(stepId.replace('op-', '')) - 1
  const remaining = start !== undefined && finish !== undefined ? finish - start : 60
  return { key, partId, stepId, index, steps: index + 1, modelNo: '5069', modelName: 'Bolt press', orderCode: '5069', partNo, partName: `Part ${partNo.slice(-3)}`,
    type: 'CNC', machineId: 'cnc', machinistId: 'worker', machinistName: 'Sanjay', priority: 'Normal', pieces: 2, completedPieces: 0, status: 'Queued',
    estimateMinutes: remaining, actualMinutes: 0, remainingMinutes: remaining, workedSeconds: 0, unitMinutes: remaining / 2, setupMinutes: 0, partRevision: 3,
    material: 'SS304', arriveMinutes: 0, startMinutes: start, finishMinutes: finish, pipelineMinutes: finish, ...extra }
}

/**
 * CNC-1 runs one job and has three waiting (one still upstream on VMC-1) and one blocked; one operation has no
 * machine yet. Materials: the plate and the bracket are EN8.
 */
export function cncPlan(jobs: PlannedJob[] = cncJobs()): MachinePlanView {
  return { revision: 3, asOf: '2026-12-12T06:00:00.000Z', calendar: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] },
    shopMachines: [{ id: 'vmc', code: 'VMC-1', type: 'VMC', status: 'Active', revision: 0 }, { id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active', revision: 0, machinistId: 'worker' }],
    machines: [
      { id: 'vmc', code: 'VMC-1', type: 'VMC', status: 'Active', jobCount: 1, workedMinutes: 0, remainingMinutes: 45, idleMinutes: 0, queueClearMinutes: 45, incomplete: false, queueToken: 'vmc-token' },
      { id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active', machinistId: 'worker', machinistName: 'Sanjay', jobCount: 5, workedMinutes: 30, remainingMinutes: 290, idleMinutes: 0, queueClearMinutes: 260, incomplete: true, queueToken: 'token-1' },
    ],
    jobs, machinistLoad: [] }
}
export const cncJobs = () => [
  plannedJob('r/op-1', '5069-001-009', 0, 30, { status: 'Running', workedSeconds: 1800, actualMinutes: 30, estimateMinutes: 60, completedPieces: 1 }),
  plannedJob('a/op-1', '5069-001-001', 30, 90, { partName: 'Plate', material: 'EN8', queuedAt: '2026-12-12T04:00:00.000Z' }),
  plannedJob('b/op-1', '5069-001-002', 90, 200, { partName: 'Shaft', priority: 'Urgent' }),
  plannedJob('u/op-1', '5069-001-003', 0, 45, { partName: 'Bracket', machineId: 'vmc', type: 'VMC', material: 'EN8' }),
  plannedJob('u/op-2', '5069-001-003', 200, 260, { partName: 'Bracket', material: 'EN8', arriveMinutes: 45, previousKey: 'u/op-1' }),
  plannedJob('z/op-1', '5069-001-010', undefined, undefined, { partName: 'Cover', blocker: 'Waiting for material', arriveMinutes: undefined }),
  plannedJob('n/op-1', '5069-001-011', undefined, undefined, { partName: 'Pin', machineId: undefined, machinistId: undefined, machinistName: undefined, blocker: 'Assign a physical machine', arriveMinutes: undefined }),
]
