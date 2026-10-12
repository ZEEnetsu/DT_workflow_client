import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { clearDirectorDrafts } from '../features/director/project-draft'

export type Role = 'admin' | 'director' | 'designer' | 'ppc' | 'mechanist' | 'quality' | 'assembly' | 'electrical'
export interface Profile {
  /** `email` receives the daily reminder digest; null when not set. */
  user: { id: string; loginId: string; displayName: string; email?: string | null; roles: Role[] }
  permissions: string[]
  workspaces: { key: string; label: string; path: string }[]
  comingSoon: { role: Role; label: string }[]
}

type AuthState = { status: 'loading' | 'signed-out' | 'signed-in'; profile: Profile | null; signOutIntent?: 'switch' | 'logout' }
interface AuthContextValue extends AuthState {
  login: (loginId: string, password: string) => Promise<void>
  logout: (intent?: 'switch' | 'logout') => Promise<void>
  /** Sets your own reminder email; blank clears it. */
  saveEmail: (email: string) => Promise<void>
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

  useEffect(() => {
    if (initialProfile !== undefined) return
    let live = true
    request('/api/auth/me').then(async (response) => {
      if (!live) return
      setAuth(response.ok ? { status: 'signed-in', profile: await response.json() as Profile } : { status: 'signed-out', profile: null })
    }).catch(() => { if (live) setAuth({ status: 'signed-out', profile: null }) })
    return () => { live = false }
  }, [initialProfile])

  const login = async (loginId: string, password: string) => {
    const response = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ loginId, password }) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error ?? 'Sign-in failed.')
    setAuth({ status: 'signed-in', profile: body as Profile })
  }
  const logout = async (intent: 'switch' | 'logout' = 'logout') => {
    const response = await request('/api/auth/logout', { method: 'POST' })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new Error(body?.error ?? 'Could not end this session. Please try again.')
    }
    if (auth.profile) clearDirectorDrafts(auth.profile.user.id)
    setAuth({ status: 'signed-out', profile: null, signOutIntent: intent })
  }
  const saveEmail = async (email: string) => {
    const response = await request('/api/auth/me/email', { method: 'PUT', body: JSON.stringify({ email: email.trim() }) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(response.status === 400 ? 'Enter a valid email address.' : body?.error ?? 'Could not save the email.')
    setAuth((current) => ({ ...current, profile: body as Profile }))
  }
  return <Context.Provider value={{ ...auth, login, logout, saveEmail, has: (permission) => !!auth.profile?.permissions.includes(permission) }}>{children}</Context.Provider>
}

export function useAuth() {
  const value = useContext(Context)
  if (!value) throw new Error('AuthProvider is missing.')
  return value
}
