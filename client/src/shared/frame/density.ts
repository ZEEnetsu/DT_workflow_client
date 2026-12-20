import { useSyncExternalStore } from 'react'

/** Compact is the normal view; spacious ("roomy") gives rows, entries and edges more room. Kept on this device. */
export type Density = 'compact' | 'roomy'
const KEY = 'dt.frame.density'
const listeners = new Set<() => void>()
let current: Density | undefined

const read = (): Density => current ??= (() => { try { return window.localStorage.getItem(KEY) === 'roomy' ? 'roomy' : 'compact' } catch { return 'compact' } })()

/** Sets the saved view before the first paint. */
export function applyDensity() { document.documentElement.dataset.density = read() }

export function setDensity(next: Density) {
  current = next
  try { window.localStorage.setItem(KEY, next) } catch { /* not remembered */ }
  applyDensity()
  listeners.forEach((listener) => listener())
}

export const useDensity = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, read, () => 'compact' as Density)
