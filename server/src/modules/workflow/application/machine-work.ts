import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { notify } from '../../notifications/application/notify.js'
import { handoffs } from '../../notifications/domain/handoffs.js'
import { istDay } from '../../notifications/domain/time.js'
import { machinePlan, RECENT_WORK_EVENTS, recordedSeconds, type PlannedJob } from './machine-plan.js'
import { emptyQuality } from './quality.js'
import type { MachineJobRecord, MachineWorkEvent, WorkflowState } from './state.js'

export const WORK_ACTIONS = ['Start', 'Pause', 'Resume', 'Record', 'Stop', 'Finish'] as const
export type WorkAction = typeof WORK_ACTIONS[number]

/** Who records the work: the machinist, PPC stepping in for them in an emergency, or the shop-floor screen for a machinist. */
export interface WorkActor { userId: string; name: string; role: 'Mechanist' | 'PPC' | 'Shop floor' }
export interface WorkActionInput {
  key: string; action: WorkAction; expectedStatus?: MachineJobRecord['status']; completedPieces?: number; actor: WorkActor
  /** The machinist whose own work this is; refused when the operation is assigned to someone else. */
  machinistId?: string
  /** PPC's reason for stepping in. An action with a reason is an emergency override, logged as PPC. */
  reason?: string
  /** Why the work goes on hold (Pause). */
  holdReason?: string
}

const active = (status?: MachineJobRecord['status']) => status === 'Running' || status === 'Paused'
const allowedFrom: Record<WorkAction, MachineJobRecord['status'][]> = { Start: ['Queued', 'Stopped'], Pause: ['Running'], Resume: ['Paused'], Record: ['Running', 'Paused'], Stop: ['Running', 'Paused'], Finish: ['Running', 'Paused'] }

/**
 * One shop-floor action on one operation, with every rule the machine plan depends on: the job's own status,
 * operation precedence and piece flow, the plan's order and PPC's sequence, one active job per machine and
 * machinist, and pieces that only go up. Finishing the last operation hands the batch to Quality.
 * Automatic starts and PPC's manual start or emergency stop come through here.
 */
export async function applyWorkAction(state: WorkflowState, version: number, client: pg.PoolClient, input: WorkActionInput, now = new Date()) {
  const { key, action } = input
  // One plan per action: every check below reads it.
  const view = machinePlan(state, version, now)
  const job = view.jobs.find((item) => item.key === key)
  if (!job) throw new DomainError('not_found', 'This operation is no longer in the plan.')
  if (job.quick) throw new DomainError('invalid', 'Quick jobs are not started or held: mark them done on the shop-floor list.')
  const old = state.machineJobs?.[key]
  if (input.machinistId !== undefined && (!old || job.machinistId !== input.machinistId || !job.machineId)) throw new DomainError('forbidden', 'This operation is on a machine assigned to someone else.')
  if (!old || !job.machineId || !job.machinistId) throw new DomainError('conflict', 'Assign a machine to this operation, and a machinist to that machine, first.')
  const status = old.status
  if (input.expectedStatus && input.expectedStatus !== status) throw new DomainError('conflict', `This operation is now ${status.toLowerCase()}. Refresh your work queue.`)
  if (input.completedPieces !== undefined && action !== 'Stop' && action !== 'Record') throw new DomainError('invalid', 'Record completed pieces when recording progress or stopping work; Finish records the full batch.')
  if (action === 'Record' && input.completedPieces === undefined) throw new DomainError('invalid', 'Enter the completed pieces.')
  if (!allowedFrom[action].includes(status)) throw new DomainError('conflict', `Cannot ${action === 'Record' ? 'record pieces on' : action.toLowerCase()} work while it is ${status.toLowerCase()}.`)
  const previous = job.previousKey ? view.jobs.find((item) => item.key === job.previousKey) : undefined
  const flowing = !!previous && previous.status !== 'Finished'
  if (action === 'Start' || action === 'Resume') {
    if (job.blocker) throw new DomainError('conflict', job.blocker)
    // Pieces flow on: the next operation starts once the one before it finished a piece this one has not had.
    if (flowing && previous!.completedPieces <= job.completedPieces) throw new DomainError('conflict', `Wait for OP ${job.index} to finish a piece first.`)
    if (action === 'Start' && job.startMinutes !== 0) throw new DomainError('conflict', 'Another job is first in the current machine and machinist plan. Refresh your work queue.')
    if (action === 'Start' && (state.machinePriorities?.[job.machineId]?.edges ?? []).some((edge) => {
      if (edge.after !== key) return false
      const before = view.jobs.find((candidate) => candidate.key === edge.before)
      return !!before && before.machineId === job.machineId && before.status !== 'Finished'
    }))
      throw new DomainError('conflict', 'PPC scheduled another job first on this machine.')
    // Only work still in the plan holds a machine or machinist; a job stranded on a closed order does not.
    const occupied = view.jobs.some((item) => item.key !== key && active(item.status) && (item.machineId === job.machineId || item.machinistId === job.machinistId))
    if (occupied) throw new DomainError('conflict', 'This machine or machinist has active work. Stop or finish it first.')
  }
  if (action === 'Finish' && flowing) throw new DomainError('conflict', `OP ${job.index} must finish before this operation can finish. Record your pieces or stop instead.`)
  const last = job.index === job.steps - 1
  if (action === 'Finish' && last && job.blocker === 'Order is on hold') throw new DomainError('conflict', 'The order is on hold, so its pieces cannot go to Quality yet. Stop the work and record the finished pieces.')
  const elapsed = status === 'Running' && old.startedAt ? Math.max(0, Math.round((now.getTime() - Date.parse(old.startedAt)) / 1000)) : 0
  const actualSeconds = old.actualSeconds + elapsed
  const pieces = action === 'Finish' ? job.pieces : input.completedPieces ?? old.completedPieces
  if (pieces < old.completedPieces || pieces > job.pieces || (action === 'Stop' || action === 'Record') && pieces === job.pieces)
    throw new DomainError('invalid', 'Completed pieces cannot go down or exceed the batch. Use Finish when all pieces are done.')
  if (action === 'Record' && pieces === old.completedPieces) throw new DomainError('invalid', 'Enter more completed pieces than already recorded.')
  if (flowing && pieces > previous!.completedPieces) throw new DomainError('invalid', `Only ${previous!.completedPieces} pieces have come through OP ${job.index} so far.`)
  const nextStatus: MachineJobRecord['status'] = action === 'Start' || action === 'Resume' ? 'Running' : action === 'Pause' ? 'Paused' : action === 'Stop' ? 'Stopped' : action === 'Finish' ? 'Finished' : status
  const { actor } = input
  // Recording pieces closes the running segment and opens the next one, so time is counted once.
  const holdReason = action === 'Pause' ? input.holdReason : action === 'Record' && status === 'Paused' ? old.holdReason : undefined
  // The machine's machinist can change mid-job: the operation keeps everyone who worked it (PPC acts for the machine's machinist).
  const worker = input.machinistId ?? job.machinistId
  const workedBy = worker && !(old.workedBy ?? []).includes(worker) ? [...old.workedBy ?? [], worker] : old.workedBy
  const record: MachineJobRecord = { ...old, ...(workedBy ? { workedBy } : {}), status: nextStatus, completedPieces: pieces, actualSeconds,
    progressAtSeconds: pieces !== old.completedPieces ? actualSeconds : old.progressAtSeconds,
    ...(nextStatus === 'Running' ? { startedAt: now.toISOString() } : { startedAt: undefined }), holdReason, updatedAt: now.toISOString(), updatedBy: actor.name }
  const reason = input.reason ?? ''
  // Finishing the last operation hands the batch to Quality: that one cannot be undone from the shop floor.
  const handsOver = action === 'Finish' && job.index === job.steps - 1
  const event: MachineWorkEvent = { id: randomUUID(), key, action, at: now.toISOString(), actorId: actor.userId, actor: actor.name, machineId: job.machineId, completedPieces: pieces, elapsedSeconds: elapsed,
    ...(reason || input.holdReason ? { reason: reason || input.holdReason } : {}), ...(input.machinistId ? { machinistId: input.machinistId } : {}), ...(handsOver ? {} : { before: old }) }
  // Each machine keeps its worked total; older machines get theirs from the legacy events before those are trimmed.
  const recorded = recordedSeconds(state)
  const shopMachines = (state.shopMachines ?? []).map((machine) => ({ ...machine,
    workedSeconds: (machine.workedSeconds ?? recorded.get(machine.id) ?? 0) + (machine.id === job.machineId ? elapsed : 0) }))
  const parts = action === 'Finish' && last ? await handToQuality(state, client, job, actor.name, now) : state.parts
  // The full shop-floor history lives with the part's history; the state row keeps only recent events.
  const machine = shopMachines.find((item) => item.id === job.machineId)
  const done = `${machine?.code ?? ''} · ${pieces}/${job.pieces} pcs`
  const after = actor.role === 'PPC' && action === 'Start' ? `Started by PPC for ${job.machinistName ?? 'the machinist'} · ${done}`
    : actor.role === 'PPC' && action === 'Stop' ? `Emergency stop by PPC for ${job.machinistName ?? 'the machinist'} · ${done}`
    : `${action === 'Record' ? 'Pieces recorded' : action === 'Pause' ? 'Hold' : action} · ${done}${input.holdReason ? ` · ${input.holdReason}` : ''}`
  const changes = [{ field: `OP ${job.index + 1} machine work`, before: status, after }]
  await client.query('insert into workflow_events(id, part_id, actor_id, actor_name, role, reason, changes, created_at) values($1,$2,$3,$4,$5,$6,$7,$8)', [event.id, job.partId, actor.userId, actor.name, actor.role, reason, JSON.stringify(changes), event.at])
  const next = { ...state, parts, shopMachines, machineJobs: { ...state.machineJobs, [key]: record }, machineWorkEvents: [event, ...(state.machineWorkEvents ?? [])].slice(0, RECENT_WORK_EVENTS) }
  return { state: next, result: { revision: version + 1, eventId: event.id, undoable: !handsOver, job: machinePlan(next, version + 1, now).jobs.find((item) => item.key === key) as PlannedJob | undefined } }
}

/** The last operation's pieces go to Quality as one in-house lot, and Quality is told. Returns the parts with the lot. */
export async function handToQuality(state: WorkflowState, client: pg.PoolClient, job: PlannedJob, actorName: string, now: Date) {
  const parts = state.parts.map((part) => {
    if (part.id !== job.partId) return part
    const quality = part.quality ?? emptyQuality()
    if (quality.lots.some((lot) => !lot.voidedAt && !lot.supersededAt && lot.source === 'In-house machining')) throw new DomainError('conflict', 'This batch has already been handed to Quality.')
    const lot = { id: randomUUID(), round: Math.max(0, ...quality.lots.map((item) => item.round)) + 1, source: 'In-house machining' as const,
      qty: job.pieces, deliveredAt: now.toISOString(), deliveredBy: actorName }
    return { ...part, quality: { ...quality, revision: quality.revision + 1, lots: [...quality.lots, lot] } }
  })
  const order = state.machines.find((item) => item.code === job.orderCode)
  if (order) await notify(client, handoffs.machiningFinished(order, [job.partNo], istDay(now)), { refresh: true })
  return parts
}
