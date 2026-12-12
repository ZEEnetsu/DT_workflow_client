import { QUICK_TYPES } from '../../domain/operations'
import type { PlannedJob, WorkCalendar } from '../ppc/machine-plan-api'
import { byPlan, hm, isActive } from '../ppc/machine-sheet'
import type { FloorPerson, FloorView } from './floor-api'

/** The work a quick machine does, in plain words: "Who did the drilling?". */
export const quickWork = (type: string) => ({ 'Drilling M/C': 'drilling', 'Surface Grinder': 'surface grinding', Welding: 'welding', Tapping: 'tapping' } as Record<string, string>)[type] ?? type.toLowerCase()

const waiting = (job: PlannedJob) => job.status === 'Queued' || job.status === 'Stopped'
const byStart = (a: PlannedJob, b: PlannedJob) => byPlan(a, b)

/** A machinist's planned work (never quick jobs): the job on the machine first, then the queue in PPC's order. */
export function plannedOf(view: FloorView, personId: string) {
  const own = view.jobs.filter((job) => job.machinistId === personId && !job.quick && job.status !== 'Finished')
  const current = own.find(isActive)
  return { current, queue: own.filter(waiting).sort(byStart) }
}

/** The open quick job right before this one, if the part still has to go through it. */
export function quickBefore(view: FloorView, job: PlannedJob) {
  const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
  return previous?.quick && previous.status !== 'Finished' ? previous : undefined
}

/**
 * The one job a machinist can start now: the machine is free and the plan puts it first. A job whose only wait is
 * an open quick job before it can start too: the screen first asks whether that quick job was done, and by whom.
 */
export function startableOf(view: FloorView, personId: string) {
  const { current, queue } = plannedOf(view, personId)
  if (current) return undefined
  return queue.find((job) => !job.blocker && (job.startMinutes === 0 || !!quickBefore(view, job) && quickArrived(view, quickBefore(view, job)!)))
}

/** Why a job in the queue cannot start yet, in words for the floor. */
export function waitReason(view: FloorView, job: PlannedJob, codeOf: (id?: string) => string) {
  const quick = quickBefore(view, job)
  if (job.blocker) return job.blocker
  if (quick) return `${quick.type} (quick job) not marked done yet`
  if (job.arriveMinutes) {
    const previous = view.jobs.find((item) => item.key === job.previousKey)
    return `Waits for OP ${job.index} on ${previous?.machineId ? codeOf(previous.machineId) : 'the machine before'} · about ${hm(job.arriveMinutes)} hr`
  }
  if (job.status === 'Stopped') return `Stopped · ${job.completedPieces} of ${job.pieces} pcs done`
  return job.startMinutes ? `After the work ahead of it · in about ${hm(job.startMinutes)} hr` : 'Ready'
}

/** The machine a planned machinist works on: the one with their job now, else their next job's. */
export function machineOf(view: FloorView, personId: string) {
  const { current, queue } = plannedOf(view, personId)
  return (current ?? queue[0])?.machineId
}

/** A quick job's batch has reached it: the operation before is finished. */
export function quickArrived(view: FloorView, job: PlannedJob) {
  const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
  return !previous || previous.status === 'Finished'
}

export type Urgency = { level: 'wait' | 'soon'; text: string }
/**
 * Quick work that a planned machine is waiting for comes first: the next operation's machine is idle and that
 * operation is next in its queue ("wait"), or the machine frees up within the hour ("soon").
 */
export function urgencyOf(view: FloorView, job: PlannedJob, codeOf: (id?: string) => string): Urgency | undefined {
  const next = view.jobs.find((item) => item.partId === job.partId && item.index === job.index + 1)
  if (!next || next.quick || !next.machineId) return undefined
  const busy = view.jobs.find((item) => item.machineId === next.machineId && isActive(item))
  const first = view.jobs.filter((item) => item.machineId === next.machineId && waiting(item) && (!item.blocker || item.key === next.key)).sort(byStart)[0]
  if (first?.key !== next.key) return undefined
  if (!busy) return { level: 'wait', text: `${codeOf(next.machineId)} is waiting for this` }
  if (busy.remainingMinutes <= 60) return { level: 'soon', text: `${codeOf(next.machineId)} needs it in ~${hm(busy.remainingMinutes)} hr` }
  return undefined
}

/** Quick jobs anyone can do now, per quick machine type, most urgent first. */
export function quickBoard(view: FloorView, codeOf: (id?: string) => string) {
  const open = view.jobs.filter((job) => job.quick && job.status !== 'Finished' && !job.blocker && quickArrived(view, job))
  const rank = (job: PlannedJob, urgency?: Urgency) => urgency?.level === 'wait' ? 0 : urgency?.level === 'soon' ? 1 : job.claimedBy ? 3 : 2
  return QUICK_TYPES.map((type) => {
    const jobs = open.filter((job) => job.type === type).map((job) => ({ job, urgency: urgencyOf(view, job, codeOf) }))
      .sort((a, b) => rank(a.job, a.urgency) - rank(b.job, b.urgency) || byStart(a.job, b.job))
    return { type, jobs, minutes: jobs.reduce((sum, item) => sum + item.job.remainingMinutes, 0) }
  })
}

/** Planned-machine machinists get a tile; everyone else does quick jobs. */
export const splitPeople = (people: FloorPerson[]) => ({ planned: people.filter((person) => person.planned), helpers: people.filter((person) => !person.planned) })

const IST_OFFSET = 330 * 60_000
/** Minutes until the shift ends today, in India time; undefined on a closed day or outside the shift. */
export function minutesToShiftEnd(calendar: WorkCalendar, now = new Date()) {
  const local = new Date(now.getTime() + IST_OFFSET), minutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  const [startH, startM] = calendar.start.split(':').map(Number), [endH, endM] = calendar.end.split(':').map(Number)
  if (!calendar.days.includes(local.getUTCDay())) return undefined
  const start = startH * 60 + startM, end = endH * 60 + endM
  return minutes >= start && minutes < end ? end - minutes : undefined
}
