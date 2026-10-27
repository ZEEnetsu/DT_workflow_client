// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationFetch, NotificationItem, NotificationList } from '../../lib/notifications-api'
import { startFeed, type Feed, type FeedOptions } from './feed'

const item = (id: string, extra: Partial<NotificationItem> = {}): NotificationItem => ({ id, role: 'ppc', kind: 'update', type: 'drawings-ready', severity: 'info', title: `Title ${id}`, body: '', link: '/ppc', machineCode: null, createdAt: '2026-10-12T04:30:00.000Z', read: false, ...extra })
const settle = async () => { for (let round = 0; round < 3; round++) await new Promise((resolve) => setTimeout(resolve, 0)) }

/** The notification route: a new tag whenever the list changes, 304 for the current tag. */
function fakeServer(initial: NotificationItem[]) {
  let items = initial
  let version = 0
  let failing = false
  return {
    load: async ({ etag }: { etag: string | null }): Promise<NotificationFetch> => {
      if (failing) throw new Error('offline')
      const tag = `W/"v${version}"`
      return etag === tag ? { status: 'unchanged' } : { status: 'ok', list: { unread: items.filter((each) => !each.read).length, items }, etag: tag }
    },
    set(next: NotificationItem[]) { items = next; version++ },
    fail(value: boolean) { failing = value },
  }
}

/** One browser's Web Locks: exclusive, first come first served, a waiting request can be aborted. */
function fakeLocks() {
  const held = new Set<string>()
  const waiting = new Map<string, (() => void)[]>()
  const request = (name: string, options: LockOptions, callback: LockGrantedCallback<unknown>) => new Promise((resolve, reject) => {
    const start = () => {
      held.add(name)
      Promise.resolve().then(() => callback({ name, mode: 'exclusive' } as Lock)).then(resolve, reject).finally(() => { held.delete(name); waiting.get(name)?.shift()?.() })
    }
    if (!held.has(name)) return start()
    const queue = waiting.get(name) ?? []
    waiting.set(name, queue)
    queue.push(start)
    options.signal?.addEventListener('abort', () => {
      const at = queue.indexOf(start)
      if (at >= 0) { queue.splice(at, 1); reject(new DOMException('Aborted', 'AbortError')) }
    })
  })
  return { request } as unknown as Pick<LockManager, 'request'>
}

/** BroadcastChannel between the tabs of one browser: delivered to every other open member, as a copy. */
function fakeBus() {
  const members = new Set<{ name: string; onMessage: (data: unknown) => void }>()
  const open: NonNullable<FeedOptions['openChannel']> = (name, onMessage) => {
    const member = { name, onMessage }
    members.add(member)
    return {
      post: (message) => { const copy = structuredClone(message); for (const other of members) if (other !== member && other.name === name) queueMicrotask(() => other.onMessage(copy)) },
      close: () => { members.delete(member) },
    }
  }
  const inject = (data: unknown) => { for (const member of members) member.onMessage(data) }
  return { open, inject }
}

const feeds: Feed[] = []
function openTab(server: ReturnType<typeof fakeServer>, browser: { locks?: Pick<LockManager, 'request'>; bus?: ReturnType<typeof fakeBus> }, { audio = false } = {}) {
  const lists: NotificationList[] = []
  const arrivals: { ids: string[]; urgent: boolean; ring: boolean }[] = []
  const failures: boolean[] = []
  const requests: { etag: string | null; background: boolean }[] = []
  const feed = startFeed({
    userId: 'u',
    load: (request) => { requests.push(request); return server.load(request) },
    onList: (list) => lists.push(list),
    onFailed: (failed) => failures.push(failed),
    onArrivals: (fresh, urgent, ring) => arrivals.push({ ids: fresh.map((each) => each.id), urgent, ring }),
    sound: { ready: audio ? Promise.resolve() : new Promise(() => {}), canPlay: () => audio },
    locks: browser.locks,
    openChannel: browser.bus?.open,
    storage: () => window.localStorage,
    interval: 60_000,
  })
  feeds.push(feed)
  return { feed, lists, arrivals, failures, requests, shown: () => lists.at(-1)?.items.map((each) => each.id) }
}
const coordinated = () => ({ locks: fakeLocks(), bus: fakeBus() })

beforeEach(() => { window.localStorage.clear() })
afterEach(() => { for (const feed of feeds.splice(0)) feed.stop(); vi.restoreAllMocks() })

describe('notification feed across tabs', () => {
  it('polls from one tab and shares each list with the others', async () => {
    const server = fakeServer([item('n1')])
    const browser = coordinated()
    const first = openTab(server, browser)
    await settle()
    const second = openTab(server, browser)
    await settle()
    expect(first.requests).toHaveLength(2)
    expect(first.requests[1].etag).toBe('W/"v0"')
    expect(second.requests).toHaveLength(0)
    expect(second.shown()).toEqual(['n1'])

    server.set([item('n2'), item('n1')])
    first.feed.sync(true)
    await settle()
    expect(second.shown()).toEqual(['n2', 'n1'])
    // A following tab asks the polling tab instead of fetching.
    second.feed.sync(true)
    await settle()
    expect(second.requests).toHaveLength(0)
    expect(first.requests).toHaveLength(4)
  })

  it('sounds once, from the tab where audio is allowed, even when another tab polls', async () => {
    const server = fakeServer([item('n1')])
    const browser = coordinated()
    const poller = openTab(server, browser)
    await settle()
    const clicked = openTab(server, browser, { audio: true })
    await settle()
    server.set([item('n2', { severity: 'danger' }), item('n1')])
    poller.feed.sync(true)
    await settle()
    expect(poller.arrivals).toEqual([{ ids: ['n2'], urgent: true, ring: false }])
    expect(clicked.arrivals).toEqual([{ ids: ['n2'], urgent: true, ring: true }])
  })

  it('hands polling to the next tab when the polling tab closes, without sounding again for what is known', async () => {
    const server = fakeServer([item('n1')])
    const browser = coordinated()
    const first = openTab(server, browser)
    await settle()
    const second = openTab(server, browser, { audio: true })
    await settle()
    server.set([item('n2'), item('n1')])
    first.feed.sync(true)
    await settle()
    first.feed.stop()
    await settle()
    expect(second.requests).toHaveLength(1)
    expect(second.arrivals).toEqual([{ ids: ['n2'], urgent: false, ring: true }])

    server.set([item('n3'), item('n2'), item('n1')])
    second.feed.sync(true)
    await settle()
    expect(second.arrivals.at(-1)).toEqual({ ids: ['n3'], urgent: false, ring: true })
  })

  it('ignores messages that are not a well-formed list', async () => {
    const server = fakeServer([item('n1')])
    const browser = coordinated()
    openTab(server, browser)
    await settle()
    const follower = openTab(server, browser)
    await settle()
    const before = follower.lists.length
    browser.bus.inject('hello')
    browser.bus.inject({ v: 2, type: 'list', list: { unread: 0, items: [] } })
    browser.bus.inject({ v: 1, type: 'list', list: { unread: 1, items: [item('x', { link: 'https://elsewhere.example' })] } })
    browser.bus.inject({ v: 1, type: 'list', list: { unread: 1, items: [{ id: 'x' }] } })
    expect(follower.lists).toHaveLength(before)
  })

  it('shows a failure in every tab until the polling tab reaches the server again', async () => {
    const server = fakeServer([item('n1')])
    const browser = coordinated()
    const first = openTab(server, browser)
    await settle()
    const second = openTab(server, browser)
    await settle()
    server.fail(true)
    first.feed.sync(true)
    await settle()
    expect([first.failures, second.failures]).toEqual([[true], [true]])
    server.fail(false)
    first.feed.sync(true)
    await settle()
    expect([first.failures, second.failures]).toEqual([[true, false], [true, false]])
  })
})

describe('notification feed in one tab', () => {
  it('applies an unchanged list (304) as nothing, and a local change until the server answers', async () => {
    const server = fakeServer([item('n1')])
    const tab = openTab(server, {})
    await settle()
    tab.feed.sync(true)
    await settle()
    expect(tab.requests.map((request) => request.etag)).toEqual([null, 'W/"v0"'])
    expect(tab.lists).toHaveLength(1)

    tab.feed.local((list) => ({ unread: 0, items: list.items.map((each) => ({ ...each, read: true })) }))
    expect(tab.lists.at(-1)?.unread).toBe(0)
    // Say the mark-read request failed: the next fetch is not skipped as unchanged, so the server's answer returns.
    tab.feed.sync(true)
    await settle()
    expect(tab.requests.at(-1)?.etag).toBeNull()
    expect(tab.lists.at(-1)?.unread).toBe(1)
  })

  it('marks polls from a hidden tab as background, so they do not keep the session alive', async () => {
    const server = fakeServer([item('n1')])
    const tab = openTab(server, {})
    await settle()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    tab.feed.sync(true)
    await settle()
    expect(tab.requests.map((request) => request.background)).toEqual([false, true])
  })

  it('without coordination, sounds an arrival from only the first tab that sees it', async () => {
    const server = fakeServer([item('n1')])
    const first = openTab(server, {}, { audio: true })
    const second = openTab(server, {}, { audio: true })
    await settle()
    server.set([item('n2'), item('n1')])
    first.feed.sync(true)
    second.feed.sync(true)
    await settle()
    expect([...first.arrivals, ...second.arrivals].map((arrival) => arrival.ring).sort()).toEqual([false, true])
    expect(window.localStorage.getItem('dt.notify.rang.v1.u')).toBe(JSON.stringify(['n2@2026-10-12T04:30:00.000Z@info']))
  })
})
