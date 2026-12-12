// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkCountdown } from './WorkCountdown'
import type { PlannedJob } from './machine-plan-api'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('advances running seconds locally and stops the timer when work pauses', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const job = { key: 'part/step', status: 'Running', estimateMinutes: 2, workedSeconds: 30 } as PlannedJob

  try {
    await act(async () => root.render(<WorkCountdown job={job} />))
    expect(host.querySelector('[role="timer"]')?.textContent).toBe('0:01:30 hr')
    now = 1000
    await act(async () => vi.advanceTimersByTime(1000))
    expect(host.querySelector('[role="timer"]')?.textContent).toBe('0:01:29 hr')

    await act(async () => root.render(<WorkCountdown job={{ ...job, status: 'Paused' }} />))
    expect(host.querySelector('[role="timer"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
