import { useEffect, useState } from 'react'
import { QUALITY_TABS, type QualityTab } from '../../domain/quality'

export type Density = 'comfortable' | 'compact'
/** Where Quality left the sheet: the machine (or 'all'), the queue tab, row density and the groups they opened or closed. */
export interface QualityView { machine: string; tab: QualityTab; density: Density; expanded: Record<string, boolean> }

export const DEFAULT_VIEW: QualityView = { machine: 'all', tab: 'all', density: 'comfortable', expanded: {} }
/** Enough for 30 machines and their assemblies; older toggles drop off first. */
const MAX_GROUPS = 600
const keyFor = (userId?: string) => `dt.quality.view.v1.${userId ?? 'anonymous'}`

/** A stored view, with anything unreadable replaced by the default. */
export function parseView(raw: string | null): QualityView {
  if (!raw) return DEFAULT_VIEW
  try {
    const value = JSON.parse(raw) as Partial<QualityView>
    const expanded = value.expanded && typeof value.expanded === 'object' && !Array.isArray(value.expanded)
      ? Object.fromEntries(Object.entries(value.expanded).filter(([, open]) => typeof open === 'boolean').slice(-MAX_GROUPS))
      : {}
    return {
      machine: typeof value.machine === 'string' && value.machine ? value.machine : 'all',
      tab: QUALITY_TABS.includes(value.tab as QualityTab) ? value.tab as QualityTab : 'all',
      density: value.density === 'compact' ? 'compact' : 'comfortable',
      expanded,
    }
  } catch { return DEFAULT_VIEW }
}

/** The view, remembered per user on this device; storage that is blocked or full only means it is not remembered. */
export function useQualityView(userId?: string) {
  const key = keyFor(userId)
  const [view, setView] = useState<QualityView>(() => {
    try { return parseView(window.localStorage.getItem(key)) } catch { return DEFAULT_VIEW }
  })
  useEffect(() => {
    try { window.localStorage.setItem(key, JSON.stringify(view)) } catch { /* not remembered */ }
  }, [key, view])
  const update = (change: Partial<QualityView> | ((current: QualityView) => Partial<QualityView>)) =>
    setView((current) => ({ ...current, ...(typeof change === 'function' ? change(current) : change) }))
  return [view, update] as const
}
