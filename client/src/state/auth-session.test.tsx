// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SESSION_ENDED } from '../features/device/device-session'
import { AuthProvider, useAuth, type Profile } from './auth'

const profile: Profile = { user: { id: 'u', loginId: 'ppc', displayName: 'PPC', roles: ['ppc'] }, permissions: [], workspaces: [], comingSoon: [] }
function Status() { return <span>{useAuth().status}</span> }

let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

describe('a session the server ends', () => {
  it('signs the browser out so the sign-in (or the request screen) shows', async () => {
    await act(async () => root.render(<AuthProvider initialProfile={profile}><Status /></AuthProvider>))
    expect(host.textContent).toBe('signed-in')
    await act(async () => { window.dispatchEvent(new Event(SESSION_ENDED)) })
    expect(host.textContent).toBe('signed-out')
  })
})
