// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationBell } from './NotificationBell'
import { DemoProvider, useDemo } from '../../state/store'
import { AuthProvider, type Profile } from '../../state/auth'
import { createSeedState } from '../../data/demo'
import type { NotificationItem } from '../../lib/notifications-api'

// jsdom has no Web Audio: a chime that records what it was asked to play.
const chime = vi.hoisted(() => ({ ready: Promise.resolve(), arm: vi.fn(), canPlay: () => true, play: vi.fn((_tone: string) => true) }))
vi.mock('./chime', () => ({ pageChime: () => chime }))

const seed = createSeedState()
const [first, second] = seed.machines
const profile = (roles: Profile['user']['roles'], email: string | null = null): Profile => ({ user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', email, roles }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] })
const item = (id: string, extra: Partial<NotificationItem>): NotificationItem => ({ id, role: 'ppc', kind: 'update', type: 'drawings-ready', severity: 'info', title: `Title ${id}`, body: `Body ${id}`, link: '/ppc', machineCode: null, createdAt: '2026-10-12T04:30:00.000Z', read: false, ...extra })
const items = [
  item('n1', { kind: 'reminder', type: 'rfq-no-quote', severity: 'warning', title: 'No quote from Apex Precision yet', link: '/ppc/quotations', machineCode: second.code }),
  item('n2', { title: `Drawings ready on ${first.code}`, machineCode: first.code }),
  item('n3', { title: 'Older update', read: true }),
]
const response = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } })
const flush = async () => { await act(async () => { for (let round = 0; round < 3; round++) await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // A machine picked in an earlier test would win over the workspace's selection.
  window.localStorage.clear()
  chime.play.mockClear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const button = (label: string) => [...host.querySelectorAll('button')].find((node) => node.textContent?.includes(label) || node.getAttribute('aria-label')?.startsWith(label))!

function Where() {
  const location = useLocation()
  const { state } = useDemo()
  return <output data-testid="where">{location.pathname}|{state.selectedMachineCode}</output>
}
async function render(user: Profile, fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={['/ppc']}><AuthProvider initialProfile={user}><DemoProvider initialState={{ ...seed, selectedMachineCode: first.code }} initialReady>
    <NotificationBell /><Routes><Route path="*" element={<Where />} /></Routes>
  </DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
}
/** The notification routes with their own read state: a new ETag whenever the list changes, 304 for the current one. */
function api(initial: NotificationItem[] = items) {
  let list = initial
  let version = 1
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('/api/notifications')) return response(seed)
    if (init?.method === 'POST') {
      const ids: string[] = String(url).endsWith('/read-all') ? list.map((each) => each.id) : JSON.parse(String(init.body)).ids
      list = list.map((each) => ids.includes(each.id) ? { ...each, read: true } : each)
      version++
      return response({ ok: true })
    }
    const etag = `W/"v${version}"`
    if ((init?.headers as Record<string, string> | undefined)?.['If-None-Match'] === etag) return new Response(null, { status: 304 })
    return response({ unread: list.filter((each) => !each.read).length, items: list }, { ETag: etag })
  })
  return Object.assign(fetcher, { arrive(...added: NotificationItem[]) { list = [...added, ...list]; version++ } })
}
const reload = async () => { await act(async () => button('Notifications').click()); await flush() }
const status = () => host.querySelector('[role="status"]')!.textContent

describe('notification bell', () => {
  it('shows the unread count, lists reminders before updates, and opens the work on the right machine', async () => {
    const fetcher = api()
    await render(profile(['ppc']), fetcher)
    expect(button('Notifications').getAttribute('aria-label')).toBe('Notifications, 2 unread')
    expect(button('Notifications').textContent).toBe('2')
    await act(async () => button('Notifications').click())
    const panel = host.querySelector('#notification-panel')!
    expect(panel.textContent).toMatch(/Needs attention.*No quote from Apex Precision yet.*Updates.*Drawings ready/)
    expect(panel.textContent).toContain('Add a reminder email')

    await act(async () => button('No quote from Apex Precision yet').click())
    await flush()
    expect(fetcher).toHaveBeenCalledWith('/api/notifications/read', expect.objectContaining({ method: 'POST', body: JSON.stringify({ ids: ['n1'] }) }))
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe(`/ppc/quotations|${second.code}`)
    expect(host.querySelector('#notification-panel')).toBeNull()
    expect(button('Notifications').getAttribute('aria-label')).toBe('Notifications, 1 unread')
  })

  it('keeps the selected machine for notices about pages that cover every machine', async () => {
    const returns = item('n4', { type: 'quality-return', severity: 'warning', title: `Quality returns on ${second.code}`, link: '/ppc/quality-returns', machineCode: second.code })
    await render(profile(['ppc']), api([returns]))
    await act(async () => button('Notifications').click())
    await act(async () => button(`Quality returns on ${second.code}`).click())
    await flush()
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe(`/ppc/quality-returns|${first.code}`)
  })

  it('marks everything read at once', async () => {
    const fetcher = api()
    await render(profile(['designer'], 'priya@denso.test'), fetcher)
    await act(async () => button('Notifications').click())
    expect(host.querySelector('#notification-panel')!.textContent).not.toContain('Add a reminder email')
    await act(async () => button('Mark all read').click())
    await flush()
    expect(fetcher).toHaveBeenCalledWith('/api/notifications/read-all', expect.objectContaining({ method: 'POST' }))
    expect(button('Notifications').getAttribute('aria-label')).toBe('Notifications')
    expect(button('Mark all read')).toBeUndefined()
  })

  it('stays hidden for roles without notifications', async () => {
    const fetcher = api()
    await render(profile(['developer']), fetcher)
    expect(button('Notifications')).toBeUndefined()
    expect(fetcher.mock.calls.some(([url]) => String(url).startsWith('/api/notifications'))).toBe(false)
  })

  it('sounds and announces notices that arrive, but not the ones already there', async () => {
    const fetcher = api()
    await render(profile(['ppc']), fetcher)
    expect(chime.arm).toHaveBeenCalled()
    expect(chime.play).not.toHaveBeenCalled()
    expect(status()).toBe('')

    fetcher.arrive(item('n5', { title: 'Drawings ready on 5071' }))
    await reload()
    expect(chime.play.mock.calls).toEqual([['normal']])
    expect(status()).toBe('New notification: Drawings ready on 5071')
    expect(button('Notifications').getAttribute('aria-label')).toBe('Notifications, 3 unread')

    // Nothing new: the server answers 304, nothing sounds and no error shows.
    await reload()
    await reload()
    expect(fetcher.mock.results.length).toBeGreaterThan(0)
    expect(await (fetcher.mock.results.at(-1)!.value as Promise<Response>).then((answer) => answer.status)).toBe(304)
    expect(chime.play).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('uses the urgent tone for overdue and failed work, and stays quiet when switched off on this device', async () => {
    const fetcher = api()
    await render(profile(['ppc']), fetcher)
    window.localStorage.setItem('dt.notify.sound.v1.u', 'off')
    fetcher.arrive(item('n6', {}), item('n7', {}))
    await reload()
    expect(chime.play).not.toHaveBeenCalled()
    expect(status()).toBe('2 new notifications')

    window.localStorage.setItem('dt.notify.sound.v1.u', 'on')
    fetcher.arrive(item('n8', { kind: 'reminder', severity: 'danger', title: 'Order email failed' }))
    await act(async () => button('Notifications').click())
    await reload()
    expect(chime.play.mock.calls).toEqual([['urgent']])
  })

  it('shows a load failure without sounding, and recovers on the next answer', async () => {
    const fetcher = api()
    await render(profile(['ppc']), fetcher)
    fetcher.mockImplementationOnce(async () => new Response('{}', { status: 500 }))
    await reload()
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('Could not load notifications. Retrying shortly.')
    await act(async () => button('Notifications').click())
    await reload()
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(chime.play).not.toHaveBeenCalled()
  })
})
