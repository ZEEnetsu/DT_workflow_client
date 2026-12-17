import type pg from 'pg'
import { DEFAULT_CALENDAR, machinePlan } from './machine-plan.js'
import { withinWorkShift } from './auto-machine-work.js'
import { readState, withLockedState } from './state.js'

/** Recheck ready work each minute, including at the opening of a new shift. */
export async function runAutoMachineWork(pool: pg.Pool, now = new Date()) {
  const { state, version } = await readState(pool)
  if (!withinWorkShift(state.shopCalendar ?? DEFAULT_CALENDAR, now)) return
  const plan = machinePlan(state, version, now)
  if (!plan.jobs.some((job) => !job.quick && !job.blocker && job.machineId && job.machinistId
    && (job.status === 'Queued' && job.startMinutes === 0 || job.status === 'Paused' && state.machineJobs?.[job.key]?.holdReason === 'Shift end'))) return
  await withLockedState(pool, async (current) => ({ state: current, result: undefined }))
}
