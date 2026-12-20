// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeedState } from '../../data/demo'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { MachinePlanningPage } from './MachinePlanning'
import type { MachinePlanView } from './machine-plan-api'
import { cncJobs, cncPlan } from './machine-plan-fixtures'

const profile = { user: { id: 'ppc', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'machinists:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const people = [{ id: 'worker', code: 'MCH-001', name: 'Sanjay', skills: ['CNC' as const], addedAt: '', addedBy: '' }]
// Plate moved below Shaft: Shaft starts an hour earlier, Plate later.
const moved: MachinePlanView = cncPlan(cncJobs().map((job) => job.key === 'a/op-1' ? { ...job, startMinutes: 140, finishMinutes: 200 } : job.key === 'b/op-1' ? { ...job, startMinutes: 30, finishMinutes: 140 } : job))
let host: HTMLDivElement, root: Root, calls: { path: string; method: string; body?: Record<string, unknown> }[]

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  localStorage.clear()
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url), method = init?.method ?? 'GET', body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, method, body })
    // The workspace store loads its own state; the machine plan answers everything under /machine-plan.
    const data = !path.includes('/machine-plan') ? { ...createSeedState(), machinists: people } : path.endsWith('/machine-plan/preview') ? { before: cncPlan(), after: moved } : path.endsWith('/move') ? { ...moved, revision: 4 } : cncPlan()
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const render = (path = '/ppc/machines/cnc') => act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}>
  <DemoProvider initialState={{ ...createSeedState(), machinists: people }} initialReady><Routes><Route path="/ppc/machines/:id" element={<MachinePlanningPage />} /></Routes></DemoProvider>
</AuthProvider></MemoryRouter>))
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label)
const click = (label: string) => act(async () => { const found = button(label); expect(found, label).toBeTruthy(); found!.click() })
const row = (key: string) => host.querySelector<HTMLElement>(`[data-row][data-key="${key}"]`)!
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const altDown = async (key: string) => {
  await act(async () => { row(key).focus(); row(key).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })) })
  await wait(400)
}
const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
})
const sent = (ending: string) => calls.filter((call) => call.path.endsWith(ending))

it('shows the machine rail, the sheet columns in order and grips only on waiting work', async () => {
  await render()
  expect([...host.querySelectorAll('.mp-rg-l')].map((label) => label.textContent)).toEqual(['VMC', 'CNC', 'Needs machine'])
  expect(host.querySelector('[data-machine="cnc"]')?.getAttribute('aria-current')).toBe('page')
  expect([...host.querySelectorAll('.mp-sh-head [role="columnheader"]')].map((cell) => cell.textContent)).toEqual(['Part', 'Machine name', 'Priority', 'Material', 'Where now', 'OP1OP2OP3OP4OP5'])
  expect([...host.querySelectorAll('[data-row]')].map((item) => item.getAttribute('data-key'))).toEqual(['r/op-1', 'a/op-1', 'b/op-1', 'u/op-2', 'z/op-1'])
  // Only never-started or stopped work that is not blocked moves; the running job is locked first.
  expect([...host.querySelectorAll('[data-drag]')].map((item) => item.getAttribute('data-key'))).toEqual(['a/op-1', 'b/op-1', 'u/op-2'])
  expect(row('r/op-1').querySelector('[data-grip-lock]')).toBeTruthy()
  expect(row('r/op-1').textContent).toContain('Running here')
  expect(row('a/op-1').querySelector('.c-part')?.textContent).toContain('pcs')
  expect(row('a/op-1').textContent).toContain('EN8')
  expect(row('a/op-1').textContent).toContain('Bolt press')
  expect(row('b/op-1').textContent).toContain('Urgent')
  expect(row('u/op-2').textContent).toContain('OP 1 · VMC-1')
  expect(row('u/op-2').querySelector('.mp-link')?.textContent).toBe('0:45 hr')
  expect(row('z/op-1').textContent).toContain('Waiting for material')
})

it('puts the machine band first, then the chosen machine with its tools, then the tabs with search and the sheet', async () => {
  await render()
  expect(host.querySelector('h1')?.textContent).toBe('Machine planning')
  const band = host.querySelector('.mp-band')!, head = host.querySelector('.mp-head')!, body = host.querySelector('.mp-body')!
  expect(band.querySelector('[data-machine="cnc"]')).toBeTruthy()
  expect(head.querySelector('h2')?.textContent).toBe('CNC-1')
  expect([...head.querySelectorAll('.mp-tools button:not([role="tab"])')].map((item) => item.getAttribute('aria-label') ?? item.textContent?.trim())).toEqual(['Machine settings', 'Working hours', 'Refresh', 'Colours and shortcuts'])
  expect(body.querySelector('input[aria-label="Search operations"]')).toBeTruthy()
  expect([...body.querySelectorAll('[role="tablist"][aria-label="Smart filters"] [role="tab"]')].map((tab) => tab.textContent)).toEqual(['All5', 'At machine3', 'Arriving soon1', 'Upstream1', 'On hold0', 'Blocked1', 'Overrun0'])
  expect(body.querySelector('select[aria-label="Arrival window"]')).toBeNull()
  await click('Colours and shortcuts')
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Hatching means blocked')
})

it("shows the machine's open OP1 time and OP2–OP10 time beside its load", async () => {
  await render()
  const stats = [...host.querySelectorAll('.mp-mstats .mp-ms')].map((tile) => [tile.querySelector('dt')?.textContent, tile.querySelector('dd')?.textContent])
  expect(stats).toEqual([['In queue', '5'], ['Load', '5:20 hr'], ['OP1', '4:20 hr'], ['OP2 to OP10', '1:00 hr'], ['Next arrival', '0:45 hr']])
  expect(host.querySelector('[data-machine="vmc"]')?.getAttribute('aria-label')).toContain('OP1 0:45, OP2–OP10 0:00')
})

it('shows the Timeline in working hours with the machine schedule, and moves rows there too', async () => {
  await render('/ppc/machines/cnc?view=timeline')
  expect(host.querySelector('[role="tab"][data-view="timeline"]')?.getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('[role="tab"][data-view="waterfall"]')).toBeNull()
  expect(host.querySelector('.mp-lane')?.textContent).toContain('CNC-1 schedule')
  expect(host.querySelectorAll('.mp-lane .mp-lblk')).toHaveLength(4)
  expect([...host.querySelectorAll('.mp-trow[data-row]')].map((item) => item.getAttribute('data-key'))).toEqual(['r/op-1', 'a/op-1', 'b/op-1', 'u/op-2', 'z/op-1'])
  expect(row('u/op-2').querySelector('.mp-tarr')).toBeTruthy()
  expect(row('z/op-1').querySelector('.mp-tseg.blk')?.textContent).toBe('Waiting for material')
  // Eight columns for every range: 24 working hours in 3-hour steps, the 8-hour range by the hour.
  expect([...host.querySelectorAll('.mp-axis b')].map((item) => item.textContent)).toEqual(['Now', '+3 hr', '+6 hr', '+9 hr', '+12 hr', '+15 hr', '+18 hr', '+21 hr'])
  expect([...host.querySelectorAll('.mp-lane .mp-lblk')].map((item) => item.textContent)[0]).toBeTruthy()
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Hours shown"] button')].find((item) => item.textContent === '8 hr')!.click())
  expect([...host.querySelectorAll('.mp-axis b')].map((item) => item.textContent).slice(0, 3)).toEqual(['Now', '+1 hr', '+2 hr'])
  expect(JSON.parse(localStorage.getItem('mp.v1') ?? '{}').timelineHours).toBe(8)
  await altDown('a/op-1')
  expect(sent('/machine-plan/preview')[0]?.body).toEqual({ token: 'token-1', key: 'a/op-1', before: 'u/op-2' })
})

it('opens the Timeline for an old Waterfall link', async () => {
  await render('/ppc/machines/cnc?view=waterfall')
  expect(host.querySelector('.mp-tl')).toBeTruthy()
})

it('reviews a keyboard move with the new positions and start changes before locking it with the queue token', async () => {
  await render()
  await altDown('a/op-1')
  expect(sent('/machine-plan/preview')[0]?.body).toEqual({ token: 'token-1', key: 'a/op-1', before: 'u/op-2' })
  const dialog = () => host.ownerDocument.querySelector('dialog[open]')
  expect(dialog()?.textContent).toContain('Change the sequence on CNC-1?')
  expect(dialog()?.textContent).toContain('moves from position 1 to 2')
  expect(dialog()?.textContent).toContain('On the machine now: 5069-001-009')
  expect([...dialog()!.querySelectorAll('.mp-sq .dd')].map((item) => item.textContent)).toEqual(['−1:00', '+1:50', 'no change', '—'])
  expect(dialog()?.querySelector('.mp-sq.moved .mp-mvb')?.textContent).toBe('▼ 1')
  await click('Cancel')
  expect(dialog()).toBeNull()
  expect(sent('/move')).toHaveLength(0)
  await altDown('a/op-1')
  await click('Lock sequence')
  expect(sent('/move')[0]?.body).toEqual({ token: 'token-1', key: 'a/op-1', before: 'u/op-2' })
  expect(document.querySelector('.mp-toasts')?.textContent).toContain('Sequence locked on CNC-1')
  expect([...host.querySelectorAll('[data-row]')].map((item) => item.getAttribute('data-key')).slice(0, 3)).toEqual(['r/op-1', 'b/op-1', 'a/op-1'])
})

it('maps a move made with a filter on to the whole queue, and refuses to move locked work', async () => {
  await render()
  await type(host.querySelector<HTMLInputElement>('input[aria-label="Search operations"]')!, 'EN8')
  expect([...host.querySelectorAll('[data-row]')].map((item) => item.getAttribute('data-key'))).toEqual(['a/op-1', 'u/op-2'])
  await altDown('a/op-1')
  // Below the bracket in the filtered list: the end of the waiting queue.
  expect(sent('/machine-plan/preview')[0]?.body).toEqual({ token: 'token-1', key: 'a/op-1', before: null })
  await click('Cancel')
  await type(host.querySelector<HTMLInputElement>('input[aria-label="Search operations"]')!, '')
  await altDown('r/op-1')
  expect(sent('/machine-plan/preview')).toHaveLength(1)
  expect(document.querySelector('.mp-toasts')?.textContent).toContain('on the machine now')
})

it('stops a job in an emergency only with a reason, for its machinist', async () => {
  await render()
  await click('Emergency stop 5069-001-009 OP 1')
  const dialog = host.ownerDocument.querySelector('dialog[open]')!
  expect(dialog.textContent).toContain('Stop OP 1 on CNC-1?')
  await click('Stop job')
  expect(dialog.textContent).toContain('Reason is required.')
  expect(sent('/override')).toHaveLength(0)
  await type(dialog.querySelector('textarea')!, 'Spindle alarm on CNC-1')
  await click('Stop job')
  expect(sent('/override')[0]?.body).toEqual({ key: 'r/op-1', action: 'Stop', expectedStatus: 'Running', reason: 'Spindle alarm on CNC-1', completedPieces: 1 })
})

it('assigns a machine from the drawer for work that has none; its machinist comes from Machine settings', async () => {
  await render('/ppc/machines/needs-machine')
  expect(host.querySelector('[data-machine="needs-machine"]')?.getAttribute('aria-current')).toBe('page')
  expect(host.querySelectorAll('[data-drag]')).toHaveLength(0)
  await click('Assign machine')
  const drawer = document.querySelector('[role="dialog"][aria-label="5069-001-011 operation 1"]')!
  expect(drawer.textContent).toContain('Needs a machine')
  expect([...drawer.querySelectorAll('select option')].map((option) => option.textContent)).toEqual(['No machine', 'CNC-1 · Sanjay'])
  expect(drawer.textContent).toContain("joins CNC-1's queue as a new arrival · Sanjay runs it")
  await click('Save machine')
  expect(sent('/machine-plan/assign')[0]?.body).toEqual({ key: 'n/op-1', partRevision: 3, machineId: 'cnc' })
})
