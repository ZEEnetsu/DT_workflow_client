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
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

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

it('lets a Director choose a business role without changing the signed-in name', async () => {
  const director = { ...profile(['director']), user: { ...profile(['director']).user, displayName: 'Asha Director', loginId: 'director' }, activeRole: 'director' as const }
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ...director, activeRole: 'ppc', permissions: ['parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }] }), { headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  await openMenu(director)
  const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label))!
  await act(async () => button('Switch role').click())
  const choices = () => [...host.querySelectorAll('[aria-label="Director role choices"] [role="radio"]')]
  expect(choices().map((item) => item.textContent)).toEqual(['Director', 'Designer', 'PPC', 'Electrical Head', 'Purchase Major', 'Purchase Minor', 'Quality', 'Assembly', 'Job floor'])
  expect(choices().find((item) => item.getAttribute('aria-checked') === 'true')?.textContent).toBe('Director')
  // Under the name: the role, and the role worked as when it is another one.
  expect(host.querySelector('.am-who')!.textContent).toBe('Asha DirectorDirector')
  expect(host.querySelector('.am-head')!.getAttribute('title')).toBe('Login ID: director')
  expect(host.querySelector('.am-tags')).toBeNull()
  expect(button('Developer')).toBeUndefined()
  await act(async () => (choices().find((item) => item.textContent === 'PPC') as HTMLButtonElement).click())
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/active-role', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ role: 'ppc' }) }))
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Account options"]')!.click())
  expect(host.querySelector('.am-who small')!.textContent).toBe('Director as PPC')
  expect(host.textContent).not.toContain('Working as PPC')
})

it('names every role of a login with several, under the name', async () => {
  await openMenu(profile(['quality', 'assembly']))
  expect(host.querySelector('.am-who small')!.textContent).toBe('Quality and Assembly')
})

it('shows a staff login its reminder email from the employee record, without editing it here', async () => {
  const staff: Profile = { ...profile(['ppc']), user: { ...profile(['ppc']).user, email: 'ravi@denso.in', employeeId: 'e1' } }
  await openMenu(staff)
  expect(host.textContent).toContain('ravi@denso.in')
  expect(host.textContent).toContain('From your employee record. Ask the Director to change it.')
  expect([...host.querySelectorAll('button')].some((item) => item.textContent?.startsWith('Reminder email'))).toBe(false)
  await act(async () => root.unmount()); root = createRoot(host)
  await openMenu(profile(['ppc']))
  expect([...host.querySelectorAll('button')].some((item) => item.textContent?.startsWith('Reminder email'))).toBe(true)
})

it('groups the menu: who, preferences with theme and rows, and Log out without Switch account', async () => {
  const onTheme = vi.fn()
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile(['ppc'])}><AccountMenu theme="light" onTheme={onTheme} /></AuthProvider></MemoryRouter>))
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Account options"]')!.click())
  expect(host.querySelector('.am-who')!.textContent).toBe('ppc userPPC')
  expect(host.querySelector('.am-tags')).toBeNull()
  expect([...host.querySelectorAll('section')].map((item) => item.getAttribute('aria-label'))).toEqual(['Preferences'])
  const radios = (name: string) => [...host.querySelectorAll(`[role="radiogroup"]`)].find((group) => group.previousElementSibling?.textContent === name)!.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  expect([...radios('Theme')].map((item) => `${item.textContent}:${item.getAttribute('aria-checked')}`)).toEqual(['Light:true', 'Dark:false'])
  await act(async () => radios('Theme')[1].click())
  expect(onTheme).toHaveBeenCalledWith(radios('Theme')[1])
  await act(async () => radios('Theme')[0].click())
  expect(onTheme).toHaveBeenCalledTimes(1)
  expect([...radios('Rows')].map((item) => item.textContent)).toEqual(['Compact', 'Spacious'])
  const buttons = [...host.querySelectorAll('button')].map((item) => item.textContent)
  expect(buttons).toContain('Log out')
  expect(buttons).not.toContain('Switch account')
})
