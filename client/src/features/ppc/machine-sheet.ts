import { OPERATION_TYPES } from '../../domain/operations'
import type { MachinePlanView, PlannedJob } from './machine-plan-api'

/** The rail's stand-in machine for operations that have no physical machine yet. */
export const NEEDS_MACHINE = 'needs-machine'
/** The rail's stand-in for quick jobs with no physical machine: they need none, anyone free does them. */
export const QUICK_POOL = 'quick-jobs'

/** Where a row's operation stands on this machine's sheet. */
export type RowClass = 'running' | 'paused' | 'ready' | 'upstream' | 'blocked' | 'done'
/** What one OP box shows. */
export type BoxState = 'waiting' | 'running' | 'paused' | 'stopped' | 'finished' | 'blocked'
export type Chip = 'all' | 'at' | 'soon' | 'upstream' | 'paused' | 'blocked' | 'over'
export const CHIPS: { key: Chip; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'at', label: 'At machine' }, { key: 'soon', label: 'Arriving soon' }, { key: 'upstream', label: 'Upstream' },
  { key: 'paused', label: 'On hold' }, { key: 'blocked', label: 'Blocked' }, { key: 'over', label: 'Overrun' },
]
export const SOON_HOURS = [2, 4, 8, 24] as const
export const STATE_LABEL: Record<BoxState, string> = { waiting: 'Waiting', running: 'Running', paused: 'On hold', stopped: 'Stopped', finished: 'Finished', blocked: 'Blocked' }

export interface SheetRow {
  key: string
  job: PlannedJob
  /** Every operation of the part, OP 1 first. */
  route: PlannedJob[]
  cls: RowClass
  /** The operation the part is at now: one running or on hold, else the first not finished. */
  now?: PlannedJob
  /** The part's current operation has worked past its estimate. */
  over: boolean
}

export const isActive = (job: PlannedJob) => job.status === 'Running' || job.status === 'Paused'
/** Waiting work PPC can resequence: never started or stopped part-way, not blocked, on a machine. */
export const movable = (job: PlannedJob) => !job.quick && !!job.machineId && !job.blocker && (job.status === 'Queued' || job.status === 'Stopped')
/** PPC can start it in an emergency: first in its machine's plan, a piece ready, a machinist assigned. */
export const canEmergencyStart = (job: PlannedJob) => movable(job) && !!job.machinistId && job.startMinutes === 0 && !job.arriveMinutes

export function boxState(job: PlannedJob): BoxState {
  if (job.status === 'Finished') return 'finished'
  if (job.status === 'Running') return 'running'
  if (job.status === 'Paused') return 'paused'
  if (job.blocker) return 'blocked'
  return job.status === 'Stopped' ? 'stopped' : 'waiting'
}

export function rowClass(job: PlannedJob): RowClass {
  if (job.status === 'Finished') return 'done'
  if (job.status === 'Running') return 'running'
  if (job.status === 'Paused') return 'paused'
  if (job.blocker) return 'blocked'
  return job.arriveMinutes ? 'upstream' : 'ready'
}

/** "1:05", from working minutes. */
export function hm(minutes: number | undefined): string {
  if (minutes === undefined || !Number.isFinite(minutes)) return '—'
  const whole = Math.max(0, Math.round(minutes))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
/** "1:05:09", from seconds. */
export function hms(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(whole / 3600)}:${String(Math.floor(whole % 3600 / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
}
/** "45m" or "2h 05m", for short overruns and waits. */
export function shortSpan(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60))
  if (seconds < 60) return `${Math.max(0, Math.floor(seconds))}s`
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function routesOf(jobs: PlannedJob[]) {
  const routes = new Map<string, PlannedJob[]>()
  for (const job of jobs) routes.set(job.partId, [...routes.get(job.partId) ?? [], job])
  for (const route of routes.values()) route.sort((a, b) => a.index - b.index)
  return routes
}
const nowOf = (route: PlannedJob[]) => route.find(isActive) ?? route.find((job) => job.status !== 'Finished')

const RANK: Record<RowClass, number> = { running: 0, paused: 0, ready: 1, upstream: 1, blocked: 2, done: 3 }
const LAST = Number.MAX_SAFE_INTEGER
/** The server's ranking (start, priority, due day, arrival, remaining) shows as each job's planned start. */
export const byPlan = (a: PlannedJob, b: PlannedJob) => (a.startMinutes ?? LAST) - (b.startMinutes ?? LAST) || a.partNo.localeCompare(b.partNo) || a.index - b.index
const rowOrder = (a: SheetRow, b: SheetRow) => RANK[a.cls] - RANK[b.cls] || byPlan(a.job, b.job)

/** One row per operation routed to the machine, in the plan's order: work on it, then waiting work by planned start, then blocked, then done. */
export function sheetRows(view: MachinePlanView, machineId: string): SheetRow[] {
  const routes = routesOf(view.jobs)
  const own = view.jobs.filter((job) => machineId === NEEDS_MACHINE ? !job.machineId && !job.quick && job.status !== 'Finished'
    : machineId === QUICK_POOL ? !job.machineId && job.quick && job.status !== 'Finished' : job.machineId === machineId)
  return own.map((job): SheetRow => {
    const route = routes.get(job.partId) ?? [job], now = nowOf(route)
    return { key: job.key, job, route, cls: rowClass(job), now, over: !!now && isActive(now) && !!now.overrun }
  }).sort(rowOrder)
}

export type MachineState = 'running' | 'over' | 'paused' | 'ready' | 'idle' | 'blocked'
export interface RailMachine {
  id: string; code: string; type: string; state: MachineState; count: number; loadMinutes: number; nextArrival?: number
  /** Open OP1 work on the machine (remaining time + setup), and open OP2–OP10 work: together they make the load. */
  op1Minutes: number; restMinutes: number
}

function railStats(id: string, code: string, type: string, open: PlannedJob[], outOfService: boolean): RailMachine {
  const running = open.find((job) => job.status === 'Running')
  const state: MachineState = outOfService || id === NEEDS_MACHINE ? 'blocked' : id === QUICK_POOL ? open.length ? 'ready' : 'idle' : running ? running.overrun ? 'over' : 'running'
    : open.some((job) => job.status === 'Paused') ? 'paused' : open.some((job) => rowClass(job) === 'ready') ? 'ready' : 'idle'
  const arrivals = open.filter((job) => rowClass(job) === 'upstream').map((job) => job.arriveMinutes!)
  const work = (job: PlannedJob) => job.remainingMinutes + (job.setupMinutes ?? 0)
  const op1Minutes = open.filter((job) => job.index === 0).reduce((sum, job) => sum + work(job), 0)
  const restMinutes = open.filter((job) => job.index > 0).reduce((sum, job) => sum + work(job), 0)
  return { id, code, type, state, count: open.length, loadMinutes: op1Minutes + restMinutes, op1Minutes, restMinutes,
    ...(arrivals.length ? { nextArrival: Math.min(...arrivals) } : {}) }
}

/** Physical machines grouped by type in the operation order, and the "Needs machine" stand-in when work has no machine. */
export function railOf(view: MachinePlanView) {
  const open = view.jobs.filter((job) => job.status !== 'Finished')
  const machines = view.machines.map((machine) => railStats(machine.id, machine.code, machine.type, open.filter((job) => job.machineId === machine.id), machine.status !== 'Active'))
  const order = (type: string) => { const index = (OPERATION_TYPES as readonly string[]).indexOf(type); return index < 0 ? OPERATION_TYPES.length : index }
  const groups = [...new Set(machines.map((machine) => machine.type))].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((type) => ({ type, machines: machines.filter((machine) => machine.type === type).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })) }))
  const unassigned = open.filter((job) => !job.machineId && !job.quick), shared = open.filter((job) => !job.machineId && job.quick)
  const needs = unassigned.length ? railStats(NEEDS_MACHINE, 'Needs machine', '', unassigned, false) : undefined
  const pool = shared.length ? railStats(QUICK_POOL, 'Quick jobs', '', shared, false) : undefined
  return { groups, needs, pool, ids: [...groups.flatMap((group) => group.machines.map((machine) => machine.id)), ...(pool ? [QUICK_POOL] : []), ...(needs ? [NEEDS_MACHINE] : [])] }
}

export interface Filters { chip: Chip; soonHours: number; machinistId: string; search: string; showDone: boolean }
const TESTS: Record<Chip, (row: SheetRow, filters: Filters) => boolean> = {
  all: (row) => row.cls !== 'done',
  at: (row) => row.cls === 'running' || row.cls === 'paused' || row.cls === 'ready',
  soon: (row, filters) => row.cls === 'upstream' && (row.job.arriveMinutes ?? LAST) <= filters.soonHours * 60,
  upstream: (row) => row.cls === 'upstream',
  paused: (row) => row.cls !== 'done' && (row.now?.status === 'Paused' || row.job.blocker === 'Order is on hold'),
  blocked: (row) => row.cls === 'blocked',
  over: (row) => row.cls !== 'done' && row.over,
}
/** Rows a filter keeps, and how many each chip would show. */
export function filterRows(rows: SheetRow[], filters: Filters) {
  const query = filters.search.trim().toLowerCase()
  const base = rows.filter((row) => (!query || [row.job.partNo, row.job.partName, row.job.modelName, row.job.orderCode, row.job.material, row.job.machinistName, row.now?.machinistName]
    .filter(Boolean).join(' ').toLowerCase().includes(query)) && (!filters.machinistId || row.job.machinistId === filters.machinistId))
  const counts = Object.fromEntries(CHIPS.map(({ key }) => [key, base.filter((row) => TESTS[key](row, filters)).length])) as Record<Chip, number> & { done: number }
  counts.done = base.filter((row) => row.cls === 'done').length
  const shown = base.filter((row) => TESTS[filters.chip](row, filters))
  return { rows: filters.showDone ? [...shown, ...base.filter((row) => row.cls === 'done')] : shown, counts }
}

export interface WhereNow { state: BoxState; title: string; detail: string; warn?: boolean; queuedAt?: string }
/** Where the part is now: what the boxes cannot show (machine, machinist, waiting time, the reason it is blocked). */
export function whereNow(row: SheetRow, codeOf: (machineId?: string) => string): WhereNow {
  const { job, now, cls } = row
  const who = job.quick ? 'Shared · whoever is free' : job.machinistName ?? 'No machinist'
  const at = (op: PlannedJob) => `OP ${op.index + 1} · ${op.machineId ? codeOf(op.machineId) : 'No machine'}`
  if (!now) return { state: 'finished', title: 'Route complete', detail: 'All operations finished' }
  if (cls === 'done') return { state: 'finished', title: 'Done here', detail: `Now ${at(now)}` }
  if (!job.machineId && !job.quick) return { state: 'blocked', title: 'Needs a machine', detail: `OP ${job.index + 1} · ${job.type}`, warn: true }
  if (cls === 'running') return { state: 'running', title: 'Running here', detail: who }
  if (cls === 'paused') return { state: 'paused', title: 'On hold here', detail: who }
  if (cls === 'blocked') return { state: 'blocked', title: job.blocker ?? 'Blocked', detail: now.key === job.key ? who : `${at(now)} · ${STATE_LABEL[boxState(now)]}`, warn: true }
  if (cls === 'ready') return { state: job.status === 'Stopped' ? 'stopped' : 'waiting', title: job.status === 'Stopped' ? 'Stopped here' : 'Waiting here', detail: who, ...(job.queuedAt ? { queuedAt: job.queuedAt } : {}) }
  return { state: boxState(now), title: at(now), detail: `${now.machinistName ?? 'No machinist'} · ${STATE_LABEL[boxState(now)]}` }
}

/** The tag over the first row: what the machine is doing. */
export function headTag(row: SheetRow | undefined, code: string): { tone: 'run' | 'pau' | 'nxt' | 'blk'; text: string } | undefined {
  if (!row) return undefined
  if (row.job.quick) return undefined
  if (!row.job.machineId) return row.cls === 'done' ? undefined : { tone: 'blk', text: 'Needs a machine' }
  if (row.cls === 'running') return { tone: 'run', text: `On ${code} now` }
  if (row.cls === 'paused') return { tone: 'pau', text: `On hold · ${code}` }
  if (row.cls === 'ready') return { tone: 'nxt', text: `Next · ${code} idle` }
  return undefined
}

/**
 * The server's move for a drop: `before` is the waiting job the moved one goes ahead of (null: the end of the queue).
 * `visible` is the shown rows' new order; filters may hide others, so the moved job is placed next to its new
 * visible neighbours in the whole queue. Undefined when the drop changes nothing.
 */
export function beforeKeyFor(moved: string, visible: string[], whole: SheetRow[]): string | null | undefined {
  const open = whole.filter((row) => row.cls !== 'done')
  const keys = open.map((row) => row.key), canMove = new Map(open.map((row) => [row.key, movable(row.job)]))
  const rest = keys.filter((key) => key !== moved), at = visible.indexOf(moved)
  let position = -1
  for (let index = at + 1; index < visible.length && position < 0; index++) position = rest.indexOf(visible[index])
  if (position < 0) for (let index = at - 1; index >= 0; index--) { const found = rest.indexOf(visible[index]); if (found >= 0) { position = found + 1; break } }
  if (position < 0) position = rest.length
  const before = rest.slice(position).find((key) => canMove.get(key)) ?? null
  const current = keys.slice(keys.indexOf(moved) + 1).find((key) => canMove.get(key)) ?? null
  return before === current ? undefined : before
}

/** A machine's open queue in plan order, for comparing a proposed sequence with the current one. */
export const queueOf = (view: MachinePlanView, machineId: string) => view.jobs.filter((job) => job.machineId === machineId && job.status !== 'Finished').sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || byPlan(a, b))

/** One operation as a sheet row, wherever it is planned (the drawer follows it to another machine). */
export function rowOf(view: MachinePlanView, key: string): SheetRow | undefined {
  const job = view.jobs.find((item) => item.key === key)
  if (!job) return undefined
  const route = routesOf(view.jobs).get(job.partId) ?? [job], now = nowOf(route)
  return { key, job, route, cls: rowClass(job), now, over: !!now && isActive(now) && !!now.overrun }
}

/** The most pieces an operation can have done short of the batch: what the operation before has passed on so far. */
export const pieceLimit = (job: PlannedJob) => job.readyPieces === undefined ? job.pieces - 1 : Math.min(job.pieces - 1, job.completedPieces + job.readyPieces)

/** A proposed sequence against the current one: the waiting queue after it, each job's planned start then and now. */
export function compareQueues(before: MachinePlanView, after: MachinePlanView, machineId: string, moved?: string) {
  const old = queueOf(before, machineId), next = queueOf(after, machineId)
  const waiting = next.filter((job) => !isActive(job)), oldWaiting = old.filter((job) => !isActive(job))
  const starts = new Map(old.map((job) => [job.key, job.startMinutes]))
  const lines = waiting.map((job, index) => {
    const was = starts.get(job.key)
    return { job, position: index + 1, start: job.startMinutes, delta: job.startMinutes !== undefined && was !== undefined ? job.startMinutes - was : undefined, moved: job.key === moved }
  })
  // Blocked work has no planned time; the queue then clears when the last planned job finishes.
  const clears = (view: MachinePlanView) => {
    const total = view.machines.find((machine) => machine.id === machineId)?.queueClearMinutes
    const finishes = queueOf(view, machineId).flatMap((job) => job.finishMinutes === undefined ? [] : [job.finishMinutes])
    return total ?? (finishes.length ? Math.max(...finishes) : undefined)
  }
  return { current: next.filter(isActive), lines, blocked: lines.some((line) => line.start === undefined), from: moved ? oldWaiting.findIndex((job) => job.key === moved) + 1 : 0, to: moved ? waiting.findIndex((job) => job.key === moved) + 1 : 0,
    clears: { before: clears(before), after: clears(after) } }
}

/** One piece of a Timeline row, in working minutes from now. */
export type TimelineSegment =
  | { kind: 'up'; start: number; end: number; state: BoxState; op: PlannedJob }
  | { kind: 'gap'; start: number; end: number }
  | { kind: 'arrive'; at: number }
  | { kind: 'slot'; start: number; end: number; state: BoxState }
  | { kind: 'blocked'; text: string }

/**
 * A row on the Timeline, from the server's plan: the operations before this one still to run, the moment a piece
 * reaches this machine, the wait until it starts here, and its slot on this machine.
 */
export function timelineOf(row: SheetRow): TimelineSegment[] {
  const { job, route, cls } = row
  if (cls === 'done') return []
  if (job.startMinutes === undefined || job.finishMinutes === undefined) return [{ kind: 'blocked', text: job.blocker ?? 'Not planned yet' }]
  const segments: TimelineSegment[] = []
  for (const op of route) if (op.index < job.index && op.status !== 'Finished' && op.startMinutes !== undefined && op.finishMinutes !== undefined)
    segments.push({ kind: 'up', start: op.startMinutes, end: op.finishMinutes, state: boxState(op), op })
  if (!isActive(job)) {
    const arrive = Math.min(job.arriveMinutes ?? 0, job.startMinutes)
    if (job.startMinutes > arrive) segments.push({ kind: 'gap', start: arrive, end: job.startMinutes })
    if (cls === 'upstream') segments.push({ kind: 'arrive', at: arrive })
  }
  segments.push({ kind: 'slot', start: job.startMinutes, end: job.finishMinutes, state: boxState(job) })
  return segments
}

/** The machine's own schedule: one block per planned open job, in plan order. */
export const laneOf = (view: MachinePlanView, machineId: string) => queueOf(view, machineId)
  .flatMap((job) => job.startMinutes === undefined || job.finishMinutes === undefined ? [] : [{ key: job.key, partNo: job.partNo, partName: job.partName, start: job.startMinutes, end: job.finishMinutes, state: boxState(job) }])
