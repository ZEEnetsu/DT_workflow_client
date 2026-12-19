import { addDays, dayOf, istDay } from '../../notifications/domain/time.js'
import { isQuickType, type OperationStep } from './operation-plan.js'
import { pausedDays } from './order-status.js'
import type { MachineJobRecord, ShopMachineRecord, WorkflowState } from './state.js'

export const jobKey = (partId: string, stepId: string) => `${partId}/${stepId}`
export const minutesOf = (value: string) => {
  const clock = /^(\d+):([0-5]\d)$/.exec(value)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const decimal = Number(value)
  return value && Number.isFinite(decimal) && decimal > 0 ? Math.round(decimal * 60) : 0
}
const rounded = (minutes: number) => Math.round(minutes * 10) / 10
const active = (status: MachineJobRecord['status']) => status === 'Running' || status === 'Paused'

/** The shop's working hours in India time: `days` are 0 (Sunday) to 6 (Saturday). Plans count working minutes only. */
export interface WorkCalendar { start: string; end: string; days: number[] }
export const DEFAULT_CALENDAR: WorkCalendar = { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] }
export const MAX_SETUP_MINUTES = 600
/** An operation past its estimate is planned to need at most this much more, until a machinist records progress. */
export const OVERRUN_ALLOWANCE_MINUTES = 60
/** Shop-floor events kept on the state row for recent history; every event also goes to workflow_events. */
export const RECENT_WORK_EVENTS = 200

const clockMinutes = (value: string) => { const match = /^(\d\d):(\d\d)$/.exec(value); return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN }
const IST_OFFSET = 330 * 60_000
/** The time `minutes` working minutes after `from`, skipping closed hours and days (India time). */
export function afterWorkingMinutes(calendar: WorkCalendar, from: Date, minutes: number): Date {
  const open = clockMinutes(calendar.start), close = clockMinutes(calendar.end)
  if (!(close > open) || !calendar.days.length) return new Date(from.getTime() + minutes * 60_000)
  let local = from.getTime() + IST_OFFSET, left = Math.max(0, minutes)
  for (let guard = 0; guard < 5000; guard++) {
    const day = new Date(local), midnight = local - (day.getUTCHours() * 60 + day.getUTCMinutes()) * 60_000 - day.getUTCSeconds() * 1000 - day.getUTCMilliseconds()
    const now = (local - midnight) / 60_000
    if (calendar.days.includes(day.getUTCDay()) && now < close) {
      const begin = Math.max(now, open)
      if (left <= close - begin) return new Date(midnight + (begin + left) * 60_000 - IST_OFFSET)
      left -= close - begin
    }
    local = midnight + 86_400_000
  }
  return new Date(from.getTime() + minutes * 60_000)
}

export interface PlannedJob {
  key: string; partId: string; stepId: string; index: number; steps: number
  modelNo: string; modelName: string; orderCode: string; partNo: string; partName: string
  type: OperationStep['type']; machineId?: string; machinistId?: string; machinistName?: string
  priority: 'Urgent' | 'High' | 'Normal'; pieces: number; completedPieces: number
  status: MachineJobRecord['status']; estimateMinutes: number; actualMinutes: number; remainingMinutes: number; workedSeconds: number
  /** Minutes per piece. */
  unitMinutes: number
  /** The machine's changeover before this job starts; zero once the job is running or paused. */
  setupMinutes: number
  /** Worked past the estimate: `remainingMinutes` is then an allowance, not an estimate. */
  overrun?: boolean
  /** The India day machining should be done by: the part journey's Received phase. */
  due?: string
  /** Pieces the preceding operation finished that this one has not yet: work it can start on. */
  readyPieces?: number
  blocker?: string; startMinutes?: number; finishMinutes?: number; pipelineMinutes?: number
  startAt?: string; finishAt?: string
  previousKey?: string
  /** The design's material grade, such as EN8. */
  material?: string
  /** The part's revision: an assignment made from the plan is checked against it. */
  partRevision: number
  /** When this operation joined its physical machine's queue. */
  queuedAt?: string
  /** Working minutes until a piece from the operation before is ready here: 0 when one is ready now, absent while that operation has no plan. */
  arriveMinutes?: number
  /** A quick job uses a physical machine and starts when a free worker takes it on Job Floor. */
  quick?: boolean
  takenBy?: string; takenByName?: string
  /** Who marked the operation done on the shop floor. */
  doneBy?: string; doneByName?: string
  /** Names of the machinists who worked this operation so far, in order (the machine's machinist can change mid-job). */
  workedBy?: string[]
  /** Why the work is on hold, and since when. */
  holdReason?: string; heldAt?: string
  /** The part's drawing, for the page viewer. */
  drawingId?: string
  /** Its revision number, when an approved revision replaced the first drawing. */
  drawingRev?: number
}
export interface MachineSummary {
  id: string; code: string; type: string; status: ShopMachineRecord['status']; setupMinutes: number
  /** The machinist who runs this machine now (PPC's Machine settings); absent on quick machines and machines without one. */
  machinistId?: string; machinistName?: string
  jobCount: number; workedMinutes: number; remainingMinutes: number; idleMinutes: number
  queueClearMinutes?: number; queueClearAt?: string; current?: string; incomplete: boolean
  /** Changes whenever this machine's queue does: a move is checked against it, not against unrelated writes. */
  queueToken: string
  /** PPC's saved sequence on this machine, while it still orders open work. */
  sequence?: { by: string; at: string }
}
export interface MachinePlanView {
  revision: number; asOf: string; calendar: WorkCalendar; machines: MachineSummary[]; shopMachines: ShopMachineRecord[]
  jobs: PlannedJob[]; machinistLoad: { id: string; code: string; name: string; jobs: number }[]
  issue?: string
}

/** Orders whose parts are planned: published and not closed. */
const planned = (status: string) => status === 'Active' || status === 'On hold'

/** When each part first joined its order's list (journey-view.ts importTimes, kept here to avoid an import cycle). */
function importDays(state: WorkflowState) {
  const days = new Map<string, string>()
  for (const event of state.audit) {
    const changes = event.changes
    if (!Array.isArray(changes) || !changes.some((change) => ['Imported row', 'Part added'].includes(String((change as { field?: unknown } | null)?.field)))) continue
    const id = typeof event.partId === 'string' ? event.partId : '', day = dayOf(event.at)
    if (id && day && (!days.has(id) || day < days.get(id)!)) days.set(id, day)
  }
  return days
}

/**
 * The day each in-house part's machining is due: its order's phase plan (or the default) counted through the
 * Received phase from the day the part joined the list, moved later by days on hold, as the part journey does.
 */
export function machiningDue(state: WorkflowState, now = new Date()): Map<string, string> {
  const due = new Map<string, string>()
  const today = istDay(now)
  let imports: Map<string, string> | undefined
  for (const order of state.machines) {
    const days = order.phasePlan ?? state.phasePlanDefault
    if (!days || !planned(order.status)) continue
    const total = days.drawing + days.rfq + days.vendor + days.po + days.received
    for (const part of state.parts) {
      if (part.machineCode !== order.code || part.ppc.route !== 'In-house') continue
      imports ??= importDays(state)
      const start = imports.get(part.designId ?? '') ?? imports.get(part.id) ?? dayOf(order.createdAt)
      if (start) due.set(part.id, addDays(addDays(start, total), pausedDays(order, start, today)))
    }
  }
  return due
}

/** Worked seconds recorded on each machine before the running segments: the stored total, else rebuilt from legacy events. */
export function recordedSeconds(state: WorkflowState): Map<string, number> {
  const totals = new Map<string, number>()
  const legacy = (state.shopMachines ?? []).some((machine) => machine.workedSeconds === undefined)
  if (legacy) {
    const attributed = new Map<string, number>()
    for (const event of state.machineWorkEvents ?? []) {
      const seconds = Math.max(0, event.elapsedSeconds ?? 0)
      attributed.set(event.key, (attributed.get(event.key) ?? 0) + seconds)
      totals.set(event.machineId, (totals.get(event.machineId) ?? 0) + seconds)
    }
    for (const [key, work] of Object.entries(state.machineJobs ?? {})) {
      if (work.machineId) totals.set(work.machineId, (totals.get(work.machineId) ?? 0) + Math.max(0, work.actualSeconds - (attributed.get(key) ?? 0)))
    }
  }
  for (const machine of state.shopMachines ?? []) if (machine.workedSeconds !== undefined) totals.set(machine.id, machine.workedSeconds)
  return totals
}

/** Part numbers of an order with machine work running or paused. */
export const activeWorkOn = (state: WorkflowState, orderCode: string) => state.parts
  .filter((part) => part.machineCode === orderCode && Object.entries(state.machineJobs ?? {}).some(([key, work]) => key.startsWith(`${part.id}/`) && active(work.status)))
  .map((part) => part.partNo)

/**
 * Estimate in working minutes from now, and the dates they fall on in the shop's working hours.
 * Paused work reserves its machine until it resumes or stops. Pieces flow on: an operation can start once the one
 * before it finished a piece, and cannot finish before that one's last piece has been through it.
 */
export function machinePlan(state: WorkflowState, revision = 0, now = new Date(), priorities = state.machinePriorities ?? {}): MachinePlanView {
  const shopMachines = state.shopMachines ?? []
  const calendar = state.shopCalendar ?? DEFAULT_CALENDAR
  const physical = new Map(shopMachines.map((machine) => [machine.id, machine]))
  const people = new Map((state.machinists ?? []).map((person) => [person.id, person]))
  const orders = new Map(state.machines.map((order) => [order.code, order]))
  const dues = machiningDue(state, now)
  const jobs: PlannedJob[] = []
  for (const part of state.parts) {
    const order = orders.get(part.machineCode)
    if (part.kind !== 'MFG' || !part.drawing || part.ppc.route !== 'In-house' || !order || !planned(order.status)) continue
    const steps = Array.isArray(part.ppc.operations) ? part.ppc.operations as OperationStep[] : []
    const pieces = part.quantity * (part.units ?? 1)
    const due = dues.get(part.id)
    steps.forEach((step, index) => {
      if (!step.id || !step.type) return
      const key = jobKey(part.id, step.id)
      const work = state.machineJobs?.[key]
      const quick = isQuickType(step.type)
      const machineId = work?.machineId
      const machine = machineId ? physical.get(machineId) : undefined
      // The machine's machinist runs every planned operation on it; quick machines have no fixed person.
      const machinistId = quick ? undefined : machine?.machinistId ?? undefined
      const person = machinistId ? people.get(machinistId) : undefined
      const status = work?.status ?? 'Queued'
      const elapsed = status === 'Running' && work?.startedAt ? Math.max(0, (now.getTime() - Date.parse(work.startedAt)) / 60000) : 0
      const exactWorkedSeconds = (work?.actualSeconds ?? 0) + elapsed * 60
      const actualMinutes = rounded(exactWorkedSeconds / 60)
      const unitMinutes = minutesOf(step.hoursPerPiece ?? '')
      const estimateMinutes = unitMinutes * pieces
      const completedPieces = Math.min(pieces, Math.max(0, work?.completedPieces ?? 0))
      const sinceProgress = Math.max(0, actualMinutes - (work?.progressAtSeconds ?? 0) / 60)
      const left = unitMinutes * (pieces - completedPieces) - sinceProgress
      const overrun = status !== 'Finished' && !!estimateMinutes && left <= 0
      const remainingMinutes = status === 'Finished' || !estimateMinutes ? 0
        : overrun ? Math.max(1, Math.min(unitMinutes, OVERRUN_ALLOWANCE_MINUTES)) : Math.max(1, rounded(left))
      const blocker = status === 'Finished' ? undefined
        : order.status !== 'Active' ? 'Order is on hold'
        : !machineId ? 'Assign a physical machine'
        : machineId && (!machine || machine.status !== 'Active') ? 'Machine is out of service'
        : machine && machine.type !== step.type ? 'Machine type no longer matches the operation'
        : quick ? !estimateMinutes ? 'Enter time per part' : (part.ppc.material as { status?: string } | undefined)?.status !== 'Received' ? 'Waiting for material' : undefined
        : !machinistId ? `Assign a machinist to ${machine?.code ?? 'the machine'} in Machine settings`
        : !person || person.removedAt ? 'Machinist is unavailable'
        : !person.skills.includes(step.type) ? 'Machinist needs this operation skill'
        : !estimateMinutes ? 'Enter time per part'
        : (part.ppc.material as { status?: string } | undefined)?.status !== 'Received' ? 'Waiting for material' : undefined
      jobs.push({ key, partId: part.id, stepId: step.id, index, steps: steps.length,
        modelNo: order.modelCode ?? part.machineCode.split('-')[0], modelName: order.name, orderCode: part.machineCode,
        partNo: part.partNo, partName: part.partName, type: step.type, machineId, machinistId, machinistName: person?.name,
        priority: part.batchPriority ?? part.priority, pieces, completedPieces, status, estimateMinutes, actualMinutes, remainingMinutes, workedSeconds: Math.floor(exactWorkedSeconds),
        unitMinutes, setupMinutes: status === 'Finished' || active(status) ? 0 : Math.max(0, machine?.setupMinutes ?? 0),
        partRevision: part.revision ?? 0, ...(part.material ? { material: part.material } : {}), ...(work?.queuedAt ? { queuedAt: work.queuedAt } : {}),
        ...(work?.takenBy ? { takenBy: work.takenBy, takenByName: people.get(work.takenBy)?.name ?? 'Former machinist' } : {}),
        ...(part.drawing ? { drawingId: part.drawing.id, ...(part.drawing.rev ? { drawingRev: part.drawing.rev } : {}) } : {}), ...(quick ? { quick } : {}),
        ...(work?.doneBy ? { doneBy: work.doneBy, doneByName: people.get(work.doneBy)?.name } : {}),
        ...(work?.workedBy?.length ? { workedBy: work.workedBy.map((id) => people.get(id)?.name ?? 'Former machinist') } : {}),
        ...(work?.holdReason && status === 'Paused' ? { holdReason: work.holdReason } : {}), ...(status === 'Paused' && work?.updatedAt ? { heldAt: work.updatedAt } : {}),
        ...(overrun ? { overrun } : {}), ...(due ? { due } : {}),
        ...(index ? { previousKey: jobKey(part.id, steps[index - 1].id) } : {}), ...(blocker ? { blocker } : {}),
      })
    })
  }
  const byKey = new Map(jobs.map((job) => [job.key, job]))
  for (const job of jobs) {
    const previous = job.previousKey ? byKey.get(job.previousKey) : undefined
    if (previous && previous.status !== 'Finished') job.readyPieces = Math.max(0, previous.completedPieces - job.completedPieces)
  }
  const legacyOrder = new Map(jobs.map((job, index) => [job.key, index]))
  const arrivalOrder = (a: PlannedJob, b: PlannedJob) => {
    const first = state.machineJobs?.[a.key]?.queuedAt
    const second = state.machineJobs?.[b.key]?.queuedAt
    // Legacy assignments have no queue timestamp. Keep them ahead of new arrivals
    // and use their existing part order as the stable fallback.
    if (!first && second) return -1
    if (first && !second) return 1
    return (first ?? '').localeCompare(second ?? '') || (legacyOrder.get(a.key) ?? 0) - (legacyOrder.get(b.key) ?? 0)
  }
  // Finished operations release their pieces at once; scheduled ones release their first piece and finish later.
  const finished = new Map(jobs.filter((job) => job.status === 'Finished').map((job) => [job.key, 0]))
  const firstPiece = new Map<string, number>(jobs.filter((job) => job.status === 'Finished').map((job) => [job.key, 0]))
  const machineFree = new Map<string, number>()
  const personFree = new Map<string, number>()
  const schedule = (job: PlannedJob, start: number) => {
    const previous = job.previousKey ? byKey.get(job.previousKey) : undefined
    const run = job.setupMinutes + job.remainingMinutes
    // The last piece of the operation before must still pass through this one.
    const flow = previous && previous.status !== 'Finished' && finished.has(previous.key) ? finished.get(previous.key)! + Math.min(job.unitMinutes, job.remainingMinutes) : 0
    job.startMinutes = start; job.finishMinutes = Math.max(start + run, flow); job.pipelineMinutes = job.finishMinutes
    finished.set(job.key, job.finishMinutes)
    // A quick job is done as a whole batch: nothing reaches the next operation until all of it is done.
    firstPiece.set(job.key, job.quick ? job.finishMinutes : start + job.setupMinutes + Math.min(job.unitMinutes || job.remainingMinutes, job.remainingMinutes))
    if (job.machineId) machineFree.set(job.machineId, job.finishMinutes)
    if (job.machinistId) personFree.set(job.machinistId, job.finishMinutes)
  }
  // A running or paused job cannot be moved by a recalculation. Earlier operations first, so piece flow can see them.
  for (const job of jobs.filter((item) => active(item.status) && (item.quick || item.machineId && item.machinistId)).sort((a, b) => a.index - b.index)) schedule(job, 0)
  const edges = Object.entries(priorities).flatMap(([machineId, entry]) => entry.edges.filter((edge) =>
    byKey.get(edge.before)?.machineId === machineId && byKey.get(edge.after)?.machineId === machineId))
  const extra = new Map<string, string[]>()
  for (const edge of edges) if (byKey.has(edge.before) && byKey.has(edge.after)) extra.set(edge.after, [...extra.get(edge.after) ?? [], edge.before])
  const pending = new Set(jobs.filter((job) => job.status !== 'Finished' && !active(job.status) && !job.blocker).map((job) => job.key))
  const rank = { Urgent: 0, High: 1, Normal: 2 }
  /** Earliest start: machine and machinist free, a piece of the operation before ready, and PPC's earlier jobs done. */
  const earliest = (job: PlannedJob) => Math.max(job.machineId ? machineFree.get(job.machineId) ?? 0 : 0, job.machinistId ? personFree.get(job.machinistId) ?? 0 : 0,
    // A quick job takes the whole batch at once, so it waits for the operation before it to finish.
    !job.previousKey ? 0 : job.quick ? finished.get(job.previousKey) ?? 0 : !job.readyPieces ? firstPiece.get(job.previousKey) ?? 0 : 0, ...(extra.get(job.key) ?? []).map((key) => finished.get(key) ?? 0))
  const byDue = (a: PlannedJob, b: PlannedJob) => a.due === b.due ? 0 : !a.due ? 1 : !b.due ? -1 : a.due.localeCompare(b.due)
  while (pending.size) {
    const available = [...pending].map((key) => byKey.get(key)!).filter((job) =>
      (!job.previousKey || finished.has(job.previousKey) || !!job.readyPieces && !job.quick) && (extra.get(job.key) ?? []).every((before) => finished.has(before)))
    if (!available.length) break
    const starts = new Map(available.map((job) => [job.key, earliest(job)]))
    available.sort((a, b) => starts.get(a.key)! - starts.get(b.key)! || rank[a.priority] - rank[b.priority] || byDue(a, b)
      || arrivalOrder(a, b) || a.remainingMinutes - b.remainingMinutes || a.partNo.localeCompare(b.partNo) || a.index - b.index)
    const job = available[0]
    schedule(job, starts.get(job.key)!)
    pending.delete(job.key)
  }
  // An operation scheduled before the one feeding it still cannot finish before that one's last piece reaches it.
  for (const job of [...jobs].sort((a, b) => a.index - b.index)) {
    const previous = job.previousKey ? byKey.get(job.previousKey) : undefined
    if (job.finishMinutes === undefined || !previous || previous.status === 'Finished' || previous.finishMinutes === undefined) continue
    const flow = previous.finishMinutes + Math.min(job.unitMinutes, job.remainingMinutes)
    if (flow > job.finishMinutes) { job.finishMinutes = flow; job.pipelineMinutes = flow }
  }
  for (const key of pending) {
    const job = byKey.get(key)!
    job.blocker = job.previousKey && !finished.has(job.previousKey) ? 'Waiting for preceding operation' : 'Priority order conflicts with another operation'
  }
  // A piece reaches an operation when the one before has finished a piece it has not had yet.
  for (const job of jobs) {
    if (job.status === 'Finished') continue
    const previous = job.previousKey ? byKey.get(job.previousKey) : undefined
    const arrive = !previous || previous.status === 'Finished' || job.readyPieces && !job.quick ? 0 : job.quick ? finished.get(previous.key) : firstPiece.get(previous.key)
    if (arrive !== undefined) job.arriveMinutes = rounded(arrive)
  }
  const at = (minutes?: number) => minutes === undefined ? undefined : afterWorkingMinutes(calendar, now, minutes).toISOString()
  for (const job of jobs) {
    if (job.startMinutes === undefined || job.status === 'Finished') continue
    job.startAt = at(job.startMinutes); job.finishAt = at(job.finishMinutes)
  }
  const issue = [...pending].some((key) => byKey.get(key)?.blocker === 'Priority order conflicts with another operation') ? 'This priority creates a circular sequence. Move the job to a different place.' : undefined
  const recorded = recordedSeconds(state)
  const machines = shopMachines.map((machine): MachineSummary => {
    const own = jobs.filter((job) => job.machineId === machine.id)
    const open = own.filter((job) => job.status !== 'Finished')
    const scheduled = open.filter((job) => job.finishMinutes !== undefined)
    const queueClearMinutes = scheduled.length ? Math.max(...scheduled.map((job) => job.finishMinutes!)) : 0
    const scheduledWork = scheduled.reduce((sum, job) => sum + job.setupMinutes + job.remainingMinutes, 0)
    const incomplete = open.some((job) => job.finishMinutes === undefined)
    const running = own.reduce((sum, job) => {
      const work = state.machineJobs?.[job.key]
      return sum + (work?.status === 'Running' && work.startedAt ? Math.max(0, (now.getTime() - Date.parse(work.startedAt)) / 1000) : 0)
    }, 0)
    const saved = priorities[machine.id]
    const edgesOf = (saved?.edges ?? []).map((edge) => `${edge.before}>${edge.after}`).join(',')
    const openKeys = new Set(open.map((job) => job.key))
    const sequenced = !!saved?.edges.some((edge) => openKeys.has(edge.before) && openKeys.has(edge.after))
    const crew = !isQuickType(machine.type) && machine.machinistId ? people.get(machine.machinistId) : undefined
    return { id: machine.id, code: machine.code, type: machine.type, status: machine.status, setupMinutes: machine.setupMinutes ?? 0,
      ...(crew ? { machinistId: crew.id, machinistName: crew.name } : {}),
      jobCount: open.length,
      workedMinutes: rounded(((recorded.get(machine.id) ?? 0) + running) / 60),
      remainingMinutes: rounded(open.reduce((sum, job) => sum + job.remainingMinutes, 0)),
      idleMinutes: rounded(Math.max(0, queueClearMinutes - scheduledWork)), queueClearMinutes: incomplete ? undefined : rounded(queueClearMinutes),
      ...(incomplete ? {} : { queueClearAt: at(queueClearMinutes) }),
      incomplete, current: own.find((job) => active(job.status))?.key,
      queueToken: `${machine.revision}|${machine.status}|${machine.machinistId ?? ''}|${open.map((job) => `${job.key}:${job.status}:${job.blocker ? 'b' : ''}`).sort().join(',')}|${edgesOf}`,
      ...(sequenced ? { sequence: { by: saved!.updatedBy, at: saved!.updatedAt } } : {}),
    }
  })
  const machinistLoad = (state.machinists ?? []).filter((person) => !person.removedAt).map((person) => ({ id: person.id, code: person.code, name: person.name,
    jobs: jobs.filter((job) => job.machinistId === person.id && job.status !== 'Finished').length }))
  return { revision, asOf: now.toISOString(), calendar, machines, shopMachines, jobs, machinistLoad, ...(issue ? { issue } : {}) }
}
