import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { autoStartReady, withinWorkShift } from './auto-machine-work.js'
import { DEFAULT_CALENDAR, machinePlan, recordedSeconds } from './machine-plan.js'
import type { OperationStep } from './operation-plan.js'
import { withoutPartWork } from './part-work.js'
import { liveLots } from './quality.js'
import { usedStepIds, type MachineJobRecord, type MaterialFlow, type PartRecord, type WorkflowState } from './state.js'

/**
 * planning: the order's operations, queued machine jobs and job order; recorded work blocks it.
 * history: as planning, and parts whose raw material is Received also lose their shop-floor work in any state (running
 * included), its work log, their operation history and the machine time it counted.
 */
export type ClearScope = 'planning' | 'history'

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }

const stepsOf = (part: PartRecord): OperationStep[] => Array.isArray(part.ppc.operations) ? part.ppc.operations as OperationStep[] : []
const partOf = (key: string) => key.split('/')[0]
const received = (part: PartRecord) => (part.ppc.material as MaterialFlow | undefined)?.status === 'Received'
const active = (work: MachineJobRecord) => work.status === 'Running' || work.status === 'Paused'
/** Work a machinist started or recorded: pieces, time and who did it are shop-floor facts, never planning. */
const worked = (work: MachineJobRecord) => work.status !== 'Queued' || work.completedPieces > 0 || work.actualSeconds > 0

/**
 * History lines about operations: PPC's operations and machines (sheet columns and assignments), shop-floor work
 * (`OP 2 machine work`, `OP 1 quick job`, a finished quick job such as `OP 3 Deburring`), shift-end holds, work a
 * drawing revision took off the machines, and an earlier planning clear.
 */
const OPERATION_FIELD = /^(OP \d+ .+|Operation \d+ (machine|operation|hr\/part)|Operation planning|Machine work)$/

/** Same content, whatever the key order. */
const stable = (value: unknown): string => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)

/** Stored values are JSON text in most entries and objects in a few. */
const read = (value: unknown) => { if (typeof value !== 'string') return value; try { return JSON.parse(value) } catch { return value } }

/** A stored planning snapshot ("ppc") without its operations, stored the way it was. */
function withoutOperations(value: unknown): unknown {
  const parsed = read(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('operations' in parsed)) return value
  const { operations: _operations, ...rest } = parsed as Record<string, unknown>
  return typeof value === 'string' ? JSON.stringify(rest) : rest
}

/**
 * One history entry's changes without its operation lines. A planning snapshot keeps its route, material and vendor
 * terms; it goes when the operations were all it changed. `touched` says whether anything was taken out.
 */
export function operationFreeChanges(changes: unknown): { changes: unknown; touched: boolean } {
  if (!Array.isArray(changes)) return { changes, touched: false }
  let touched = false
  const kept = changes.flatMap((change: { field?: unknown; before?: unknown; after?: unknown } | null) => {
    const field = String(change?.field ?? '')
    if (OPERATION_FIELD.test(field)) { touched = true; return [] }
    if (field !== 'ppc' || !change) return [change]
    const before = withoutOperations(change.before), after = withoutOperations(change.after)
    if (before === change.before && after === change.after) return [change]
    touched = true
    return stable(read(before)) === stable(read(after)) ? [] : [{ ...change, before, after }]
  })
  return { changes: kept, touched }
}
const hasOperationLines = (changes: unknown) => operationFreeChanges(changes).touched

/**
 * One order's Operation planning: each part's operations, the machine each one is on, PPC's queue order and the
 * machines' job order. Only parts that have any of it are listed; with history, also received parts that still have
 * a work log or operation history.
 */
export function inspectOperationPlan(state: WorkflowState, orderCode: string, scope: ClearScope = 'planning') {
  const order = state.machines.find((machine) => machine.code === orderCode)
  if (!order) throw new DomainError('not_found', `Order ${orderCode} does not exist. Orders: ${state.machines.map((machine) => machine.code).join(', ') || 'none'}.`)
  const machineCodes = new Map((state.shopMachines ?? []).map((machine) => [machine.id, machine.code]))
  const queue = state.operationQueues?.[orderCode]?.items ?? []
  const own = state.parts.filter((part) => part.machineCode === orderCode)
  // Parts whose history goes: the history table is cleaned for each of them, listed here or not.
  const wipeIds = scope === 'history' ? own.filter(received).map((part) => part.id) : []
  const parts = own.flatMap((part) => {
    const prefix = `${part.id}/`
    const jobs = Object.entries(state.machineJobs ?? {}).filter(([key]) => key.startsWith(prefix)).map(([, work]) => work)
    const queued = queue.some((item) => item.partId === part.id)
    const ordered = Object.values(state.machinePriorities ?? {}).some((entry) => entry.edges.some((edge) => edge.before.startsWith(prefix) || edge.after.startsWith(prefix)))
    const steps = stepsOf(part)
    const wipe = wipeIds.includes(part.id)
    const workLog = wipe ? (state.machineWorkEvents ?? []).filter((event) => partOf(event.key) === part.id).length : 0
    const history = wipe ? state.audit.filter((event) => event.partId === part.id && hasOperationLines(event.changes)).length : 0
    if (!steps.length && !jobs.length && !queued && !ordered && !workLog && !history) return []
    return [{
      part, steps, jobs: jobs.length, wipe, received: received(part), workLog, history,
      // Pieces this machining handed to Quality: the part's next hand-over waits for them.
      inQuality: liveLots(part).some((lot) => lot.source === 'In-house machining'),
      machines: [...new Set(jobs.flatMap((work) => work.machineId ? [machineCodes.get(work.machineId) ?? work.machineId] : []))],
      running: jobs.filter((work) => work.status === 'Running').length,
      active: jobs.filter(active).length,
      worked: jobs.filter(worked).length,
    }]
  })
  return { order, scope, wipeIds, parts }
}
export type OperationPlanInspection = ReturnType<typeof inspectOperationPlan>

const names = (parts: OperationPlanInspection['parts']) => `${parts.slice(0, 5).map((item) => item.part.partNo).join(', ')}${parts.length > 5 ? ` and ${parts.length - 5} more` : ''}`

/**
 * Planning clears keep every shop-floor fact (running, paused, stopped or finished work, recorded pieces or time,
 * pieces handed to Quality), so the shop floor, Quality, Assembly and machine totals stay in step. With history,
 * received parts give up those facts, running work included (its uncounted time never reached the machines, and a
 * stale shop-floor screen is told the operation is no longer in the plan); Quality keeps its lots.
 */
export function assertOperationPlanClearAllowed(inspection: OperationPlanInspection) {
  const busy = inspection.parts.filter((item) => !item.wipe && item.active)
  if (busy.length) throw new DomainError('conflict', `Machine work is running or paused on ${names(busy)}. No data changed. The shop floor stops or finishes it first.`)
  const done = inspection.parts.filter((item) => !item.wipe && (item.worked || item.inQuality))
  if (!done.length) return
  const facts = `Machine work was already recorded on ${names(done)}${done.some((item) => item.inQuality) ? ' (pieces are with Quality)' : ''}. No data changed.`
  if (inspection.scope === 'history') throw new DomainError('conflict', `${facts} Its raw material is not marked Received, so its shop-floor work is kept; PPC changes it in Operation planning.`)
  throw new DomainError('conflict', `${facts} Only operation planning without shop-floor work can be cleared; PPC changes the rest in Operation planning, or rerun with --with-history to remove the work and history of received parts.`)
}

/**
 * Time the shop floor counted on each machine for the jobs of these parts: each work event on the machine it ran on
 * (undone events were already taken back), and the rest of each job's time on the job's machine.
 */
function removedSeconds(state: WorkflowState, partIds: Set<string>) {
  const totals = new Map<string, number>()
  const add = (machineId: string | undefined, seconds: number) => { if (machineId && seconds > 0) totals.set(machineId, (totals.get(machineId) ?? 0) + seconds) }
  for (const [key, work] of Object.entries(state.machineJobs ?? {})) {
    if (!partIds.has(partOf(key))) continue
    let left = Math.max(0, work.actualSeconds)
    for (const event of state.machineWorkEvents ?? []) {
      if (event.key !== key || event.undoneAt || event.action === 'Undo') continue
      const seconds = Math.min(left, Math.max(0, event.elapsedSeconds ?? 0))
      add(event.machineId, seconds)
      left -= seconds
    }
    add(work.machineId, left)
  }
  return totals
}

/**
 * Empties the order's Operation planning (after assertOperationPlanClearAllowed): the parts stay In-house with no
 * operations; their machine jobs, queue places and machine job order go; their operation ids are retired so new
 * operations never take on old ids; each part's revision moves on so a page opened before refuses to save the old
 * plan back. A planning clear leaves one history line and keeps machine totals and the work log. With history, received
 * parts also lose their work log and operation history (no line is added), and their jobs' time comes off the machines;
 * purgeOperationHistoryRows does the same in the history table. Quality lots, receiving and the part itself stay.
 */
export function clearOperationPlan(state: WorkflowState, inspection: OperationPlanInspection, actor: string, reason: string, at = new Date().toISOString()): WorkflowState {
  const wiped = new Set(inspection.parts.filter((item) => item.wipe).map((item) => item.part.id))
  // Read before the jobs go: machines without a stored total count it from their jobs.
  const recorded = recordedSeconds(state), removed = removedSeconds(state, wiped)
  let next: WorkflowState = { ...state, shopMachines: (state.shopMachines ?? []).map((machine) => ({ ...machine,
    workedSeconds: Math.max(0, (recorded.get(machine.id) ?? 0) - (removed.get(machine.id) ?? 0)) })) }
  const events: Record<string, unknown>[] = []
  for (const { part, steps } of inspection.parts) {
    const retired = [...new Set([...usedStepIds(next, part), ...steps.flatMap((step) => step.id ? [step.id] : [])])]
    next = { ...next, ...withoutPartWork(next, part) }
    next = { ...next, parts: next.parts.map((item) => item.id === part.id
      ? { ...item, revision: (item.revision ?? 0) + 1, ppc: { ...item.ppc, operations: [] }, ...(retired.length ? { retiredStepIds: retired } : {}) }
      : item) }
    if (wiped.has(part.id)) continue
    const before = steps.map((step, index) => `OP${index + 1} ${step.type}${step.hoursPerPiece ? ` ${step.hoursPerPiece}` : ''}`).join(' · ') || 'Machine jobs only'
    events.push({ id: randomUUID(), partId: part.id, actor, role: 'Admin', at, reason, changes: [{ field: 'Operation planning', before, after: 'Cleared' }] })
  }
  const queue = next.operationQueues?.[inspection.order.code]
  if (queue) next = { ...next, operationQueues: { ...next.operationQueues, [inspection.order.code]: { ...queue, revision: queue.revision + 1 } } }
  if (!wiped.size) return { ...next, audit: [...events, ...state.audit] }
  const audit = state.audit.flatMap((event) => {
    if (typeof event.partId !== 'string' || !wiped.has(event.partId)) return [event]
    const cleaned = operationFreeChanges(event.changes)
    if (!cleaned.touched) return [event]
    return Array.isArray(cleaned.changes) && cleaned.changes.length ? [{ ...event, changes: cleaned.changes }] : []
  })
  return { ...next, machineWorkEvents: (next.machineWorkEvents ?? []).filter((event) => !wiped.has(partOf(event.key))), audit: [...events, ...audit] }
}

/** Entries of the history table (every history entry is copied there; shop-floor work is written only there) that hold operation lines. */
export async function operationHistoryRows(db: Db, partIds: string[]) {
  if (!partIds.length) return []
  const { rows } = await db.query('select id, changes from workflow_events where part_id = any($1::text[])', [partIds])
  return (rows as { id: string; changes: unknown }[]).flatMap((row) => {
    const cleaned = operationFreeChanges(row.changes)
    if (!cleaned.touched) return []
    return [{ id: row.id, changes: Array.isArray(cleaned.changes) && cleaned.changes.length ? cleaned.changes : undefined }]
  })
}

/** Takes the operation lines out of the history table: an entry with nothing else goes. Run in the clear's transaction. */
export async function purgeOperationHistoryRows(db: Db, partIds: string[]) {
  let deleted = 0, shortened = 0
  for (const row of await operationHistoryRows(db, partIds)) {
    if (row.changes) { await db.query('update workflow_events set changes = $2::jsonb where id = $1', [row.id, JSON.stringify(row.changes)]); shortened++ }
    else { await db.query('delete from workflow_events where id = $1', [row.id]); deleted++ }
  }
  return { deleted, shortened }
}

/** Answers every query with no rows: the auto-start below runs as a dry run and writes nothing. */
const dryRun = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as pg.PoolClient

/**
 * Other parts' jobs the app starts by itself once the clear frees their machines (during the shift, every save starts
 * ready work, and a stopped job no longer holds its machine once it is gone), as it would after a finish. Jobs due to
 * start anyway are left out. Outside the shift nothing starts now: `shiftOpen` says so.
 */
export async function startsAfterClear(state: WorkflowState, version: number, inspection: OperationPlanInspection, now = new Date()) {
  const shiftOpen = withinWorkShift(state.shopCalendar ?? DEFAULT_CALENDAR, now)
  if (!shiftOpen || !inspection.parts.length) return { shiftOpen, jobs: [] }
  const startedIn = async (from: WorkflowState) => {
    const { state: after } = await autoStartReady(from, version + 1, dryRun, now)
    return Object.entries(after.machineJobs ?? {}).filter(([key, work]) => work.status === 'Running' && from.machineJobs?.[key]?.status !== 'Running').map(([key]) => key)
  }
  const anyway = new Set(await startedIn(state))
  const cleared = clearOperationPlan(state, inspection, 'Dry run', 'Dry run', now.toISOString())
  const plan = machinePlan(cleared, version + 1, now), codes = new Map(plan.machines.map((machine) => [machine.id, machine.code]))
  return { shiftOpen, jobs: (await startedIn(cleared)).filter((key) => !anyway.has(key)).flatMap((key) => {
    const job = plan.jobs.find((item) => item.key === key)
    return job ? [{ key, partNo: job.partNo, orderCode: job.orderCode, op: job.index + 1, machine: codes.get(job.machineId ?? '') ?? 'its machine' }] : []
  }) }
}
