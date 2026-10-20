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

const seed = createSeedState()
const [first, second] = seed.machines
const profile = (roles: Profile['user']['roles'], email: string | null = null): Profile => ({ user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', email, roles }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] })
const item = (id: string, extra: Partial<NotificationItem>): NotificationItem => ({ id, role: 'ppc', kind: 'update', type: 'drawings-ready', severity: 'info', title: `Title ${id}`, body: `Body ${id}`, link: '/ppc', machineCode: null, createdAt: '2026-10-12T04:30:00.000Z', read: false, ...extra })
const items = [
  item('n1', { kind: 'reminder', type: 'rfq-no-quote', severity: 'warning', title: 'No quote from Apex Precision yet', link: '/ppc/quotations', machineCode: second.code }),
  item('n2', { title: `Drawings ready on ${first.code}`, machineCode: first.code }),
  item('n3', { title: 'Older update', read: true }),
]
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // A machine picked in an earlier test would win over the workspace's selection.
  window.localStorage.clear()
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
const api = () => vi.fn(async (url: string, init?: RequestInit) => String(url).startsWith('/api/notifications') ? (init?.method === 'POST' ? response({ ok: true }) : response({ unread: 2, items })) : response(seed))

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
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => String(url).startsWith('/api/notifications') ? (init?.method === 'POST' ? response({ ok: true }) : response({ unread: 1, items: [returns] })) : response(seed))
    await render(profile(['ppc']), fetcher)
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
    await render(profile(['admin']), fetcher)
    expect(button('Notifications')).toBeUndefined()
    expect(fetcher.mock.calls.some(([url]) => String(url).startsWith('/api/notifications'))).toBe(false)
  })
})
