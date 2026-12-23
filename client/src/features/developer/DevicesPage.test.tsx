// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { DevicesPage } from './DevicesPage'
import type { DeviceRow, Overview } from './developer-api'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const fingerprint = { platform: 'Windows', cores: '8', memory: '8', gpuVendor: 'Intel', gpuRenderer: 'UHD 620', touchPoints: '0', colorDepth: '24', timezone: 'Asia/Calcutta', screen: '1920x1080', pixelRatio: '1', languages: 'en-IN', browser: 'Chrome 141', canvas: 'ab12' }
const device = (patch: Partial<DeviceRow>): DeviceRow => ({
  id: 'd1', name: null, status: 'pending', summary: 'Chrome 141 · Windows', requesterName: 'Ravi', requesterNote: 'PPC desk 2', requestCode: 'K7P-4QX', requestExpiresAt: '2026-11-01T09:00:00Z',
  fingerprint, changes: [], firstIp: '203.0.113.7', lastIp: '203.0.113.7', userAgent: 'Chrome', lastSeenAt: '2026-10-31T09:00:00Z', lastSignInAt: null, createdAt: '2026-10-31T09:00:00Z',
  approvedAt: null, approvedBy: null, revokedAt: null, accountIds: [], seenAccountIds: [], unused: false, ...patch,
})
const overview: Overview = {
  mode: 'watch', currentDeviceId: null,
  devices: [device({}), device({ id: 'd2', status: 'changed', name: 'QA tablet', requestCode: 'ABC-123', accountIds: ['u2'], changes: [{ key: 'cores', label: 'CPU cores', from: '8', to: '16', locking: true }] })],
  accounts: [
    { id: 'u1', loginId: 'ravi.ppc', displayName: 'Ravi Kumar', roles: ['ppc'], status: 'active' },
    { id: 'u2', loginId: 'anil.qa', displayName: 'Anil', roles: ['quality'], status: 'active' },
    { id: 'u0', loginId: 'dev2', displayName: 'Other Developer', roles: ['developer'], status: 'active' },
  ],
}
const developer: Profile = { user: { id: 'me', loginId: 'zee', displayName: 'Zee', roles: ['developer'] }, permissions: ['devices:manage', 'users:read', 'security:read'], workspaces: [], comingSoon: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.unstubAllGlobals() })

const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('Developer devices page', () => {
  it('lists requests by code, approves one with a name and accounts, and keeps another Developer locked', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/developer/devices') return json(overview)
      if (url.startsWith('/api/developer/log')) return json({ total: 0, rows: [] })
      if (url === '/api/developer/devices/d1/approve') return json({ ...device({}), status: 'approved', name: JSON.parse(String(init!.body)).name })
      throw new Error(`Unexpected ${url}`)
    })
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/developer/devices']}><AuthProvider initialProfile={developer}><DevicesPage /></AuthProvider></MemoryRouter>))
    expect(host.textContent).toContain('Watch mode: devices are recorded and nobody is blocked')
    expect(host.querySelector('tbody')!.textContent).toContain('K7P-4QX')
    expect(host.querySelector('tbody')!.textContent).toContain('PPC desk 2')

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Open Ravi"]')!.click())
    const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(drawer.getAttribute('aria-label')).toBe('Device Ravi')
    const locked = [...drawer.querySelectorAll<HTMLLabelElement>('label')].find((label) => label.textContent?.includes('Other Developer'))!
    expect(locked.querySelector('input')!.disabled).toBe(true)
    await type(drawer.querySelector<HTMLInputElement>('input[placeholder="e.g. PPC desk 2"]')!, 'PPC desk 2')
    const ravi = [...drawer.querySelectorAll<HTMLLabelElement>('label')].find((label) => label.textContent?.includes('ravi.ppc'))!
    await act(async () => ravi.querySelector('input')!.click())
    await act(async () => [...drawer.querySelectorAll('button')].find((button) => button.textContent === 'Approve')!.click())
    const call = fetcher.mock.calls.find(([url]) => url === '/api/developer/devices/d1/approve')!
    expect(JSON.parse(String(call[1]!.body))).toEqual({ name: 'PPC desk 2', accountIds: ['u1'] })
    expect(said()).toContain('PPC desk 2 approved.')
  })

  it('shows what changed on a device waiting for re-approval', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/developer/devices' ? json(overview) : json({ total: 0, rows: [] })))
    await act(async () => root.render(<MemoryRouter initialEntries={['/developer/devices?tab=changed']}><AuthProvider initialProfile={developer}><DevicesPage /></AuthProvider></MemoryRouter>))
    expect(host.querySelector('tbody')!.textContent).toContain('CPU cores: 8 → 16')
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Open QA tablet"]')!.click())
    const drawer = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(drawer.textContent).toContain('What changed since approval')
    expect([...drawer.querySelectorAll('button')].some((button) => button.textContent === 'Re-approve')).toBe(true)
  })
})
