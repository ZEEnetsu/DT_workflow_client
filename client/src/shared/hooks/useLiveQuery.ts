import { useCallback, useEffect, useRef, useState } from 'react'

const POLL_MS = 30_000

/**
 * Server data that stays current: loaded on mount, then every 30 seconds and whenever the window
 * comes back into view. While `busy` (unsaved input, a save in flight) it keeps what it has.
 * `replace` applies a mutation's response; any refresh already in flight is then ignored.
 */
export function useLiveQuery<T>(load: () => Promise<T>, { busy = false, interval = POLL_MS }: { busy?: boolean; interval?: number } = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const loader = useRef(load)
  loader.current = load
  const paused = useRef(busy)
  paused.current = busy
  // Each request and each local replacement takes a number; only the latest may set the data.
  const generation = useRef(0)

  const refresh = useCallback(async () => {
    const ticket = ++generation.current
    setLoading(true)
    try {
      const next = await loader.current()
      if (ticket !== generation.current) return
      setData(next); setError(''); setUpdatedAt(new Date())
    } catch (failure) {
      if (ticket === generation.current) setError(failure instanceof Error ? failure.message : 'Could not load the latest data.')
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }, [])

  const replace = useCallback((update: (current: T) => T) => {
    generation.current += 1
    setLoading(false)
    setData((current) => current === null ? current : update(current))
  }, [])

  useEffect(() => {
    void refresh()
    const sync = () => { if (document.visibilityState === 'visible' && !paused.current) void refresh() }
    const timer = window.setInterval(sync, interval)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      generation.current += 1
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [refresh, interval])

  return { data, error, loading, updatedAt, refresh, replace }
}
