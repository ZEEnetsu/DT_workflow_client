// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider } from '../../state/auth'
import { floorView } from './floor-fixtures'
import { ShopFloorApp } from './ShopFloorApp'

const profile = { user: { id: 'floor', loginId: 'job-floor', displayName: 'Job floor', roles: ['shopfloor' as const] }, permissions: ['shopfloor:read', 'shopfloor:write', 'drawings:read'],
  workspaces: [{ key: 'shopfloor', label: 'Job floor', path: '/floor' }], comingSoon: [], activeRole: 'shopfloor' as const }
let host: HTMLDivElement, root: Root, calls: { path: string; body?: Record<string, unknown> }[]

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  calls = []
  let event = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url), body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, body })
    const data = path === '/api/shop-floor' ? floorView() : path.endsWith('/call') ? { ok: true } : { eventId: `00000000-0000-4000-8000-00000000000${++event}`, undoable: true, view: floorView() }
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const render = () => act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><ShopFloorApp /></AuthProvider></MemoryRouter>))
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
const press = (match: (button: HTMLButtonElement) => boolean, label: string) => act(async () => { const found = buttons().find(match); expect(found, label).toBeTruthy(); found!.click() })
const byText = (text: string) => press((button) => button.textContent?.trim() === text || button.getAttribute('aria-label') === text, text)
const starting = (text: string) => press((button) => !!button.textContent?.trim().startsWith(text), text)
const sent = (ending: string) => calls.filter((call) => call.path.endsWith(ending))

it('lists the planned machinists as big tiles and the quick-job people as helpers', async () => {
  await render()
  const tiles = [...host.querySelectorAll('.sf-tile')].map((tile) => tile.getAttribute('aria-label'))
  expect(tiles).toEqual(['Arjun, CNC-1', 'Rohan, CNC-2'])
  expect(host.querySelector('.sf-helpers')?.textContent).toContain('Sana and anyone free take the quick jobs.')
  expect(host.textContent).toContain('VMC-1 is waiting for this')
  expect(host.textContent).toContain('Kavya recorded pieces on 5069-001-020')
})

it('asks whether the quick job before was done, and by whom, before starting', async () => {
  await render()
  await byText('Rohan, CNC-2')
  expect(host.querySelector('.sf-now')?.textContent).toContain('5069-001-003')
  await starting('Start 5069-001-003')
  const dialog = () => document.querySelector('dialog[open]')!
  expect(dialog().textContent).toContain('Before Rohan starts: was the tapping done?')
  await starting('Yes, it is done')
  expect(buttons().find((button) => button.textContent?.includes('Choose an answer'))?.disabled).toBe(true)
  await press((button) => button.classList.contains('sf-face') && !!button.textContent?.includes('Sana'), 'Sana')
  await starting('Mark done by Sana · start')
  expect(calls.filter((call) => call.body).map((call) => [call.path, call.body])).toEqual([
    ['/api/shop-floor/quick', { key: 'm/op-2', machinistId: 'sa', action: 'Done' }],
    ['/api/shop-floor/action', { key: 'm/op-3', machinistId: 'ro', action: 'Start', expectedStatus: 'Queued' }],
  ])
})

it('holds the machine with a one-tap reason and can undo it from the toast', async () => {
  await render()
  await byText('Arjun, CNC-1')
  await starting('Hold')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Why is CNC-1 stopping?')
  await starting('Tool change')
  expect(sent('/action')[0]?.body).toEqual({ key: 'p/op-1', machinistId: 'ar', action: 'Pause', expectedStatus: 'Running', holdReason: 'Tool change' })
  expect(document.querySelector('.sf-toasts')?.textContent).toContain('CNC-1 on hold · Tool change')
  await byText('Undo')
  expect(sent('/undo')[0]?.body).toEqual({ eventId: '00000000-0000-4000-8000-000000000001' })
})

it('needs who did a quick job before it is marked done, and calls PPC with a reason', async () => {
  await render()
  await starting('Open quick jobs')
  const card = [...host.querySelectorAll('.sf-qcard')].find((item) => item.getAttribute('aria-label') === 'Drilling M/C · 5069-001-016')!
  await act(async () => [...card.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Done')!.click())
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Who did the drilling?')
  expect(buttons().find((button) => button.textContent?.includes('Choose who'))?.disabled).toBe(true)
  await press((button) => button.classList.contains('sf-face') && !!button.textContent?.includes('Arjun'), 'Arjun')
  await starting('Done by Arjun')
  expect(sent('/quick')[0]?.body).toEqual({ key: 'q/op-2', machinistId: 'ar', action: 'Done' })
  await starting('Call PPC')
  await starting('Machine breakdown')
  await press((button) => button.classList.contains('sf-face') && !!button.textContent?.includes('Rohan'), 'Rohan')
  await starting('Call PPC · Machine breakdown')
  expect(sent('/call')[0]?.body).toEqual({ machinistId: 'ro', reason: 'Machine breakdown' })
})
