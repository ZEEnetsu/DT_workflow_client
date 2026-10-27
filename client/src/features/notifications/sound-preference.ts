import { useCallback, useEffect, useState } from 'react'

// Per person and per device: a shop-floor PC and a laptop can differ. Only 'on' or 'off' is ever stored.
const keyOf = (userId: string) => `dt.notify.sound.v1.${userId}`
// Where browser storage is blocked, the choice still holds for this visit.
const memory = new Map<string, boolean>()

/** On unless this person turned it off on this device; read when a sound is due, so a change in any tab applies at once. */
export function soundEnabled(userId: string) {
  try {
    const stored = window.localStorage.getItem(keyOf(userId))
    if (stored !== null) return stored !== 'off'
  } catch { /* Fall back to this visit's choice. */ }
  return memory.get(userId) ?? true
}

/** The account-menu switch: follows changes made in other tabs too. */
export function useSoundPreference(userId: string | undefined): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState(() => !userId || soundEnabled(userId))
  useEffect(() => {
    if (!userId) return
    setEnabled(soundEnabled(userId))
    const follow = (event: StorageEvent) => { if (event.key === null || event.key === keyOf(userId)) setEnabled(soundEnabled(userId)) }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [userId])
  const update = useCallback((next: boolean) => {
    if (!userId) return
    memory.set(userId, next)
    try { window.localStorage.setItem(keyOf(userId), next ? 'on' : 'off') } catch { /* Kept for this visit only. */ }
    setEnabled(next)
  }, [userId])
  return [enabled, update]
}
