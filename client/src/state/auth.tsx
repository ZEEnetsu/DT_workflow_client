import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { clearDirectorDrafts } from '../features/director/project-draft'
import { loginProof } from '../features/device/device-identity'
import { useDevice } from '../features/device/DeviceContext'
import { SESSION_ENDED } from '../features/device/device-session'
import { clearMessagesForUser } from '../shared/components/message-storage'

export type Role = 'developer' | 'director' | 'designer' | 'ppc' | 'mechanist' | 'quality' | 'assembly' | 'electrical' | 'purchase' | 'purchase_minor' | 'shopfloor'
export interface Profile {
  /**
   * `email` receives the daily reminder digest; null when not set. `employeeId`: the employee record this login
   * belongs to (its name, email and role come from there); null for logins outside the directory.
   */
  user: { id: string; loginId: string; displayName: string; email?: string | null; roles: Role[]; employeeId?: string | null }
  permissions: string[]
  workspaces: { key: string; label: string; path: string }[]
  comingSoon: { role: Role; label: string }[]
  /** A reset, or rules the old password no longer meets: choose a new one before anything else. */
  mustChangePassword?: boolean
  /** Selected workspace for a Director session; the user remains the Director. */
  activeRole?: Role | null
}

/** A failed call's message, with the server's code (e.g. `device_not_approved`). */
export class AuthError extends Error {
  constructor(message: string, readonly code?: string) { super(message) }
}

type AuthState = { status: 'loading' | 'signed-out' | 'signed-in'; profile: Profile | null; signOutIntent?: 'switch' | 'logout' }
interface AuthContextValue extends AuthState {
  login: (loginId: string, password: string) => Promise<void>
  /** Your own password; afterwards the profile is read again (a forced change unlocks the workspaces). */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  logout: (intent?: 'switch' | 'logout') => Promise<void>
  /** Sets your own reminder email; blank clears it. */
  saveEmail: (email: string) => Promise<void>
  switchRole: (role: Role) => Promise<Profile>
  has: (permission: string) => boolean
}
const Context = createContext<AuthContextValue | null>(null)

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, { credentials: 'same-origin', ...init, headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers } })
}

export function AuthProvider({ children, initialProfile }: { children: ReactNode; initialProfile?: Profile | null }) {
  const [auth, setAuth] = useState<AuthState>(initialProfile
    ? { status: 'signed-in', profile: initialProfile }
    : { status: initialProfile === null ? 'signed-out' : 'loading', profile: null })

  // The server ended the session mid-use: back to the sign-in, and ask again whether this device is still approved
  // (a revoked or changed device gets the request screen instead).
  const { recheck } = useDevice()
  const status = useRef(auth.status)
  const roleChannel = useRef<BroadcastChannel | null>(null)
  const profileRevision = useRef(0)
  status.current = auth.status
  useEffect(() => {
    const ended = () => {
      if (status.current !== 'signed-in') return
      status.current = 'signed-out'
      if (auth.profile) clearMessagesForUser(auth.profile.user.id)
      setAuth({ status: 'signed-out', profile: null })
      void recheck()
    }
    window.addEventListener(SESSION_ENDED, ended)
    return () => window.removeEventListener(SESSION_ENDED, ended)
  }, [recheck, auth.profile])

  useEffect(() => {
    if (initialProfile !== undefined) return
    let live = true
    request('/api/auth/me').then(async (response) => {
      if (!live) return
      setAuth(response.ok ? { status: 'signed-in', profile: await response.json() as Profile } : { status: 'signed-out', profile: null })
    }).catch(() => { if (live) setAuth({ status: 'signed-out', profile: null }) })
    return () => { live = false }
  }, [initialProfile])

  // The device proof goes with every sign-in; the server decides whether the lock needs it.
  const login = async (loginId: string, password: string) => {
    const device = await loginProof()
    const response = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ loginId, password, ...(device ? { device } : {}) }) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new AuthError(body?.error ?? 'Sign-in failed.', body?.code)
    clearMessagesForUser('signed-out')
    setAuth({ status: 'signed-in', profile: body as Profile })
  }
  const changePassword = async (currentPassword: string, newPassword: string) => {
    const response = await request('/api/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new AuthError(body?.error ?? 'Could not change the password.', body?.code)
    }
    const me = await request('/api/auth/me')
    if (me.ok) setAuth({ status: 'signed-in', profile: await me.json() as Profile })
  }
  const logout = async (intent: 'switch' | 'logout' = 'logout') => {
    const response = await request('/api/auth/logout', { method: 'POST' })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new Error(body?.error ?? 'Could not end this session. Please try again.')
    }
    if (auth.profile) { clearDirectorDrafts(auth.profile.user.id); clearMessagesForUser(auth.profile.user.id) }
    setAuth({ status: 'signed-out', profile: null, signOutIntent: intent })
  }
  const saveEmail = async (email: string) => {
    const response = await request('/api/auth/me/email', { method: 'PUT', body: JSON.stringify({ email: email.trim() }) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(response.status === 400 ? 'Enter a valid email address.' : body?.error ?? 'Could not save the email.')
    setAuth((current) => ({ ...current, profile: body as Profile }))
  }
  const switchRole = async (role: Role) => {
    const response = await request('/api/auth/active-role', { method: 'PUT', body: JSON.stringify({ role }) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new AuthError(body?.error ?? 'Could not switch role.', body?.code)
    const profile = body as Profile
    profileRevision.current += 1
    setAuth({ status: 'signed-in', profile })
    try { roleChannel.current?.postMessage('changed') } catch { /* Other tabs refresh on focus. */ }
    return profile
  }
  useEffect(() => {
    if (initialProfile !== undefined) return
    const refreshProfile = () => {
      if (status.current !== 'signed-in') return
      const revision = profileRevision.current
      void request('/api/auth/me').then(async (response) => {
        if (response.ok) {
          const profile = await response.json() as Profile
          if (profileRevision.current === revision) setAuth({ status: 'signed-in', profile })
        }
      }).catch(() => undefined)
    }
    let channel: BroadcastChannel | undefined
    try { channel = new BroadcastChannel('denso-role-switch'); channel.onmessage = refreshProfile; roleChannel.current = channel } catch { /* Focus still refreshes. */ }
    window.addEventListener('focus', refreshProfile)
    return () => { channel?.close(); roleChannel.current = null; window.removeEventListener('focus', refreshProfile) }
  }, [initialProfile])
  return <Context.Provider value={{ ...auth, login, changePassword, logout, saveEmail, switchRole, has: (permission) => !!auth.profile?.permissions.includes(permission) }}>{children}</Context.Provider>
}

export function useAuth() {
  const value = useContext(Context)
  if (!value) throw new Error('AuthProvider is missing.')
  return value
}

export function useOptionalAuth() { return useContext(Context) }
