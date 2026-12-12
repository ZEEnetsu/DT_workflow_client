import { plannedJob } from '../ppc/machine-plan-fixtures'
import type { FloorView } from './floor-api'

/**
 * A small floor: Arjun runs CNC-1 with a job queued behind; Rohan's next job on CNC-2 waits only for a quick
 * tapping job; two drilling jobs wait in the quick list, one holding up idle VMC-1, one already taken by Sana.
 */
export function floorView(): FloorView {
  const jobs = [
    plannedJob('p/op-1', '5069-001-001', 0, 30, { machineId: 'cnc', machinistId: 'ar', machinistName: 'Arjun', status: 'Running', workedSeconds: 1800, estimateMinutes: 60, remainingMinutes: 30, drawingId: 'dwg-1' }),
    plannedJob('a/op-1', '5069-001-004', 30, 180, { machineId: 'cnc', machinistId: 'ar', machinistName: 'Arjun', partName: 'Clamp plate' }),
    plannedJob('m/op-1', '5069-001-003', undefined, undefined, { machineId: 'vmc', machinistId: 'me', status: 'Finished', steps: 3, completedPieces: 2 }),
    plannedJob('m/op-2', '5069-001-003', 0, 12, { machineId: undefined, machinistId: undefined, machinistName: undefined, type: 'Tapping', quick: true, steps: 3, previousKey: 'm/op-1' }),
    plannedJob('m/op-3', '5069-001-003', 12, 172, { machineId: 'cnc2', machinistId: 'ro', machinistName: 'Rohan', steps: 3, previousKey: 'm/op-2', arriveMinutes: 12, partName: 'Motor flange' }),
    plannedJob('q/op-1', '5069-001-016', undefined, undefined, { machineId: 'lathe', machinistId: 'ka', status: 'Finished', steps: 3 }),
    plannedJob('q/op-2', '5069-001-016', 0, 15, { machineId: undefined, machinistId: undefined, machinistName: undefined, type: 'Drilling M/C', quick: true, steps: 3, previousKey: 'q/op-1', partName: 'Bearing cap' }),
    plannedJob('q/op-3', '5069-001-016', 15, 75, { machineId: 'vmc', machinistId: 'me', machinistName: 'Meera', type: 'VMC', steps: 3, previousKey: 'q/op-2', arriveMinutes: 15 }),
    plannedJob('k/op-1', '5070-001-004', 0, 8, { machineId: undefined, machinistId: undefined, machinistName: undefined, type: 'Drilling M/C', quick: true, claimedBy: 'sa', claimedByName: 'Sana', claimedAt: new Date().toISOString(), partName: 'Guard post' }),
  ]
  return { revision: 7, asOf: new Date().toISOString(), calendar: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] },
    people: [{ id: 'ar', code: 'MCH-002', name: 'Arjun', planned: true }, { id: 'ro', code: 'MCH-003', name: 'Rohan', planned: true }, { id: 'sa', code: 'MCH-006', name: 'Sana', planned: false }],
    machines: [{ id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active', quick: false }, { id: 'cnc2', code: 'CNC-2', type: 'CNC', status: 'Active', quick: false }, { id: 'vmc', code: 'VMC-1', type: 'VMC', status: 'Active', quick: false }],
    jobs, feed: [{ at: new Date().toISOString(), who: 'Kavya · shop floor', what: 'recorded pieces on 5069-001-020 OP 1 on LATHE-1' }],
    holdReasons: ['Break', 'Tool change', 'Setting', 'Material', 'Machine fault', 'Waiting for QC', 'Drawing question', 'Other'],
    callReasons: ['Machine breakdown', 'Material missing', 'Drawing question', 'Quality issue'] }
}
