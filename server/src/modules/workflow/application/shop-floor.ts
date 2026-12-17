import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { DEFAULT_CALENDAR, machinePlan, RECENT_WORK_EVENTS, recordedSeconds, type WorkCalendar } from './machine-plan.js'
import { handToQuality, type WorkActor } from './machine-work.js'
import { isQuickType } from './operation-plan.js'
import { withinWorkShift } from './auto-machine-work.js'
import { readState, withLockedState, type MachineJobRecord, type MachineWorkEvent, type WorkflowState } from './state.js'

export const CALL_REASONS = ['Machine breakdown', 'Material missing', 'Drawing question', 'Quality issue'] as const
const URGENT_CALLS: readonly string[] = ['Machine breakdown', 'Quality issue']
export const SHIFT_END = 'Shift end'
/** How long after an action the shop floor can still undo it. */
export const UNDO_SECONDS = 20
/** History entries written by the app itself, such as the shift-end hold. */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'
const IST_OFFSET = 330 * 60_000
/** Blockers that only matter to the plan's timing: they never stop the floor from recording work that was done. */
const PLANNING_ONLY: readonly string[] = ['Enter time per part', 'Priority order conflicts with another operation']

const historyInsert = 'insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)'
const partOf = (key: string) => key.split('/')[0]

/** An active machinist on the floor, or a refusal the screen can show. */
export function floorPerson(state: WorkflowState, machinistId: string) {
  const person = (state.machinists ?? []).find((item) => item.id === machinistId && !item.removedAt)
  if (!person) throw new DomainError('invalid', 'Choose a machinist from the list.')
  return person
}

/** A free worker takes a ready quick job on its physical machine. */
export async function takeQuickJob(state: WorkflowState, version: number, client: pg.PoolClient,
  input: { key: string; machinistId: string; expectedStatus: MachineJobRecord['status']; actor: WorkActor }, now = new Date()) {
  const view = machinePlan(state, version, now)
  const job = view.jobs.find((item) => item.key === input.key)
  if (!job?.quick) throw new DomainError('not_found', 'This quick job is no longer available.')
  if (!withinWorkShift(state.shopCalendar ?? DEFAULT_CALENDAR, now)) throw new DomainError('conflict', 'The machine shift is closed. Take this job when the shift opens.')
  const shiftResume = job.status === 'Paused' && state.machineJobs?.[job.key]?.holdReason === SHIFT_END
  if (job.status !== input.expectedStatus || job.status !== 'Queued' && !shiftResume) throw new DomainError('conflict', 'This quick job has changed. Refresh the screen.')
  const person = floorPerson(state, input.machinistId)
  if (view.jobs.some((item) => item.key !== job.key && (item.status === 'Running' || item.status === 'Paused' && item.holdReason !== SHIFT_END)
    && (item.machinistId === person.id || item.takenBy === person.id)))
    throw new DomainError('conflict', `${person.name} already has work in progress. Choose a free worker.`)
  if (!job.machineId || job.blocker || job.startMinutes !== 0 || job.arriveMinutes)
    throw new DomainError('conflict', job.blocker ?? 'This quick job is not ready on its machine yet.')
  const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
  if (previous && previous.status !== 'Finished') throw new DomainError('conflict', 'The preceding operation must finish first.')
  if (view.jobs.some((item) => item.key !== job.key && item.machineId === job.machineId && (item.status === 'Running' || item.status === 'Paused')))
    throw new DomainError('conflict', 'This machine already has work in progress.')
  const at = now.toISOString(), old = state.machineJobs?.[job.key]
  const record: MachineJobRecord = { ...old, machineId: job.machineId, status: 'Running', completedPieces: old?.completedPieces ?? 0,
    actualSeconds: old?.actualSeconds ?? 0, startedAt: at, takenBy: person.id, holdReason: undefined,
    workedBy: [...new Set([...(old?.workedBy ?? []), person.id])], updatedAt: at, updatedBy: input.actor.name }
  const event: MachineWorkEvent = { id: randomUUID(), key: job.key, action: 'Take', at, actorId: input.actor.userId, actor: input.actor.name,
    machineId: job.machineId, completedPieces: record.completedPieces, machinistId: person.id, before: old ?? null }
  await client.query(historyInsert, [event.id, job.partId, input.actor.userId, input.actor.name, input.actor.role, '', JSON.stringify([
    { field: `OP ${job.index + 1} quick job`, before: shiftResume ? 'Shift end' : 'Waiting', after: `Taken by ${person.name}` }]), at])
  return { state: { ...state, machineJobs: { ...state.machineJobs, [job.key]: record }, machineWorkEvents: [event, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS) },
    result: { eventId: event.id, undoable: true } }
}

/** Finish a running operation; the last operation hands the batch to Quality. */
export async function applyFloorDone(state: WorkflowState, version: number, client: pg.PoolClient,
  input: { key: string; machinistId: string; expectedStatus: MachineJobRecord['status']; actor: WorkActor }, now = new Date()) {
  const view = machinePlan(state, version, now)
  const job = view.jobs.find((item) => item.key === input.key)
  if (!job) throw new DomainError('not_found', 'This operation is no longer in the plan.')
  if (job.status === 'Finished') throw new DomainError('conflict', 'This operation is already done.')
  if (job.status !== input.expectedStatus) throw new DomainError('conflict', 'This part changed. The screen has been refreshed.')
  const person = floorPerson(state, input.machinistId)
  const code = job.machineId ? view.machines.find((machine) => machine.id === job.machineId)?.code ?? 'the machine' : job.type
  const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
  if (previous && previous.status !== 'Finished') throw new DomainError('conflict', `OP ${job.index} is not finished yet, so the part has not reached ${code}.`)
  if (job.blocker && !PLANNING_ONLY.includes(job.blocker))
    throw new DomainError('conflict', job.blocker === 'Order is on hold' ? 'The order is on hold, so its work cannot be marked done. PPC resumes it first.' : `${job.blocker}.`)
  if (job.status !== 'Running') throw new DomainError('conflict', 'This operation has not started. Wait for its timer to start.')
  if (!job.quick && job.machinistId !== person.id) throw new DomainError('conflict', `${code}'s machinist is now ${job.machinistName ?? 'someone else'}. The screen has been refreshed.`)
  const old = state.machineJobs?.[input.key]
  if (job.quick && old?.takenBy !== person.id) throw new DomainError('conflict', 'This quick job was taken by another worker. Refresh the screen.')
  const at = now.toISOString()
  const base = old!
  // Work PPC started in an emergency keeps the time it ran.
  const elapsed = base.status === 'Running' && base.startedAt ? Math.max(0, Math.round((now.getTime() - Date.parse(base.startedAt)) / 1000)) : 0
  const actualSeconds = base.actualSeconds + elapsed
  const workedBy = (base.workedBy ?? []).includes(person.id) ? base.workedBy : [...base.workedBy ?? [], person.id]
  const record: MachineJobRecord = { ...base, ...(workedBy?.length ? { workedBy } : {}), status: 'Finished', completedPieces: job.pieces, actualSeconds, progressAtSeconds: actualSeconds,
    startedAt: undefined, holdReason: undefined, doneBy: person.id, updatedAt: at, updatedBy: input.actor.name }
  const recorded = recordedSeconds(state)
  const shopMachines = elapsed ? (state.shopMachines ?? []).map((machine) => machine.id === job.machineId
    ? { ...machine, workedSeconds: (machine.workedSeconds ?? recorded.get(machine.id) ?? 0) + elapsed } : machine) : state.shopMachines
  const handsOver = job.index === job.steps - 1
  const parts = handsOver ? await handToQuality(state, client, job, person.name, now) : state.parts
  const event: MachineWorkEvent = { id: randomUUID(), key: input.key, action: 'Done', at, actorId: input.actor.userId, actor: input.actor.name, machineId: job.machineId ?? '',
    completedPieces: job.pieces, ...(elapsed ? { elapsedSeconds: elapsed } : {}), machinistId: person.id, ...(handsOver ? {} : { before: old ?? null }) }
  const before = 'Running'
  await client.query(historyInsert, [event.id, job.partId, input.actor.userId, input.actor.name, input.actor.role, '', JSON.stringify([{ field: `OP ${job.index + 1} ${job.quick ? job.type : 'machine work'}`,
    before, after: `Done by ${person.name} · ${code} · ${job.pieces}/${job.pieces} pcs${handsOver ? ' · sent to Quality' : ''}` }]), at])
  const next = { ...state, parts, shopMachines, machineJobs: { ...state.machineJobs, [input.key]: record }, machineWorkEvents: [event, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS) }
  return { state: next, result: { revision: version + 1, eventId: event.id, undoable: !handsOver } }
}

/**
 * Takes back the screen's own last action within a few seconds, as long as nothing else happened since: the job's
 * record goes back to what it was, and machine time counted by it is taken off again.
 */
export async function undoWorkEvent(state: WorkflowState, version: number, client: pg.PoolClient, input: { eventId: string; actor: WorkActor }, now = new Date()) {
  const events = state.machineWorkEvents ?? []
  const index = events.findIndex((item) => item.id === input.eventId)
  const event = events[index]
  if (!event) throw new DomainError('not_found', 'There is nothing to undo.')
  if (event.actorId !== input.actor.userId) throw new DomainError('forbidden', 'Only the screen that did this can undo it.')
  if (event.undoneAt) throw new DomainError('conflict', 'This was already undone.')
  if (event.before === undefined) throw new DomainError('conflict', 'This cannot be undone here: the batch already went to Quality. Ask PPC to correct it.')
  if (now.getTime() - Date.parse(event.at) > UNDO_SECONDS * 1000) throw new DomainError('conflict', 'It is too late to undo this. Ask PPC to correct it.')
  if (events.slice(0, index).some((item) => item.action !== 'Undo' && !item.undoneAt) || state.machineJobs?.[event.key]?.updatedAt !== event.at)
    throw new DomainError('conflict', 'Something changed after this, so it cannot be undone. Ask PPC to correct it.')
  const machineJobs = { ...state.machineJobs }
  if (event.before) machineJobs[event.key] = event.before
  else delete machineJobs[event.key]
  const recorded = recordedSeconds(state)
  const shopMachines = event.elapsedSeconds ? (state.shopMachines ?? []).map((machine) => machine.id === event.machineId
    ? { ...machine, workedSeconds: Math.max(0, (machine.workedSeconds ?? recorded.get(machine.id) ?? 0) - event.elapsedSeconds!) } : machine) : state.shopMachines
  const at = now.toISOString()
  const undo: MachineWorkEvent = { id: randomUUID(), key: event.key, action: 'Undo', at, actorId: input.actor.userId, actor: input.actor.name, machineId: event.machineId,
    completedPieces: event.before?.completedPieces ?? 0, reason: `Undid ${event.action}` }
  const job = machinePlan(state, version, now).jobs.find((item) => item.key === event.key)
  await client.query(historyInsert, [undo.id, partOf(event.key), input.actor.userId, input.actor.name, input.actor.role, '', JSON.stringify([{ field: `OP ${(job?.index ?? 0) + 1} machine work`, before: event.action, after: 'Undone on the shop-floor screen' }]), at])
  const next = { ...state, shopMachines, machineJobs, machineWorkEvents: [undo, ...events.map((item) => item.id === event.id ? { ...item, undoneAt: at } : item)].slice(0, RECENT_WORK_EVENTS) }
  return { state: next, result: { revision: version + 1 } }
}

/** The latest end of a shift at or before `now`, on a working day (India time). */
export function lastShiftEnd(calendar: WorkCalendar, now: Date): Date | undefined {
  const match = /^(\d\d):(\d\d)$/.exec(calendar.end)
  if (!match) return undefined
  const close = Number(match[1]) * 60 + Number(match[2]), local = new Date(now.getTime() + IST_OFFSET)
  for (let back = 0; back < 8; back++) {
    const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - back)
    if (!calendar.days.includes(new Date(day).getUTCDay())) continue
    const end = new Date(day + close * 60_000 - IST_OFFSET)
    if (end.getTime() <= now.getTime()) return end
  }
  return undefined
}

/**
 * Work still running when the shift ended goes on hold, its time counted up to the end of the shift and not beyond.
 * A manual start outside the calendar contributes zero off-shift time.
 */
export function holdAtShiftEnd(state: WorkflowState, now = new Date()) {
  const end = lastShiftEnd(state.shopCalendar ?? DEFAULT_CALENDAR, now)
  if (!end) return undefined
  const calendar = state.shopCalendar ?? DEFAULT_CALENDAR
  const running = Object.entries(state.machineJobs ?? {}).filter(([, work]) => work.status === 'Running' && work.startedAt
    && (Date.parse(work.startedAt) < end.getTime() || !withinWorkShift(calendar, new Date(work.startedAt))))
  if (!running.length) return undefined
  const at = now.toISOString(), machineJobs = { ...state.machineJobs }, worked = new Map<string, number>(), events: MachineWorkEvent[] = []
  for (const [key, work] of running) {
    const elapsed = Math.max(0, Math.round((end.getTime() - Date.parse(work.startedAt!)) / 1000))
    machineJobs[key] = { ...work, status: 'Paused', startedAt: undefined, actualSeconds: work.actualSeconds + elapsed, holdReason: SHIFT_END, updatedAt: at, updatedBy: SHIFT_END }
    if (work.machineId) worked.set(work.machineId, (worked.get(work.machineId) ?? 0) + elapsed)
    events.push({ id: randomUUID(), key, action: 'Pause', at, actorId: SYSTEM_ACTOR_ID, actor: SHIFT_END, machineId: work.machineId ?? '', completedPieces: work.completedPieces, elapsedSeconds: elapsed, reason: SHIFT_END })
  }
  const recorded = recordedSeconds(state)
  const shopMachines = (state.shopMachines ?? []).map((machine) => ({ ...machine, workedSeconds: (machine.workedSeconds ?? recorded.get(machine.id) ?? 0) + (worked.get(machine.id) ?? 0) }))
  return { state: { ...state, shopMachines, machineJobs, machineWorkEvents: [...events, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS) }, events, end }
}

/** Puts running work on hold once the shift has ended (the server runs this every minute). Returns how many jobs it held. */
export async function runShiftEndHold(pool: pg.Pool, now = new Date()) {
  if (!holdAtShiftEnd((await readState(pool)).state, now)) return 0
  return withLockedState(pool, async (state, _version, client) => {
    const applied = holdAtShiftEnd(state, now)
    if (!applied) return { state, result: 0 }
    for (const event of applied.events)
      await client.query(historyInsert, [event.id, partOf(event.key), SYSTEM_ACTOR_ID, SHIFT_END, 'Shop floor', SHIFT_END, JSON.stringify([{ field: 'Machine work', before: 'Running', after: `On hold · ${SHIFT_END}` }]), event.at])
    return { state: applied.state, result: applied.events.length }
  })
}

/**
 * What the shop-floor screen shows: every machine with its machinist, the work of every part still in production with
 * its whole route (so the screen knows where a part is and where it goes next), and everyone who can be picked as
 * having done a quick job or calling PPC.
 */
export function shopFloorView(state: WorkflowState, version: number, now = new Date()) {
  const plan = machinePlan(state, version, now)
  const open = new Set(plan.jobs.filter((job) => job.status !== 'Finished').map((job) => job.partId))
  const people = (state.machinists ?? []).filter((person) => !person.removedAt).map((person) => ({ id: person.id, code: person.code, name: person.name }))
  return { revision: version, asOf: plan.asOf, people,
    machines: plan.machines.map((machine) => ({ id: machine.id, code: machine.code, type: machine.type, status: machine.status, quick: isQuickType(machine.type),
      ...(machine.machinistId ? { machinistId: machine.machinistId, machinistName: machine.machinistName } : {}) })),
    jobs: plan.jobs.filter((job) => open.has(job.partId)), callReasons: CALL_REASONS }
}
export type ShopFloorView = ReturnType<typeof shopFloorView>

/** A call from the floor: an alert on PPC's screen, saying where the caller works. */
export function floorNotice(reason: string, person: string, where: string): Notice {
  return { role: 'ppc', kind: 'update', type: 'floor-call', severity: URGENT_CALLS.includes(reason) ? 'danger' : 'warning', link: '/ppc/machines', title: `${person} needs PPC · ${reason}`, body: `${where}. Sent from the shop-floor screen.` }
}
