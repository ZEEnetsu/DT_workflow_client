import { parseNotificationList, type NotificationFetch, type NotificationItem, type NotificationList } from '../../lib/notifications-api'
import { arrivalKey, diffArrivals, type Snapshot } from './arrivals'

export const POLL_MS = 30_000
// Focus and visibilitychange fire together when switching windows: one request is enough.
const DEDUPE_MS = 1_000
const RANG_LIMIT = 50

type Message = { v: 1; type: 'list'; list: NotificationList } | { v: 1; type: 'failed' } | { v: 1; type: 'sync'; force: boolean }
export interface FeedChannel { post(message: Message): void; close(): void }

export interface FeedOptions {
  userId: string
  load(request: { etag: string | null; background: boolean }): Promise<NotificationFetch>
  onList(list: NotificationList): void
  onFailed(failed: boolean): void
  /** `ring`: this tab is the one that sounds for these arrivals (every tab may announce them). */
  onArrivals(fresh: NotificationItem[], urgent: boolean, ring: boolean): void
  /** This tab's audio: only a tab that may play takes the sound role. */
  sound: { ready: Promise<unknown>; canPlay(): boolean }
  /** Cross-tab coordination. Both are missing in older browsers, and Web Locks on plain-http pages. */
  locks?: Pick<LockManager, 'request'>
  openChannel?: (name: string, onMessage: (data: unknown) => void) => FeedChannel
  /** Without coordination, tabs agree here which arrivals already sounded. */
  storage?: () => Storage
  interval?: number
  now?: () => number
}
export interface Feed {
  /** Fetch now (`force` skips the one-second dedupe), or ask the polling tab to. */
  sync(force?: boolean): void
  /** Applies an optimistic change; the next fetch replaces it with the server's answer. */
  local(update: (list: NotificationList) => NotificationList): void
  stop(): void
}

/**
 * The bell's data for one person across all their tabs. One tab, chosen with a Web Lock, polls every 30 seconds (also
 * in the background, so the sound still comes) and shares each new list over a BroadcastChannel. An unchanged list
 * costs one 304. A second lock picks the tab that plays the sound: only a tab where audio is already allowed takes it,
 * so the sound plays once, even when the polling tab was never clicked. Either role passes on when its tab closes.
 * Without Web Locks or BroadcastChannel each tab polls for itself, and the tabs record in storage which arrivals sounded.
 */
export function startFeed(options: FeedOptions): Feed {
  const { userId, load, onList, onFailed, onArrivals, sound, interval = POLL_MS, now = () => Date.now() } = options
  const abort = new AbortController()
  const releases: (() => void)[] = []
  let stopped = false
  let polling = false
  let ringing = false
  let snapshot: Snapshot | null = null
  let current: NotificationList | null = null
  let failed = false
  let etag: string | null = null
  // Each fetch and each local change takes a number; only the latest may set the list.
  let ticket = 0
  let inFlight = false
  let again = false
  let lastSync = -Infinity
  let timer: ReturnType<typeof setInterval> | undefined

  const channel = options.locks && options.openChannel ? options.openChannel(`dt.notify.channel.v1.${userId}`, (data) => receiveMessage(data)) : null
  const post = (message: Message) => { try { channel?.post(message) } catch { /* Closed while stopping. */ } }
  const showFailed = (value: boolean) => { if (failed !== value) { failed = value; onFailed(value) } }

  const rangKey = `dt.notify.rang.v1.${userId}`
  /** Without coordination: true for the first tab to record these arrivals. Stores ids and times only. */
  const claim = (fresh: NotificationItem[]) => {
    try {
      const store = options.storage?.()
      if (!store) return true
      const stored: unknown = JSON.parse(store.getItem(rangKey) ?? '[]')
      const rang = Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : []
      const unseen = fresh.map(arrivalKey).filter((key) => !rang.includes(key))
      if (!unseen.length) return false
      store.setItem(rangKey, JSON.stringify([...rang, ...unseen].slice(-RANG_LIMIT)))
      return true
    } catch { return true }
  }
  const shouldRing = (fresh: NotificationItem[]) => channel ? ringing : sound.canPlay() && claim(fresh)

  const receive = (list: NotificationList) => {
    const arrivals = diffArrivals(snapshot, list.items)
    snapshot = arrivals.snapshot
    current = list
    showFailed(false)
    onList(list)
    if (arrivals.fresh.length) onArrivals(arrivals.fresh, arrivals.urgent, shouldRing(arrivals.fresh))
  }

  const fetchLatest = async (): Promise<void> => {
    // A request asked for while one is in flight runs right after it, so it sees every change made before it.
    if (inFlight) { again = true; return }
    inFlight = true
    const mine = ++ticket
    try {
      // From a hidden tab the poll must not keep the session alive. A tab the person is looking at renews it through
      // its own page's sync, as before.
      const result = await load({ etag, background: document.visibilityState === 'hidden' })
      if (stopped || mine !== ticket) return
      if (result.status === 'unchanged') {
        if (failed) { showFailed(false); if (current) post({ v: 1, type: 'list', list: current }) }
        return
      }
      etag = result.etag
      receive(result.list)
      post({ v: 1, type: 'list', list: result.list })
    } catch {
      if (stopped || mine !== ticket) return
      showFailed(true)
      post({ v: 1, type: 'failed' })
    } finally {
      inFlight = false
      if (again && !stopped) { again = false; void fetchLatest() }
    }
  }

  const sync = (force = false) => {
    if (stopped || (!force && now() - lastSync < DEDUPE_MS)) return
    lastSync = now()
    if (polling) void fetchLatest()
    else post({ v: 1, type: 'sync', force })
  }

  function receiveMessage(data: unknown) {
    if (stopped || !data || typeof data !== 'object') return
    const message = data as Record<string, unknown>
    if (message.v !== 1) return
    if (message.type === 'sync') {
      if (!polling) return
      // A tab that just opened gets what is known at once; the fetch then brings any change.
      if (current) post({ v: 1, type: 'list', list: current })
      sync(message.force === true)
      return
    }
    // The polling tab is the source of truth; with a lock there is only ever one.
    if (polling) return
    if (message.type === 'failed') showFailed(true)
    else if (message.type === 'list') {
      const list = parseNotificationList(message.list)
      if (list) receive(list)
    }
  }

  const becomePoller = () => {
    polling = true
    // A tab that was following starts from the lists it was sent, so it sounds only for what is really new.
    void fetchLatest()
    timer = setInterval(() => sync(), interval)
  }
  const hold = (name: string, granted: () => void) => {
    // The lock is held until this feed stops or the tab closes; then the next waiting tab gets it.
    options.locks!.request(name, { signal: abort.signal }, () => new Promise<void>((release) => {
      if (stopped) return release()
      releases.push(release)
      granted()
    })).catch(() => { /* Stopped while waiting. */ })
  }

  const wake = () => { if (document.visibilityState === 'visible') sync() }
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)

  if (channel) {
    hold(`dt.notify.lock.poll.${userId}`, becomePoller)
    void sound.ready.then(() => { if (!stopped) hold(`dt.notify.lock.ring.${userId}`, () => { ringing = true }) })
    // Until this tab polls, ask the polling tab for what it has.
    post({ v: 1, type: 'sync', force: false })
  } else becomePoller()

  return {
    sync,
    local(update) {
      if (stopped || !current) return
      // An answer already on its way predates this change; the next fetch must not be skipped as unchanged.
      ticket++
      etag = null
      current = update(current)
      onList(current)
    },
    stop() {
      if (stopped) return
      stopped = true
      ticket++
      abort.abort()
      for (const release of releases.splice(0)) release()
      clearInterval(timer)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
      try { channel?.close() } catch { /* Already closed. */ }
    },
  }
}
