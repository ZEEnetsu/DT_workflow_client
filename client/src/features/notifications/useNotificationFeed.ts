import { useCallback, useEffect, useRef, useState } from 'react'
import { listNotifications, type NotificationItem, type NotificationList } from '../../lib/notifications-api'
import { pageChime } from './chime'
import { startFeed, type Feed, type FeedOptions } from './feed'
import { soundEnabled } from './sound-preference'

const EMPTY: NotificationList = { unread: 0, items: [] }
const SILENT = { ready: new Promise<never>(() => {}), canPlay: () => false }

const announce = (fresh: NotificationItem[]) => fresh.length === 1 ? `New notification: ${fresh[0].title}` : `${fresh.length} new notifications`

/** Cross-tab coordination where the browser has it (Web Locks need HTTPS or localhost). */
function coordination(): Pick<FeedOptions, 'locks' | 'openChannel'> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks || typeof BroadcastChannel !== 'function') return {}
  return {
    locks,
    openChannel: (name, onMessage) => {
      const channel = new BroadcastChannel(name)
      channel.onmessage = (event) => onMessage(event.data)
      return { post: (message) => channel.postMessage(message), close: () => channel.close() }
    },
  }
}

/**
 * The bell's list for the signed-in person (nothing while `userId` is unset), kept current across their tabs, with a
 * sound and a screen-reader announcement when notices arrive. See `startFeed` for how the tabs share the work.
 */
export function useNotificationFeed(userId: string | undefined) {
  const [data, setData] = useState<NotificationList>(EMPTY)
  const [failed, setFailed] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const feed = useRef<Feed | null>(null)

  useEffect(() => {
    if (!userId) return
    setData(EMPTY); setFailed(false); setAnnouncement('')
    const chime = pageChime()
    chime?.arm()
    const started = startFeed({
      userId,
      load: listNotifications,
      onList: setData,
      onFailed: setFailed,
      onArrivals: (fresh, urgent, ring) => {
        setAnnouncement(announce(fresh))
        // Read now, not when the feed started: switching the sound off in any tab applies to the next arrival.
        if (ring && soundEnabled(userId)) chime?.play(urgent ? 'urgent' : 'normal')
      },
      sound: chime ?? SILENT,
      storage: () => window.localStorage,
      ...coordination(),
    })
    feed.current = started
    return () => {
      started.stop()
      if (feed.current === started) feed.current = null
    }
  }, [userId])

  /** Fetch now: after opening the panel or marking notices read, so every tab shows the server's answer. */
  const refresh = useCallback(() => feed.current?.sync(true), [])
  const update = useCallback((change: (list: NotificationList) => NotificationList) => feed.current?.local(change), [])
  return { data, failed, announcement, refresh, update }
}
