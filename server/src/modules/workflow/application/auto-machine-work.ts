import type pg from 'pg'
import { DomainError } from '../../../shared/domain/errors.js'
import { DEFAULT_CALENDAR, machinePlan, type WorkCalendar } from './machine-plan.js'
import { applyWorkAction } from './machine-work.js'
import type { WorkflowState } from './state.js'

const IST_OFFSET = 330 * 60_000
const SHIFT_END = 'Shift end'
const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'
const minute = (clock: string) => { const [hour, part] = clock.split(':').map(Number); return hour * 60 + part }
export function withinWorkShift(calendar: WorkCalendar, now: Date) {
  const local = new Date(now.getTime() + IST_OFFSET)
  const time = local.getUTCHours() * 60 + local.getUTCMinutes()
  return calendar.days.includes(local.getUTCDay()) && time >= minute(calendar.start) && time < minute(calendar.end)
}

/** Start only ready regular work. A PPC-stopped job holds its machine until PPC starts it again. */
export async function autoStartReady(state: WorkflowState, version: number, client: pg.PoolClient, now = new Date()) {
  if (!withinWorkShift(state.shopCalendar ?? DEFAULT_CALENDAR, now)) return { state, started: 0 }
  let next = state, started = 0
  const refused = new Set<string>()
  for (let guard = 0; guard < 200; guard++) {
    const plan = machinePlan(next, version, now)
    const heldMachines = new Set(plan.jobs.filter((job) => job.status === 'Stopped' && !job.quick).map((job) => job.machineId))
    const job = plan.jobs.find((item) => !refused.has(item.key) && !item.quick && item.machineId && item.machinistId
      && !heldMachines.has(item.machineId) && !item.blocker
      && (item.status === 'Queued' && item.startMinutes === 0 && !item.arriveMinutes
        || item.status === 'Paused' && next.machineJobs?.[item.key]?.holdReason === SHIFT_END))
    if (!job) break
    try {
      const result = await applyWorkAction(next, version, client, { key: job.key,
        action: job.status === 'Paused' ? 'Resume' : 'Start', expectedStatus: job.status,
        actor: { userId: SYSTEM_ACTOR_ID, name: 'Automatic machine plan', role: 'Shop floor' } }, now)
      next = result.state
      started++
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      refused.add(job.key)
    }
  }
  return { state: next, started }
}
