import { expect, it } from 'vitest'
import { formatWorkMinutes, runningCountdown } from './work-time'

it('formats work durations with hr at the end', () => {
  expect(formatWorkMinutes(75)).toBe('1:15 hr')
  expect(formatWorkMinutes(undefined)).toBe('Pending')
})

it('counts exact batch seconds and shows overdue work after the estimate', () => {
  const job = { status: 'Running' as const, estimateMinutes: 2, workedSeconds: 32 }
  expect(runningCountdown(job, 3)).toBe('0:01:25 hr')
  expect(runningCountdown(job, 100)).toBe('Over by 0:00:12 hr')
  expect(runningCountdown({ ...job, status: 'Paused' as const }, 100)).toBe('0:01:28 hr')
})
