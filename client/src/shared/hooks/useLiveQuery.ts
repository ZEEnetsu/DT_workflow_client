import { useCallback, useEffect, useRef, useState } from 'react'
import { createLoadedAt } from './loaded-at'

const POLL_MS = 30_000

/**
 * Server data that stays current: loaded on mount, then every 30 seconds and whenever the window
 * comes back into view. While `busy` (unsaved input, a save in flight) it keeps what it has.
 * `replace` applies a mutation's response; any refresh already in flight is then ignored.
 * Background syncs are quiet: no loading state, and an unchanged answer does not re-render the page.
 */
export function useLiveQuery<T>(load: () => Promise<T>, { busy = false, interval = POLL_MS }: { busy?: boolean; interval?: number } = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [loadedAt] = useState(createLoadedAt)
  const loader = useRef(load)
  loader.current = load
  const paused = useRef(busy)
  paused.current = busy
  // Each request and each local replacement takes a number; only the latest may set the data.
  const generation = useRef(0)
  // The data last shown, as JSON ('' after a local replacement, so the next answer always applies).
  const seen = useRef('')
  const lastSync = useRef(0)
  // What the page shows, so a sync sets only state that changes (an equal value can still re-render).
  const shown = useRef({ loading: true, error: '' })
  const showLoading = useCallback((value: boolean) => { if (shown.current.loading !== value) { shown.current.loading = value; setLoading(value) } }, [])
  const showError = useCallback((value: string) => { if (shown.current.error !== value) { shown.current.error = value; setError(value) } }, [])

  const fetchLatest = useCallback(async (quiet: boolean) => {
    const ticket = ++generation.current
    if (!quiet) showLoading(true)
    try {
      const next = await loader.current()
      if (ticket !== generation.current) return
      loadedAt.touch()
      const text = JSON.stringify(next)
      if (quiet && text === seen.current) { showError(''); return }
      seen.current = text
      setData(next); showError(''); setUpdatedAt(new Date())
    } catch (failure) {
      if (ticket === generation.current) showError(failure instanceof Error ? failure.message : 'Could not load the latest data.')
    } finally {
      // A quiet sync can overtake a manual refresh, so whichever is latest ends the loading state.
      if (ticket === generation.current) showLoading(false)
    }
  }, [showLoading, showError])
  const refresh = useCallback(() => fetchLatest(false), [fetchLatest])

  const replace = useCallback((update: (current: T) => T) => {
    generation.current += 1
    seen.current = ''
    showLoading(false)
    setData((current) => current === null ? current : update(current))
  }, [showLoading])

  useEffect(() => {
    void refresh()
    // Focus and visibilitychange fire together when switching windows: one request is enough.
    const sync = () => {
      if (document.visibilityState !== 'visible' || paused.current || Date.now() - lastSync.current < 1000) return
      lastSync.current = Date.now()
      void fetchLatest(true)
    }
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

  return { data, error, loading, updatedAt, loadedAt, refresh, replace }
}
