import { randomUUID } from 'node:crypto'
import { jobKey } from './machine-plan.js'
import { nextMachinistCode } from './machinists.js'
import { designFrom } from './models.js'
import type { OperationStep } from './operation-plan.js'
import type { MachineJobRecord, MachineWorkEvent, MachinistRecord, PartRecord, ShopMachineRecord, WorkflowState } from './state.js'

export const MACHINE_DEMO_MODEL = '9900'
const DEMO_NAME = 'DEMO Machine Planning Cell'
/** `person` names who ran the machine in the sample; the machine's own machinist (crew below) runs its work now. */
type Resource = { machine: string; person: 'meera' | 'rohan' | 'kavya' | 'aman' }
type Spec = { number: string; name: string; assembly: string; quantity: number; priority: PartRecord['priority']; steps: { type: OperationStep['type']; time: string }[]; resources: [Resource[], Resource[]] }
export const DEMO_OPERATORS: { key: Resource['person']; loginId: string; name: string; skills: string[] }[] = [
  { key: 'meera', loginId: 'demo-meera', name: 'Demo Meera Operator', skills: ['VMC', 'CNC'] },
  { key: 'rohan', loginId: 'demo-rohan', name: 'Demo Rohan Operator', skills: ['VMC', 'CNC'] },
  { key: 'kavya', loginId: 'demo-kavya', name: 'Demo Kavya Operator', skills: ['Lathe', 'Drilling M/C', 'Tapping'] },
  { key: 'aman', loginId: 'demo-aman', name: 'Demo Aman Operator', skills: ['Milling M/C', 'Drilling M/C'] },
]

const specs: Spec[] = [
  { number: '9900-001-001', name: 'Demo base plate', assembly: 'Demo frame', quantity: 2, priority: 'High',
    steps: [{ type: 'VMC', time: '0:45' }, { type: 'CNC', time: '0:30' }],
    resources: [[{ machine: 'VMC-1', person: 'meera' }, { machine: 'CNC-1', person: 'rohan' }], [{ machine: 'VMC-2', person: 'rohan' }, { machine: 'CNC-2', person: 'meera' }]] },
  { number: '9900-001-002', name: 'Demo guide block', assembly: 'Demo frame', quantity: 4, priority: 'Urgent',
    steps: [{ type: 'VMC', time: '0:30' }, { type: 'CNC', time: '0:40' }],
    resources: [[{ machine: 'VMC-2', person: 'rohan' }, { machine: 'CNC-2', person: 'meera' }], [{ machine: 'VMC-1', person: 'meera' }, { machine: 'CNC-1', person: 'rohan' }]] },
  { number: '9900-002-001', name: 'Demo drive shaft', assembly: 'Demo drive', quantity: 3, priority: 'Normal',
    steps: [{ type: 'Lathe', time: '0:40' }, { type: 'CNC', time: '0:25' }],
    resources: [[{ machine: 'LATHE-1', person: 'kavya' }, { machine: 'CNC-1', person: 'rohan' }], [{ machine: 'LATHE-1', person: 'kavya' }, { machine: 'CNC-2', person: 'meera' }]] },
  { number: '9900-002-002', name: 'Demo fixture bracket', assembly: 'Demo drive', quantity: 2, priority: 'Normal',
    steps: [{ type: 'Milling M/C', time: '0:35' }, { type: 'Drilling M/C', time: '0:20' }, { type: 'Tapping', time: '0:15' }],
    resources: [[{ machine: 'MILLING-1', person: 'aman' }, { machine: 'DRILLING-1', person: 'aman' }, { machine: 'TAPPING-1', person: 'kavya' }], [{ machine: 'MILLING-1', person: 'aman' }, { machine: 'DRILLING-1', person: 'kavya' }, { machine: 'TAPPING-1', person: 'kavya' }]] },
  { number: '9900-003-001', name: 'Demo clamp plate', assembly: 'Demo tooling', quantity: 1, priority: 'High',
    steps: [{ type: 'CNC', time: '0:50' }, { type: 'VMC', time: '0:25' }],
    resources: [[{ machine: 'CNC-2', person: 'meera' }, { machine: 'VMC-1', person: 'meera' }], [{ machine: 'CNC-1', person: 'rohan' }, { machine: 'VMC-2', person: 'rohan' }]] },
]

/** Add an isolated, repeatable planning scenario without changing existing orders or staff. */
export function addMachinePlanningDemo(state: WorkflowState, now = new Date()): WorkflowState {
  const existing = state.machines.filter((order) => order.modelCode === MACHINE_DEMO_MODEL || order.code === MACHINE_DEMO_MODEL || order.code === `${MACHINE_DEMO_MODEL}-2`)
  if (existing.length) {
    const model = state.models?.find((item) => item.code === MACHINE_DEMO_MODEL)
    const parts = state.parts.filter((part) => part.machineCode === MACHINE_DEMO_MODEL || part.machineCode === `${MACHINE_DEMO_MODEL}-2`)
    if (existing.length === 2 && existing.every((order) => order.name === DEMO_NAME) && model?.serialPrefix === 'DMPC' && parts.length === specs.length * 2) return state
    throw new Error(`Model ${MACHINE_DEMO_MODEL} is already in use. The demo seed did not change it.`)
  }
  if ((state.models ?? []).some((model) => model.code === MACHINE_DEMO_MODEL || model.serialPrefix === 'DMPC')) throw new Error('The demo model code or serial prefix is already in use.')
  if ((state.machinists ?? []).some((person) => person.name.startsWith('Demo '))) throw new Error('A demo-named machinist already exists. Review the roster before seeding.')

  const at = now.toISOString()
  const shopMachines = [...state.shopMachines ?? []]
  const machineTypes: { code: string; type: OperationStep['type'] }[] = [
    { code: 'VMC-1', type: 'VMC' }, { code: 'VMC-2', type: 'VMC' }, { code: 'CNC-1', type: 'CNC' }, { code: 'CNC-2', type: 'CNC' },
    { code: 'LATHE-1', type: 'Lathe' }, { code: 'MILLING-1', type: 'Milling M/C' }, { code: 'DRILLING-1', type: 'Drilling M/C' }, { code: 'TAPPING-1', type: 'Tapping' },
  ]
  for (const { code, type } of machineTypes) {
    const current = shopMachines.find((machine) => machine.code.toLowerCase() === code.toLowerCase())
    if (current && (current.type !== type || current.status !== 'Active')) throw new Error(`${code} is unavailable or has another type. The demo seed changed nothing.`)
    if (!current) shopMachines.push({ id: randomUUID(), code, type, status: 'Active', revision: 0, createdAt: at, createdBy: 'Development seed' } satisfies ShopMachineRecord)
  }
  const machineId = (code: string) => shopMachines.find((machine) => machine.code === code)!.id
  const machinists = [...state.machinists ?? []]
  const personIds = {} as Record<Resource['person'], string>
  for (const person of DEMO_OPERATORS) {
    const record: MachinistRecord = { id: randomUUID(), code: nextMachinistCode(machinists), name: person.name, skills: person.skills,
      addedAt: at, addedBy: 'Development seed', revision: 0 }
    machinists.push(record); personIds[person.key] = record.id
  }
  // Each planned demo machine has one machinist (quick machines have none); a machine PPC already set keeps its own.
  const crew: Record<string, Resource['person']> = { 'VMC-1': 'meera', 'CNC-2': 'meera', 'VMC-2': 'rohan', 'CNC-1': 'rohan', 'LATHE-1': 'kavya', 'MILLING-1': 'aman' }
  for (const [index, machine] of shopMachines.entries())
    if (crew[machine.code] && machine.machinistId === undefined) shopMachines[index] = { ...machine, machinistId: personIds[crew[machine.code]] }

  const orders = [
    { code: MACHINE_DEMO_MODEL, name: DEMO_NAME, modelCode: MACHINE_DEMO_MODEL, orderNo: 1, serials: [1], status: 'Active' as const, revision: 0, createdAt: at, publishedAt: at },
    { code: `${MACHINE_DEMO_MODEL}-2`, name: DEMO_NAME, modelCode: MACHINE_DEMO_MODEL, orderNo: 2, serials: [2, 3], status: 'Active' as const, revision: 0, createdAt: at, publishedAt: at },
  ]
  const model = { code: MACHINE_DEMO_MODEL, name: DEMO_NAME, serialPrefix: 'DMPC', lastSerial: 3, lastOrderNo: 2, revision: 0, createdAt: at, createdBy: 'Development seed' }
  const parts: PartRecord[] = []
  const designParts = [...state.designParts ?? []]
  const machineJobs = { ...state.machineJobs }
  const events: MachineWorkEvent[] = [...state.machineWorkEvents ?? []]
  const event = (key: string, action: MachineWorkEvent['action'], machine: string, pieces: number, elapsedSeconds: number) => {
    events.unshift({ id: randomUUID(), key, action, at, actorId: 'development-seed', actor: 'Development seed', machineId: machineId(machine), completedPieces: pieces, elapsedSeconds })
  }
  for (const spec of specs) {
    const designId = randomUUID()
    for (const [orderIndex, order] of orders.entries()) {
      const partId = randomUUID()
      const part: PartRecord = { id: partId, designId, machineCode: order.code, units: order.serials.length, kind: 'MFG',
        partNo: spec.number, partName: spec.name, assemblyName: spec.assembly, priority: spec.priority, quantity: spec.quantity,
        material: 'Demo EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Development seed',
        drawing: { id: 'demo:pdf', name: `${spec.number}.pdf`, type: 'PDF', attachedAt: at },
        ppc: { route: 'In-house', material: { supplier: 'Demo stock', price: '', orderDate: '', expectedDate: '', status: 'Received', assignedMachinist: '' },
          operations: spec.steps.map((step, index) => ({ id: `op-${index + 1}`, type: step.type, hoursPerPiece: step.time })) }, revision: 0 }
      parts.push(part)
      if (orderIndex === 0) designParts.push(designFrom(part, MACHINE_DEMO_MODEL, designId))
      spec.steps.forEach((_, index) => {
        const resource = spec.resources[orderIndex][index]
        const key = jobKey(partId, `op-${index + 1}`)
        const record: MachineJobRecord = { machineId: machineId(resource.machine), status: 'Queued', completedPieces: 0, actualSeconds: 0, updatedAt: at, updatedBy: 'Development seed' }
        if (spec.number === '9900-001-001' && orderIndex === 0 && index === 0) {
          Object.assign(record, { status: 'Paused', actualSeconds: 1800 })
          event(key, 'Start', resource.machine, 0, 0); event(key, 'Pause', resource.machine, 0, 1800)
        }
        if (spec.number === '9900-001-002' && orderIndex === 1 && index === 0) {
          Object.assign(record, { status: 'Stopped', completedPieces: 2, actualSeconds: 2400, progressAtSeconds: 2400 })
          event(key, 'Start', resource.machine, 0, 0); event(key, 'Stop', resource.machine, 2, 2400)
        }
        if (spec.number === '9900-002-001' && orderIndex === 0 && index === 0) {
          Object.assign(record, { status: 'Finished', completedPieces: spec.quantity, actualSeconds: 7200, progressAtSeconds: 7200 })
          event(key, 'Start', resource.machine, 0, 0); event(key, 'Finish', resource.machine, spec.quantity, 7200)
        }
        machineJobs[key] = record
      })
    }
  }
  return { ...state, models: [...state.models ?? [], model], machines: [...state.machines, ...orders], parts: [...state.parts, ...parts],
    designParts, shopMachines, machinists, machineJobs, machineWorkEvents: events }
}

/** Match each sample worker to an account with the same display name; leave other staff untouched. */
export function linkMachinePlanningDemoAccounts(state: WorkflowState, now = new Date()): WorkflowState {
  const roster = state.machinists ?? []
  const linked = roster.map((person) => {
    const demo = DEMO_OPERATORS.find((item) => item.name === person.name)
    if (!demo || person.accountLoginId === demo.loginId) return person
    if (person.removedAt) throw new Error(`${person.name} is removed; the demo account was not linked.`)
    if (roster.some((other) => other.id !== person.id && !other.removedAt && other.accountLoginId?.toLowerCase() === demo.loginId))
      throw new Error(`${demo.loginId} is already linked to another machinist.`)
    return { ...person, accountLoginId: demo.loginId, revision: (person.revision ?? 0) + 1, updatedAt: now.toISOString(), updatedBy: 'Development seed' }
  })
  if (DEMO_OPERATORS.some((demo) => !roster.some((person) => person.name === demo.name))) throw new Error('A demo machinist is missing; no account links were changed.')
  return linked.every((person, index) => person === roster[index]) ? state : { ...state, machinists: linked }
}
