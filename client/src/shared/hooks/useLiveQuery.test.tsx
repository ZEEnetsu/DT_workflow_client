// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLiveQuery } from './useLiveQuery'

type Live = ReturnType<typeof useLiveQuery<{ count: number }>>

let root: Root
let host: HTMLDivElement
let renders = 0
let live: Live

function Probe({ load }: { load: () => Promise<{ count: number }> }) {
  renders += 1
  live = useLiveQuery(load)
  return null
}

const mount = async (load: () => Promise<{ count: number }>) => {
  await act(async () => { root.render(<Probe load={load} />) })
}
const focusWindow = async () => { await act(async () => { window.dispatchEvent(new Event('focus')) }) }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  host = document.createElement('div')
  root = createRoot(host)
  renders = 0
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

describe('useLiveQuery background syncs', () => {
  it('leaves the page alone when the server answer has not changed', async () => {
    const load = vi.fn(async () => ({ count: 1 }))
    await mount(load)
    expect(live.data).toEqual({ count: 1 })
    const settled = renders
    vi.setSystemTime(Date.now() + 5000)
    await focusWindow()
    expect(load).toHaveBeenCalledTimes(2)
    expect(renders).toBe(settled)
  })

  it('shows a changed answer, and asks once when focus and visibilitychange fire together', async () => {
    let count = 1
    const load = vi.fn(async () => ({ count }))
    await mount(load)
    count = 2
    vi.setSystemTime(Date.now() + 5000)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(load).toHaveBeenCalledTimes(2)
    expect(live.data).toEqual({ count: 2 })
    expect(live.loading).toBe(false)
  })

  it('ends the loading state when a background sync overtakes a manual refresh', async () => {
    let release: (value: { count: number }) => void = () => undefined
    let calls = 0
    const load = vi.fn(() => {
      calls += 1
      return calls === 2 ? new Promise<{ count: number }>((resolve) => { release = resolve }) : Promise.resolve({ count: calls })
    })
    await mount(load)
    await act(async () => { void live.refresh() })
    expect(live.loading).toBe(true)
    vi.setSystemTime(Date.now() + 5000)
    await focusWindow()
    await act(async () => { release({ count: 99 }) })
    expect(live.loading).toBe(false)
    expect(live.data).toEqual({ count: 3 })
  })
})
