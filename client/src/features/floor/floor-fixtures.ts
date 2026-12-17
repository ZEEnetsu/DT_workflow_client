import { plannedJob } from '../ppc/machine-plan-fixtures'
import type { FloorView } from './floor-api'

const onCnc = { machineId: 'cnc', machinistId: 'ar', machinistName: 'Arjun' }
const onVmc = { machineId: 'vmc', machinistId: 'me', machinistName: 'Meera', type: 'VMC' }
const quick = { machinistId: undefined, machinistName: undefined, quick: true }

/**
 * A small floor. CNC-1 (Arjun) has two parts: the base plate PPC started (urgent, with a drawing) and a clamp plate
 * whose only operation it is. Its third part waits for material. CNC-2 (Rohan) waits for a flange still at tapping.
 * VMC-1 (Meera) has the cover's last operation; the base plate's OP 2 has not reached it. LATHE-1 has no machinist,
 * MILL-1 is out of service, and tapping and drilling each have one part.
 */
export function floorView(): FloorView {
  const jobs = [
    plannedJob('p/op-1', '5069-001-001', 0, 30, { ...onCnc, status: 'Running', partName: 'Base plate', priority: 'Urgent', pieces: 4, steps: 2, drawingId: 'dwg-1' }),
    plannedJob('p/op-2', '5069-001-001', 30, 60, { ...onVmc, partName: 'Base plate', pieces: 4, steps: 2, previousKey: 'p/op-1' }),
    plannedJob('a/op-1', '5069-001-004', 30, 180, { ...onCnc, partName: 'Clamp plate', priority: 'High', pieces: 8 }),
    plannedJob('n/op-1', '5069-001-009', undefined, undefined, { ...onCnc, partName: 'Rib', blocker: 'Waiting for material' }),
    plannedJob('m/op-1', '5069-001-003', undefined, undefined, { ...onVmc, status: 'Finished', steps: 3, completedPieces: 2 }),
    plannedJob('m/op-2', '5069-001-003', 0, 12, { ...quick, machineId: 'tap', type: 'Tapping', steps: 3, previousKey: 'm/op-1', partName: 'Motor flange' }),
    plannedJob('m/op-3', '5069-001-003', 12, 172, { machineId: 'cnc2', machinistId: 'ro', machinistName: 'Rohan', steps: 3, previousKey: 'm/op-2', partName: 'Motor flange' }),
    plannedJob('z/op-1', '5069-001-020', undefined, undefined, { machineId: 'lathe', machinistId: undefined, machinistName: undefined, type: 'Lathe', status: 'Finished', steps: 2, completedPieces: 6 }),
    plannedJob('z/op-2', '5069-001-020', 0, 40, { ...onVmc, status: 'Running', steps: 2, previousKey: 'z/op-1', partName: 'Cover', pieces: 6 }),
    plannedJob('l/op-1', '5069-001-030', 0, 20, { machineId: 'lathe', machinistId: undefined, machinistName: undefined, type: 'Lathe', partName: 'Spacer', blocker: 'Assign a machinist to LATHE-1 in Machine settings' }),
    plannedJob('k/op-1', '5070-001-004', 0, 8, { ...quick, machineId: 'drill', type: 'Drilling M/C', partName: 'Guard post' }),
  ]
  return { revision: 7, asOf: new Date().toISOString(),
    people: [{ id: 'ar', code: 'MCH-002', name: 'Arjun' }, { id: 'ro', code: 'MCH-003', name: 'Rohan' }, { id: 'me', code: 'MCH-004', name: 'Meera' }, { id: 'sa', code: 'MCH-006', name: 'Sana' }],
    machines: [
      { id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active', quick: false, machinistId: 'ar', machinistName: 'Arjun' },
      { id: 'cnc2', code: 'CNC-2', type: 'CNC', status: 'Active', quick: false, machinistId: 'ro', machinistName: 'Rohan' },
      { id: 'vmc', code: 'VMC-1', type: 'VMC', status: 'Active', quick: false, machinistId: 'me', machinistName: 'Meera' },
      { id: 'lathe', code: 'LATHE-1', type: 'Lathe', status: 'Active', quick: false },
      { id: 'mill', code: 'MILL-1', type: 'Milling', status: 'Out of service', quick: false, machinistId: 'ro', machinistName: 'Rohan' },
      { id: 'drill', code: 'DRILLING-1', type: 'Drilling M/C', status: 'Active', quick: true },
      { id: 'tap', code: 'TAP-1', type: 'Tapping', status: 'Active', quick: true },
    ],
    jobs, callReasons: ['Machine breakdown', 'Material missing', 'Drawing question', 'Quality issue'] }
}
