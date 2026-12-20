import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Unsaved } from '../../shared/frame/page-frame'
import { pageOf, type MenuPage } from './menu'
import { afterClosing, hrefOf, readTabs, visit, writeTabs } from './tabs'

export type Width = 'desk' | 'tablet' | 'phone'
const PHONE = '(max-width: 640px)', TABLET = '(max-width: 1000px)'
const matches = (query: string) => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
const widthNow = (): Width => matches(PHONE) ? 'phone' : matches(TABLET) ? 'tablet' : 'desk'

export function useWidth(): Width {
  const [width, setWidth] = useState(widthNow)
  useEffect(() => {
    const queries = [PHONE, TABLET].map((query) => window.matchMedia?.(query)).filter(Boolean)
    const update = () => setWidth(widthNow())
    update()
    queries.forEach((query) => query.addEventListener('change', update))
    return () => queries.forEach((query) => query.removeEventListener('change', update))
  }, [])
  return width
}

/** A choice kept on this device; blocked storage only means it is not remembered. */
export function useRemembered(key: string, initial: string) {
  const [value, setValue] = useState(() => { try { return window.localStorage.getItem(key) ?? initial } catch { return initial } })
  const set = useCallback((next: string) => {
    setValue(next)
    try { window.localStorage.setItem(key, next) } catch { /* not remembered */ }
  }, [key])
  return [value, set] as const
}

/** Entries a page keeps in the app's store (the sheets). Several pages can show the same ones. */
export type StoredDrafts = (page: string) => { id: string; discard: () => void } | undefined

/** The open pages: which one is in front, which have entries that are not saved, and opening and closing them. */
export function useTabs(pages: readonly MenuPage[], owner: string, home: string, stored: StoredDrafts) {
  const location = useLocation()
  const navigate = useNavigate()
  const page = pageOf(pages, location.pathname)?.to
  const [unsaved, setUnsaved] = useState<Record<string, Record<string, Unsaved>>>({})
  const reported = (key: string) => Object.keys(unsaved[key] ?? {}).length > 0
  const isUnsaved = (key: string) => reported(key) || !!stored(key)
  const start = () => {
    const saved = readTabs(owner, (pathname) => pageOf(pages, pathname)?.to)
    return page ? visit(saved, undefined, page, location, () => false) : saved
  }
  const [state, setState] = useState(() => ({ tabs: start(), location, page, leaving: undefined as string | undefined }))
  // The right page is in front in the same paint as the address changes.
  let tabs = state.tabs
  if (state.location !== location) {
    // A closed page goes once its neighbour is in front; "All batches" goes as soon as it is left.
    tabs = tabs.filter((tab) => tab.page === page || (tab.page !== state.leaving && !pages.find((item) => item.to === tab.page)?.passing))
    if (page) tabs = visit(tabs, state.page, page, location, reported)
    setState({ tabs, location, page, leaving: undefined })
  }
  tabs = tabs.filter((tab) => pages.some((item) => item.to === tab.page))

  // Read by the pages when their effects end, so it has to be right before React commits.
  const front = useRef(page)
  front.current = page
  const places = tabs.map((tab) => hrefOf(tab.location)).join('\n')
  useEffect(() => writeTabs(owner, tabs), [owner, places])

  const report = useCallback((key: string, id: string, entry: Unsaved | null) => setUnsaved((current) => {
    const { [id]: before, ...rest } = current[key] ?? {}
    if (!entry && !before) return current
    return { ...current, [key]: entry ? { ...rest, [id]: entry } : rest }
  }), [])
  const anyUnsaved = tabs.some((tab) => reported(tab.page))
  useLayoutEffect(() => {
    if (!anyUnsaved) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyUnsaved])

  /** The order picker dropped the entries of these pages; those in the background can't say so themselves. */
  const forget = useCallback((gone: (page: string) => boolean) => setUnsaved((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !gone(key)))), [])

  /** Closing this page loses entries: its own, or sheet changes that no other open page still shows. */
  const losesOnClose = (key: string) => {
    const drafts = stored(key)
    return reported(key) || !!drafts && !tabs.some((tab) => tab.page !== key && stored(tab.page)?.id === drafts.id)
  }
  /** A page that is open comes back as it was left. The menu entry of the page in front goes to the page's start. */
  const open = (key: string) => {
    const tab = tabs.find((item) => item.page === key)
    navigate(tab && key !== page ? hrefOf(tab.location) : key)
  }
  const close = (key: string) => {
    if (losesOnClose(key)) stored(key)?.discard()
    const next = key === page ? afterClosing(tabs, key) : undefined
    Object.values(unsaved[key] ?? {}).forEach((entry) => entry.discard?.())
    setUnsaved(({ [key]: _, ...rest }) => rest)
    if (key !== page) { setState((current) => ({ ...current, tabs: current.tabs.filter((tab) => tab.page !== key) })); return }
    setState((current) => ({ ...current, leaving: key }))
    navigate(next ? hrefOf(next.location) : home)
  }
  return { tabs, page, front, isUnsaved, anyUnsaved, losesOnClose, report, forget, open, close }
}
