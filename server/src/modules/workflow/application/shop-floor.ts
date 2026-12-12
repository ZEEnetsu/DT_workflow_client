import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import type { Notice } from '../../notifications/domain/notice.js'
import { DEFAULT_CALENDAR, machinePlan, RECENT_WORK_EVENTS, recordedSeconds, type PlannedJob, type WorkCalendar } from './machine-plan.js'
import { handToQuality, type WorkActor } from './machine-work.js'
import { isQuickType } from './operation-plan.js'
import { readState, withLockedState, type MachineJobRecord, type MachineWorkEvent, type WorkflowState } from './state.js'

/** Why a machine goes on hold, as the shop-floor screen offers them. */
export const HOLD_REASONS = ['Break', 'Tool change', 'Setting', 'Material', 'Machine fault', 'Waiting for QC', 'Drawing question', 'Other'] as const
/** Hold reasons that also call PPC. */
export const ALERT_HOLD_REASONS: readonly string[] = ['Machine fault', 'Drawing question']
export const CALL_REASONS = ['Machine breakdown', 'Material missing', 'Drawing question', 'Quality issue'] as const
const URGENT_CALLS: readonly string[] = ['Machine breakdown', 'Quality issue']
export const SHIFT_END = 'Shift end'
/** How long after an action the shop floor can still undo it. */
export const UNDO_SECONDS = 20
/** History entries written by the app itself, such as the shift-end hold. */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'
const IST_OFFSET = 330 * 60_000

const historyInsert = 'insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)'
const partOf = (key: string) => key.split('/')[0]

/** An active machinist on the floor, or a refusal the screen can show. */
export function floorPerson(state: WorkflowState, machinistId: string) {
  const person = (state.machinists ?? []).find((item) => item.id === machinistId && !item.removedAt)
  if (!person) throw new DomainError('invalid', 'Choose a machinist from the list.')
  return person
}

/**
 * A quick machine's job from the shop floor: someone takes it (so nobody doubles up), leaves it, or marks it done.
 * Done needs who did it, and the batch must have reached it: the operation before is finished. The last operation
 * hands the batch to Quality, which cannot be undone from the screen.
 */
export async function applyQuickAction(state: WorkflowState, version: number, client: pg.PoolClient,
  input: { key: string; action: 'Take' | 'Leave' | 'Done'; machinistId: string; actor: WorkActor }, now = new Date()) {
  const view = machinePlan(state, version, now)
  const job = view.jobs.find((item) => item.key === input.key)
  if (!job) throw new DomainError('not_found', 'This operation is no longer in the plan.')
  if (!job.quick) throw new DomainError('invalid', 'Only quick jobs are taken or marked done here.')
  if (job.status === 'Finished') throw new DomainError('conflict', 'This quick job is already done.')
  const person = floorPerson(state, input.machinistId)
  const old = state.machineJobs?.[input.key]
  const at = now.toISOString()
  const base: MachineJobRecord = old ?? { ...(job.machineId ? { machineId: job.machineId } : {}), status: 'Queued', completedPieces: 0, actualSeconds: 0 }
  const { claimedBy: _claimedBy, claimedAt: _claimedAt, ...unclaimed } = base
  let record: MachineJobRecord, change: string, parts = state.parts, handsOver = false
  if (input.action === 'Take') {
    if (job.claimedBy && job.claimedBy !== person.id) throw new DomainError('conflict', `${job.claimedByName ?? 'Someone'} is already on it.`)
    record = { ...base, claimedBy: person.id, claimedAt: at, updatedAt: at, updatedBy: input.actor.name }
    change = `Taken by ${person.name}`
  } else if (input.action === 'Leave') {
    if (!job.claimedBy) throw new DomainError('conflict', 'Nobody is on this job.')
    record = { ...unclaimed, updatedAt: at, updatedBy: input.actor.name }
    change = `Left by ${job.claimedByName ?? person.name}`
  } else {
    if (job.blocker === 'Order is on hold') throw new DomainError('conflict', 'The order is on hold, so this job cannot be marked done yet.')
    const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
    if (previous && previous.status !== 'Finished') throw new DomainError('conflict', `OP ${job.index} is not finished yet, so the batch has not reached ${job.type}.`)
    handsOver = job.index === job.steps - 1
    if (handsOver) parts = await handToQuality(state, client, job, person.name, now)
    const claimed = old?.claimedAt ? Math.max(0, Math.round((now.getTime() - Date.parse(old.claimedAt)) / 1000)) : 0
    record = { ...unclaimed, status: 'Finished', completedPieces: job.pieces, actualSeconds: base.actualSeconds + claimed, doneBy: person.id, updatedAt: at, updatedBy: input.actor.name }
    change = `Done by ${person.name} · ${job.pieces} pcs${handsOver ? ' · sent to Quality' : ''}`
  }
  const event: MachineWorkEvent = { id: randomUUID(), key: input.key, action: input.action, at, actorId: input.actor.userId, actor: input.actor.name, machineId: job.machineId ?? '',
    completedPieces: record.completedPieces, machinistId: person.id, ...(handsOver ? {} : { before: old ?? null }) }
  await client.query(historyInsert, [event.id, job.partId, input.actor.userId, input.actor.name, input.actor.role, '', JSON.stringify([{ field: `OP ${job.index + 1} ${job.type}`, before: job.claimedBy ? `Taken by ${job.claimedByName}` : 'Waiting', after: change }]), at])
  const next = { ...state, parts, machineJobs: { ...state.machineJobs, [input.key]: record }, machineWorkEvents: [event, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS) }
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
 * Undefined when nothing ran past the end of the last shift.
 */
export function holdAtShiftEnd(state: WorkflowState, now = new Date()) {
  const end = lastShiftEnd(state.shopCalendar ?? DEFAULT_CALENDAR, now)
  if (!end) return undefined
  const running = Object.entries(state.machineJobs ?? {}).filter(([, work]) => work.status === 'Running' && work.startedAt && Date.parse(work.startedAt) < end.getTime())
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

const VERB: Record<MachineWorkEvent['action'], string> = { Start: 'started', Pause: 'put on hold', Resume: 'resumed', Record: 'recorded pieces on', Stop: 'stopped', Finish: 'finished',
  Take: 'took', Leave: 'left', Done: 'finished', Undo: 'undid' }

/**
 * What the shop-floor screen shows: every active machinist (planned-machine people first), the work of every part still
 * in production with its whole route, and the latest actions on the floor.
 */
export function shopFloorView(state: WorkflowState, version: number, now = new Date()) {
  const plan = machinePlan(state, version, now)
  const open = new Set(plan.jobs.filter((job) => job.status !== 'Finished').map((job) => job.partId))
  const byKey = new Map(plan.jobs.map((job) => [job.key, job]))
  const people = (state.machinists ?? []).filter((person) => !person.removedAt)
    .map((person) => ({ id: person.id, code: person.code, name: person.name, planned: person.skills.some((skill) => !isQuickType(skill)) }))
  const names = new Map((state.machinists ?? []).map((person) => [person.id, person.name]))
  const codes = new Map((state.shopMachines ?? []).map((machine) => [machine.id, machine.code]))
  const feed = (state.machineWorkEvents ?? []).filter((event) => event.action !== 'Undo' && !event.undoneAt).slice(0, 8).map((event) => {
    const job: PlannedJob | undefined = byKey.get(event.key)
    const who = event.machinistId ? names.get(event.machinistId) ?? event.actor : event.actor
    const what = `${VERB[event.action]} ${job ? `${job.partNo} OP ${job.index + 1}` : 'a job'}${job?.quick ? ` · ${job.type}` : codes.get(event.machineId) ? ` on ${codes.get(event.machineId)}` : ''}${event.reason ? ` · ${event.reason}` : ''}`
    return { at: event.at, who, what }
  })
  return { revision: version, asOf: plan.asOf, calendar: plan.calendar, people,
    machines: plan.machines.map((machine) => ({ id: machine.id, code: machine.code, type: machine.type, status: machine.status, quick: isQuickType(machine.type) })),
    jobs: plan.jobs.filter((job) => open.has(job.partId)), feed, holdReasons: HOLD_REASONS, callReasons: CALL_REASONS }
}
export type ShopFloorView = ReturnType<typeof shopFloorView>

/** A call from the floor, or a hold that needs PPC: an alert on PPC's screen. */
export function floorNotice(kind: 'call' | 'hold', reason: string, person: string, where: string): Notice {
  return kind === 'call'
    ? { role: 'ppc', kind: 'update', type: 'floor-call', severity: URGENT_CALLS.includes(reason) ? 'danger' : 'warning', link: '/ppc/machines', title: `${person} needs PPC · ${reason}`, body: `${where}. Sent from the shop-floor screen.` }
    : { role: 'ppc', kind: 'update', type: 'floor-hold', severity: 'warning', link: '/ppc/machines', title: `${where} on hold · ${reason}`, body: `${person} put the work on hold from the shop-floor screen.` }
}
