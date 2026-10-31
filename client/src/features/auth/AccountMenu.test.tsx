// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountMenu } from './AccountMenu'
import { AuthProvider, type Profile } from '../../state/auth'

const chime = vi.hoisted(() => ({ play: vi.fn((_tone: string, _options?: { preview?: boolean }) => true) }))
vi.mock('../notifications/chime', () => ({ pageChime: () => chime }))

const profile = (roles: Profile['user']['roles']): Profile => ({ user: { id: 'u7', loginId: 'ppc', displayName: 'ppc user', email: null, roles }, permissions: [], workspaces: [], comingSoon: [] })
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.localStorage.clear()
  chime.play.mockClear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

async function openMenu(user: Profile) {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={user}><AccountMenu /></AuthProvider></MemoryRouter>))
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Account options"]')!.click())
  return () => host.querySelector<HTMLButtonElement>('[role="switch"]')
}

describe('notification sound switch', () => {
  it('is on by default, remembers off for this person, and previews the chime when switched back on', async () => {
    const sound = await openMenu(profile(['ppc']))
    expect(sound()!.getAttribute('aria-checked')).toBe('true')
    expect(sound()!.textContent).toContain('Notification sound')

    await act(async () => sound()!.click())
    expect(sound()!.getAttribute('aria-checked')).toBe('false')
    expect(window.localStorage.getItem('dt.notify.sound.v1.u7')).toBe('off')
    expect(chime.play).not.toHaveBeenCalled()

    await act(async () => sound()!.click())
    expect(window.localStorage.getItem('dt.notify.sound.v1.u7')).toBe('on')
    expect(chime.play.mock.calls).toEqual([['normal', { preview: true }]])
  })

  it('follows a change made in another tab', async () => {
    const sound = await openMenu(profile(['ppc']))
    window.localStorage.setItem('dt.notify.sound.v1.u7', 'off')
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'dt.notify.sound.v1.u7' })) })
    expect(sound()!.getAttribute('aria-checked')).toBe('false')
  })

  it('is not offered to roles without notifications', async () => {
    const sound = await openMenu(profile(['developer']))
    expect(sound()).toBeNull()
  })
})
