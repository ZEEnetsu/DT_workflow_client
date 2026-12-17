import type { PlannedJob } from '../ppc/machine-plan-api'
import { byPlan } from '../ppc/machine-sheet'
import type { FloorMachine, FloorView } from './floor-api'

/** The work a quick machine does, in plain words: "Who did the drilling?". */
export const quickWork = (type: string) => ({ 'Drilling M/C': 'drilling', 'Surface Grinder': 'surface grinding', Welding: 'welding', Tapping: 'tapping' } as Record<string, string>)[type] ?? type.toLowerCase()

/** Blockers that mean the part has not reached this operation yet: the floor does not list it. */
const NOT_ARRIVED: readonly string[] = ['Waiting for material', 'Waiting for preceding operation']
/** Blockers that only matter to the plan's timing: the floor can still mark the work done (the server's rule too). */
const PLANNING_ONLY: readonly string[] = ['Enter time per part', 'Priority order conflicts with another operation']

const previousOf = (view: FloorView, job: PlannedJob) => job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined

/** The part has reached this operation: the one before it is done, and its material is in. */
export function arrived(view: FloorView, job: PlannedJob) {
  const previous = previousOf(view, job)
  return (!previous || previous.status === 'Finished') && !NOT_ARRIVED.includes(job.blocker ?? '')
}

/** Why the thumbs-up is off for a job that is here, if it is: the same rule the server applies. */
export function doneBlocker(job: PlannedJob) {
  if (job.status !== 'Running') return job.status === 'Queued' ? 'Waiting to start' : 'On hold'
  if (!job.blocker || PLANNING_ONLY.includes(job.blocker)) return undefined
  return job.blocker === 'Order is on hold' ? 'Order is on hold' : job.blocker
}

/** One fixed block on the floor: a planned machine with its machinist, or a quick machine type anyone can do. */
export interface FloorBlock {
  key: string; title: string; type: string; quick: boolean
  machine?: FloorMachine
  /** The parts on it now, in PPC's order. */
  jobs: PlannedJob[]
  /** Why nothing on this block can be marked done. */
  off?: 'Out of service' | 'No machinist'
}

const here = (view: FloorView, job: PlannedJob) => job.status !== 'Finished' && arrived(view, job)

/** One block per planned machine, in the plan's machine order. */
export function machineBlocks(view: FloorView): FloorBlock[] {
  return view.machines.filter((machine) => !machine.quick).map((machine) => ({
    key: machine.id, title: machine.code, type: machine.type, quick: false, machine,
    jobs: view.jobs.filter((job) => !job.quick && job.machineId === machine.id && here(view, job)).sort(byPlan),
    ...(machine.status !== 'Active' ? { off: 'Out of service' as const } : !machine.machinistId ? { off: 'No machinist' as const } : {}),
  }))
}

/** One block per physical quick machine: no fixed person, whoever is free takes its next job. */
export function quickBlocks(view: FloorView): FloorBlock[] {
  return view.machines.filter((machine) => machine.quick).map((machine) => ({ key: machine.id, title: machine.code, type: machine.type, quick: true, machine,
    jobs: view.jobs.filter((job) => job.quick && job.machineId === machine.id && here(view, job)).sort(byPlan),
    ...(machine.status !== 'Active' ? { off: 'Out of service' as const } : {}),
  }))
}

/** Where the part goes once this operation is done: its next operation's machine, or Quality after the last. */
export function nextStep(view: FloorView, job: PlannedJob): { text: string; quality: boolean } {
  const next = job.index < job.steps - 1 ? view.jobs.find((item) => item.partId === job.partId && item.index === job.index + 1) : undefined
  if (!next) return { text: 'Quality', quality: true }
  if (next.quick) return { text: `${next.type} (quick job)`, quality: false }
  const machine = view.machines.find((item) => item.id === next.machineId)
  return { text: `OP ${next.index + 1} on ${machine?.code ?? 'a machine PPC picks'}${machine?.machinistName ? ` · ${machine.machinistName}` : ''}`, quality: false }
}

/** The machines a person runs, for the face pickers: "CNC-1, VMC-1", or "Quick jobs". */
export function machinesOf(view: FloorView, personId: string) {
  const codes = view.machines.filter((machine) => !machine.quick && machine.machinistId === personId).map((machine) => machine.code)
  return codes.length ? codes.join(', ') : 'Quick jobs'
}
