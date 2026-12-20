import { useSyncExternalStore } from 'react'

/**
 * When the data of a page was last fetched. It has its own small store, so a sync that brings nothing new redraws the
 * time in the status line and not the whole page.
 */
export interface LoadedAt {
  get: () => Date | null
  subscribe: (listener: () => void) => () => void
  touch: () => void
}

export function createLoadedAt(): LoadedAt {
  const listeners = new Set<() => void>()
  let at: Date | null = null
  return {
    get: () => at,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    touch: () => { at = new Date(); listeners.forEach((listener) => listener()) },
  }
}

const never: LoadedAt = { get: () => null, subscribe: () => () => undefined, touch: () => undefined }
export const useLoadedAt = (source: LoadedAt = never) => useSyncExternalStore(source.subscribe, source.get, () => null)
