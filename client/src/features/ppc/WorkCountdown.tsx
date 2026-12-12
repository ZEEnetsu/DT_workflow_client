import { useEffect, useState } from 'react'
import type { PlannedJob } from './machine-plan-api'
import { runningCountdown } from './work-time'

/** The server supplies exact seconds. Only the display advances between plan refreshes. */
export function WorkCountdown({ job, asOf, className = '' }: { job: PlannedJob; asOf?: string; className?: string }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (job.status !== 'Running') { setElapsed(0); return }
    const receivedAt = performance.now()
    setElapsed(0)
    const timer = window.setInterval(() => setElapsed((performance.now() - receivedAt) / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [job.key, job.status, job.workedSeconds, asOf])
  if (job.status !== 'Running') return null
  const value = runningCountdown(job, elapsed)
  return <span role="timer" aria-label={`Running time ${value.startsWith('Over by') ? value : `${value} remaining`}`} className={`tabular-nums ${className}`}>{value}</span>
}
