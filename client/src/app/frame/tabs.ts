import type { Location } from 'react-router'

/** One open page. `href` is where the user was inside it, for example one vendor in the vendor list. */
export interface Tab {
  /** The page's address in the menu; a page is open at most once. */
  page: string
  location: Location
  /** Grows when the page has to start again, so that a link to one part is not swallowed by what was open before. */
  instance: number
  /** Opened in this visit. Tabs restored after a reload load when they are first used. */
  live: boolean
}

export const hrefOf = (location: Pick<Location, 'pathname' | 'search' | 'hash'>) => `${location.pathname}${location.search}${location.hash}`

/** The link carries something for the page, for example which part to show. */
const hasMessage = (state: unknown) => state != null && !(typeof state === 'object' && 'pickBatch' in state)

/**
 * The open pages after the user arrives at `location`. A page that is already open comes to the front as it was left.
 * A link to another place in it starts the page again, unless that would drop entries that are not saved. Coming back
 * from "All batches" with a batch is no other place: the page applies the batch itself.
 */
export function visit(tabs: readonly Tab[], current: string | undefined, page: string, location: Location, keep: (page: string) => boolean): Tab[] {
  const index = tabs.findIndex((tab) => tab.page === page)
  if (index < 0) return [...tabs, { page, location, instance: 0, live: true }]
  const tab = tabs[index]
  const elsewhere = current !== page && tab.live && (hrefOf(tab.location) !== hrefOf(location) || hasMessage(location.state)) && !keep(page)
  if (tab.location === location && tab.live) return tabs as Tab[]
  return tabs.map((item, at) => at === index ? { ...item, location, live: true, instance: elsewhere ? item.instance + 1 : item.instance } : item)
}

/** Which page comes to the front when `page` closes: the one to the right, else the one to the left. */
export function afterClosing(tabs: readonly Tab[], page: string): Tab | undefined {
  const index = tabs.findIndex((tab) => tab.page === page)
  return tabs[index + 1] ?? tabs[index - 1]
}

const keyOf = (owner: string) => `dt.tabs.v1.${owner}`

/** The open pages of this browser tab, for this account and role. Pages the account can't open any more are left out. */
export function readTabs(owner: string, allowed: (pathname: string) => string | undefined): Tab[] {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(keyOf(owner)) ?? '[]')
    if (!Array.isArray(saved)) return []
    const seen = new Set<string>()
    return saved.flatMap((href): Tab[] => {
      if (typeof href !== 'string' || !href.startsWith('/')) return []
      const url = new URL(href, 'http://app')
      const page = allowed(url.pathname)
      if (!page || seen.has(page)) return []
      seen.add(page)
      return [{ page, instance: 0, live: false, location: { pathname: url.pathname, search: url.search, hash: url.hash, state: null, key: 'saved' } as Location }]
    })
  } catch { return [] }
}

export function writeTabs(owner: string, tabs: readonly Tab[]) {
  try { window.sessionStorage.setItem(keyOf(owner), JSON.stringify(tabs.map((tab) => hrefOf(tab.location)))) } catch { /* not remembered */ }
}
