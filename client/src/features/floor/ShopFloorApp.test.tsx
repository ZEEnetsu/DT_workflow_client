// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider } from '../../state/auth'
import { floorView } from './floor-fixtures'
import type { FloorView } from './floor-api'
import { ShopFloorApp } from './ShopFloorApp'

const profile = { user: { id: 'floor', loginId: 'job-floor', displayName: 'Job floor', roles: ['shopfloor' as const] }, permissions: ['shopfloor:read', 'shopfloor:write', 'drawings:read'],
  workspaces: [{ key: 'shopfloor', label: 'Job floor', path: '/floor' }], comingSoon: [], activeRole: 'shopfloor' as const }
let host: HTMLDivElement, root: Root, calls: { path: string; body?: Record<string, unknown> }[]

/** The last operations: marking them done sends the batch to Quality, which the screen cannot undo. */
const LAST = new Set(['a/op-1', 'z/op-2', 'k/op-1'])
let failing = '', currentView: FloorView

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  calls = []; failing = ''; currentView = floorView()
  let event = 0
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url), body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, body })
    if (path === '/api/shop-floor') return json(currentView)
    if (path.endsWith('/call')) return json({ ok: true })
    if (path.endsWith('/undo')) return json({ view: floorView() })
    if (body?.key === failing) return json({ error: 'This part changed. The screen has been refreshed.' }, 409)
    if (path.endsWith('/take')) currentView = { ...currentView, jobs: currentView.jobs.map((job) => job.key === body.key ? { ...job, status: 'Running', takenBy: body.machinistId, takenByName: currentView.people.find((person) => person.id === body.machinistId)?.name } : job) }
    return json({ eventId: `00000000-0000-4000-8000-00000000000${++event}`, undoable: !LAST.has(body?.key), view: currentView })
  }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const render = () => act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><ShopFloorApp /></AuthProvider></MemoryRouter>))
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
const press = (match: (button: HTMLButtonElement) => boolean, label: string) => act(async () => { const found = buttons().find(match); expect(found, label).toBeTruthy(); found!.click() })
const byLabel = (label: string) => press((button) => button.getAttribute('aria-label') === label, label)
const starting = (text: string) => press((button) => !!button.textContent?.trim().startsWith(text), text)
const face = (name: string) => press((button) => button.classList.contains('sf-face') && !!button.textContent?.includes(name), name)
const sent = (ending: string) => calls.filter((call) => call.path.endsWith(ending))
const dialog = () => document.querySelector('dialog[open]')
const toasts = () => document.querySelector('.sf-toasts')!

it('shows only the header and a fixed block per machine, with the parts that have reached it', async () => {
  await render()
  expect([...host.querySelectorAll('.sf-block')].map((block) => block.getAttribute('aria-label'))).toEqual([
    'CNC-1, CNC, Arjun, 2 parts', 'CNC-2, CNC, Rohan, 0 parts', 'VMC-1, VMC, Meera, 1 part', 'LATHE-1, Lathe, no machinist, 1 part', 'MILL-1, Milling, Rohan, 0 parts',
    'DRILLING-1, quick job, anyone free, 1 part', 'TAP-1, quick job, anyone free, 1 part',
  ])
  const cnc = host.querySelector('.sf-block')!
  expect([...cnc.querySelectorAll('.sf-row')].map((row) => [row.querySelector('.sf-pn')?.textContent, row.querySelector('.sf-pname')?.textContent,
    row.querySelector('.sf-qty')?.getAttribute('aria-label'), row.querySelector('.sf-pri')?.textContent ?? ''])).toEqual([
    ['5069-001-001', 'Base plate', '4 pieces', 'Urgent'], ['5069-001-004', 'Clamp plate', '8 pieces', 'High']])
  // A drawing button only where the part has a drawing.
  expect(cnc.querySelectorAll('[aria-label^="Drawing of"]')).toHaveLength(1)
  for (const gone of ['Tap your name', 'Hold', 'Latest on the floor', 'auto-hold']) expect(host.textContent).not.toContain(gone)
  expect(host.querySelector('.sf-bar')?.textContent).toContain('Call PPC')
  expect(host.textContent).toContain('No machinist · PPC sets one in Machine settings')
  expect(host.textContent).toContain('Nothing here now')
})

it("asks before a part is marked done for the machine's machinist, then offers Undo", async () => {
  await render()
  await byLabel('Mark done: 5069-001-001 Base plate')
  expect(dialog()?.querySelector('h2')?.textContent).toBe('Is 5069-001-001 done on CNC-1?')
  expect(dialog()?.textContent).toContain('Arjun')
  expect(dialog()?.textContent).toContain('OP 1 of 2')
  expect(dialog()?.textContent).toContain('Goes next to OP 2 on VMC-1 · Meera')
  expect(sent('/done')).toHaveLength(0)
  await starting('Yes, done')
  expect(sent('/done')[0]?.body).toEqual({ key: 'p/op-1', machinistId: 'ar', expectedStatus: 'Running' })
  expect(dialog()).toBeNull()
  expect(toasts().textContent).toContain('5069-001-001 done on CNC-1 · next OP 2 on VMC-1 · Meera')
  await press((button) => button.textContent === 'Undo', 'Undo')
  expect(sent('/undo')[0]?.body).toEqual({ eventId: '00000000-0000-4000-8000-000000000001' })
})

it('warns that the last operation goes to Quality, and that cannot be undone', async () => {
  await render()
  await byLabel('Mark done: 5069-001-020 Cover')
  expect(dialog()?.textContent).toContain("Last operation: all 6 pcs go to Quality for inspection. This can't be undone from the screen.")
  // Not yet is focused first on the last operation.
  expect(document.activeElement?.textContent).toBe('Not yet')
  await starting('Yes, send to Quality')
  expect(sent('/done')[0]?.body).toEqual({ key: 'z/op-2', machinistId: 'me', expectedStatus: 'Running' })
  expect(toasts().textContent).toContain('5069-001-020 done on VMC-1 · sent to Quality')
  expect(buttons().some((button) => button.textContent === 'Undo')).toBe(false)
})

it('requires a worker to take a quick job before it can be marked done', async () => {
  await render()
  await byLabel('Take job: 5069-001-003 Motor flange')
  expect(dialog()?.querySelector('h2')?.textContent).toBe('Take 5069-001-003 on TAP-1')
  await starting('Take job and start timer')
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('Choose a worker.')
  expect(sent('/done')).toHaveLength(0)
  await face('Sana')
  expect(dialog()?.querySelector('[role="alert"]')).toBeNull()
  await starting('Take job and start timer')
  expect(sent('/take')[0]?.body).toEqual({ key: 'm/op-2', machinistId: 'sa', expectedStatus: 'Queued' })
  await byLabel('Mark done: 5069-001-003 Motor flange')
  await starting('Yes, done')
  expect(sent('/done')[0]?.body).toEqual({ key: 'm/op-2', machinistId: 'sa', expectedStatus: 'Running' })
})

it('keeps the thumbs-up off where the work cannot be marked done, and shows a refusal in the dialog', async () => {
  await render()
  const lathe = [...host.querySelectorAll<HTMLButtonElement>('.sf-thumb-btn')].find((button) => button.getAttribute('aria-label') === 'Mark done: 5069-001-030 Spacer')!
  expect(lathe.disabled).toBe(true)
  expect(lathe.closest('.sf-row')?.querySelector('.sf-why')?.textContent).toBe('No machinist')
  failing = 'z/op-2'
  await byLabel('Mark done: 5069-001-020 Cover')
  await starting('Yes, send to Quality')
  expect(dialog()?.querySelector('.ui-msg')?.textContent).toBe('This part changed. The screen has been refreshed.')
})

it('calls PPC with a reason and who is calling, named by the machines they run', async () => {
  await render()
  await starting('Call PPC')
  expect([...document.querySelectorAll('.sf-face')].map((button) => button.querySelector('b + span')?.textContent)).toEqual(['CNC-1', 'CNC-2, MILL-1', 'VMC-1', 'Quick jobs'])
  await starting('Machine breakdown')
  await face('Rohan')
  await starting('Call PPC · Machine breakdown')
  expect(sent('/call')[0]?.body).toEqual({ machinistId: 'ro', reason: 'Machine breakdown' })
})
