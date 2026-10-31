import { useEffect } from 'react'
import { msSinceProved, proveDevice, type LockMode } from './device-identity'

const HEARTBEAT_MS = 10 * 60_000

/** The app's own API path of a request, or null for anything else. */
const apiPath = (input: RequestInfo | URL) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
  return url.origin === location.origin && url.pathname.startsWith('/api/') ? url.pathname : null
}

/** Fired when the server no longer accepts the session (revoked device, account rule, sign-out elsewhere). */
export const SESSION_ENDED = 'dt:session-ended'

/**
 * Wraps `fetch` once at start-up. In Enforce mode the server asks a session's device to prove itself again
 * (401 `device_proof_required`) after 20 quiet minutes, e.g. after a laptop wakes: that triggers one silent re-proof,
 * then the same request is sent again. Any other 401 from the API (except a wrong password at sign-in) means the
 * session is over, and SESSION_ENDED tells the app to show the sign-in. Everything else passes through untouched.
 */
export function installDeviceRetry() {
  const original = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPath(input)
    let response = await original(input, init)
    if (!path || response.status !== 401) return response
    if (!path.startsWith('/api/device/') && !(input instanceof Request)) {
      const body = await response.clone().json().catch(() => null) as { code?: string } | null
      if (body?.code === 'device_proof_required') {
        try {
          await proveDevice()
          response = await original(input, init)
        } catch { /* The proof failed: the session is over. */ }
      }
    }
    if (response.status === 401 && path !== '/api/auth/login') window.dispatchEvent(new Event(SESSION_ENDED))
    return response
  }
}

/** While signed in (lock not off): re-prove every 10 minutes and when the window comes back after a while. */
export function useDeviceHeartbeat(mode: LockMode | undefined, signedIn: boolean) {
  useEffect(() => {
    if (!signedIn || !mode || mode === 'off') return
    const prove = () => { void proveDevice().catch(() => undefined) }
    const timer = window.setInterval(prove, HEARTBEAT_MS)
    const back = () => { if (document.visibilityState === 'visible' && msSinceProved() > HEARTBEAT_MS / 2) prove() }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    window.addEventListener('online', back)
    if (msSinceProved() > HEARTBEAT_MS / 2) prove()
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
      window.removeEventListener('online', back)
    }
  }, [mode, signedIn])
}
