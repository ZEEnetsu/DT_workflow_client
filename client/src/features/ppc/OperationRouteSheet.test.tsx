// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeedState } from '../../data/demo'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { OperationPlanningPage } from './OperationRouteSheet'
import type { MachinePlanView } from './machine-plan-api'

const profile = { user: { id: 'ppc', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const seed = createSeedState()
const planned = { ...seed, parts: seed.parts.map((part) => part.id === 'mfg-01' ? { ...part, ppc: { ...part.ppc, route: 'In-house' as const,
  operations: [{ id: 'op-1', type: 'VMC' as const, hoursPerPiece: '1:00' }, { id: 'op-2', type: 'CNC' as const, hoursPerPiece: '0:30' }] } } : part) }
const plan: MachinePlanView = { revision: 2, shopMachines: [], machines: [], machinistLoad: [], jobs: [
  { key: 'mfg-01/op-1', partId: 'mfg-01', stepId: 'op-1', index: 0, steps: 2, modelNo: '5069', modelName: 'Press', orderCode: planned.selectedMachineCode, partNo: '5069-001-001', partName: 'Plate', type: 'VMC', priority: 'Normal', pieces: 2, completedPieces: 0, status: 'Queued', estimateMinutes: 120, actualMinutes: 0, remainingMinutes: 120 },
  { key: 'mfg-01/op-2', partId: 'mfg-01', stepId: 'op-2', index: 1, steps: 2, modelNo: '5069', modelName: 'Press', orderCode: planned.selectedMachineCode, partNo: '5069-001-001', partName: 'Plate', type: 'CNC', priority: 'Normal', pieces: 2, completedPieces: 0, status: 'Queued', estimateMinutes: 60, actualMinutes: 0, remainingMinutes: 60 },
] }
let root: Root, host: HTMLDivElement
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/operation-sheet/save') ? { parts: [], plan } : String(url).includes('/machine-plan') ? plan : planned), { status: 200, headers: { 'Content-Type': 'application/json' } })))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const render = async () => act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={planned} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))

it('shows fixed OP headers and a single row per standalone part, then reviews one cell save', async () => {
  await render()
  expect([...host.querySelectorAll('thead th')].map((node) => node.textContent)).toEqual(['Part no. / part name', 'OP1', 'OP2', 'OP3', 'OP4', 'OP5'])
  expect(host.querySelectorAll('[data-part-row="mfg-01"]')).toHaveLength(1)
  expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('VMC')
  const edit = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!
  expect(edit.querySelector('button, svg')).toBeNull()
  await act(async () => { edit.click(); await new Promise((resolve) => setTimeout(resolve, 320)) })
  const time = host.querySelector<HTMLInputElement>('#operation-time')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(time, '1:15'); time.dispatchEvent(new Event('input', { bubbles: true })) })
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.includes('Apply to sheet'))!.click())
  expect(host.querySelector('[data-operation-cell="mfg-01:0"]')?.textContent).toContain('1:15 hr')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Save changes'))!.click())
  expect(host.querySelector('dialog[open]')?.textContent).toContain('The route, machine, machinist, and time will save together')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.includes('Save changes'))!.click())
  const request = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/operation-sheet/save'))
  expect(JSON.parse(String(request?.[1]?.body)).parts[0].steps[0].hoursPerPiece).toBe('1:15')
})

it('saves a horizontal card move immediately with its stable step IDs', async () => {
  await render()
  await act(async () => host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })))
  const request = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/operation-sheet/save'))
  expect(JSON.parse(String(request?.[1]?.body)).parts[0].steps.map((step: { id: string }) => step.id)).toEqual(['op-2', 'op-1'])
  expect(host.querySelector('dialog[open]')).toBeNull()
})

it('restores the saved card order when an immediate move conflicts', async () => {
  await render()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('/operation-sheet/save')
    ? new Response(JSON.stringify({ error: 'The route changed. Refresh and review it again.' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
    : new Response(JSON.stringify(String(url).includes('/machine-plan') ? plan : planned), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await act(async () => host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })))
  expect(host.querySelector('[data-operation-cell="mfg-01:0"]')?.textContent).toContain('VMC')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Refresh and review')
})

it('locks saved steps but keeps the next add slot available after work starts', async () => {
  const running = { ...planned, machineJobs: { 'mfg-01/op-1': { status: 'Running' as const, machineId: undefined, machinistId: undefined, completedPieces: 0, actualSeconds: 0 } } }
  const runningPlan = { ...plan, asOf: new Date().toISOString(), jobs: [{ ...plan.jobs[0], status: 'Running' as const, workedSeconds: 70 }, plan.jobs[1]] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/machine-plan') ? runningPlan : running), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={running} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
  expect(host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')?.getAttribute('aria-disabled')).toBe('true')
  expect(host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')?.dataset.cardState).toBe('Active')
  expect(host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')?.getAttribute('tabindex')).toBe('-1')
  expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Sequence locked by work history')
  expect(host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:2"]')?.getAttribute('aria-disabled')).toBe('false')
  expect(host.querySelector('[data-operation-cell="mfg-01:0"]')?.textContent).toContain('1:58:50 hr')
})

it('keeps a double click out of the editor and has no hover information card', async () => {
  await render()
  const card = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!
  await act(async () => {
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await new Promise((resolve) => setTimeout(resolve, 320))
  })
  expect(host.querySelector('dialog[open]')).toBeNull()
  await act(async () => card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
  expect(document.querySelector('[role="tooltip"]')).toBeNull()
  expect(card.textContent).not.toContain('OP1 / Operation')
  expect(card.textContent).not.toContain('TIME / PART')
  expect(host.querySelector('[data-operation-cell="mfg-01:2"]')?.textContent).toContain('Add operation')
  expect(host.querySelector('[data-operation-cell="mfg-01:3"]')?.textContent).not.toContain('Open slot')
  expect(card.querySelector('button, svg')).toBeNull()
})

it('shows work-state colors and filters by operation without changing the saved route', async () => {
  await render()
  expect(host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')?.dataset.cardState).toBe('Idle')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.startsWith('Filters'))!.click())
  const operation = document.querySelector<HTMLElement>('section[aria-label="Operation"]')!
  await act(async () => [...operation.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('VMC'))!.click())
  expect(host.querySelector('[aria-label="Active filters"]')?.textContent).toContain('Operation: VMC')
  expect(host.querySelectorAll('[data-part-row="mfg-01"]')).toHaveLength(1)
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/operation-sheet/save'))).toBe(false)
})

it('maps paused and finished machine work to distinct card backgrounds', async () => {
  const workPlan = { ...plan, jobs: [{ ...plan.jobs[0], status: 'Paused' as const }, { ...plan.jobs[1], status: 'Finished' as const }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/machine-plan') ? workPlan : planned), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await render()
  const held = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!
  const finished = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:1"]')!
  expect(held.dataset.cardState).toBe('On hold')
  expect(held.className).toContain('bg-warning-soft')
  expect(finished.dataset.cardState).toBe('Finished')
  expect(finished.className).toContain('bg-[#267352]')
})

it('lifts a saved card after a press and hold without opening the editor', async () => {
  await render()
  const card = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!
  await act(async () => {
    card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 15, clientY: 15 }))
    await new Promise((resolve) => setTimeout(resolve, 410))
  })
  expect(host.querySelector('dialog[open]')).toBeNull()
  expect(document.querySelector('.route-card--lifted')).not.toBeNull()
  await act(async () => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 15, clientY: 15 })))
})

it('starts the drag on a second mouse press and cancels the first click edit', async () => {
  await render()
  const card = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:0"]')!
  await act(async () => card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, clientX: 15, clientY: 15 })))
  await act(async () => {
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, detail: 1, clientX: 15, clientY: 15 }))
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  })
  await act(async () => {
    card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2, clientX: 15, clientY: 15 }))
  })
  await act(async () => {
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, button: 0, buttons: 1, detail: 2, clientX: 24, clientY: 15 }))
    await new Promise((resolve) => setTimeout(resolve, 420))
  })
  expect(host.querySelector('dialog[open]')).toBeNull()
  expect(document.querySelector('.route-card--lifted')).not.toBeNull()
  await act(async () => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 24, clientY: 15 })))
})

it('lets a waiting operation of a started part be reassigned while its route stays locked', async () => {
  const running = { ...planned, machineJobs: { 'mfg-01/op-1': { status: 'Running' as const, completedPieces: 0, actualSeconds: 0 } } }
  const runningPlan = { ...plan, jobs: [{ ...plan.jobs[0], status: 'Running' as const }, { ...plan.jobs[1], blocker: 'Machinist is unavailable' }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/machine-plan') ? runningPlan : running), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={running} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
  const waiting = host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:1"]')!
  // The card says why the operation cannot start.
  expect(waiting.textContent).toContain('Machinist is unavailable')
  expect(waiting.getAttribute('aria-disabled')).toBe('false')
  await act(async () => { waiting.click(); await new Promise((resolve) => setTimeout(resolve, 320)) })
  const dialog = host.querySelector('dialog[open]')!
  expect(dialog.querySelector<HTMLButtonElement>('[aria-label="Choose Operation"]')?.disabled).toBe(true)
  expect(dialog.querySelector<HTMLInputElement>('#operation-time')?.disabled).toBe(true)
  expect(dialog.querySelector<HTMLButtonElement>('[aria-label="Choose Machinist"]')?.disabled).toBe(false)
  expect(dialog.textContent).not.toContain('Remove operation')
})

it('shows that adding an operation after machining withdraws Quality\'s lot, and confirms it in the save', async () => {
  const lot = { id: 'lot-1', round: 1, source: 'In-house machining' as const, qty: 2, deliveredAt: '2026-12-08T10:00:00.000Z', deliveredBy: 'Worker',
    verdict: { counts: { ok: 2, rework: 0, reject: 0 }, findings: {}, at: '2026-12-08T11:00:00.000Z', by: 'Quality', byId: 'quality' } }
  const done = { ...planned, parts: planned.parts.map((part) => part.id === 'mfg-01' ? { ...part, quality: { revision: 4, lots: [lot], reworks: [], issues: [] } } : part),
    machineJobs: { 'mfg-01/op-1': { status: 'Finished' as const, completedPieces: 2, actualSeconds: 1 }, 'mfg-01/op-2': { status: 'Finished' as const, completedPieces: 2, actualSeconds: 1 } } }
  const donePlan = { ...plan, jobs: plan.jobs.map((job) => ({ ...job, status: 'Finished' as const })) }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/operation-sheet/save') ? { parts: [], plan: donePlan } : String(url).includes('/machine-plan') ? donePlan : done), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={done} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
  await act(async () => { host.querySelector<HTMLElement>('[data-operation-cell="mfg-01:2"]')!.click(); await new Promise((resolve) => setTimeout(resolve, 320)) })
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Choose Operation"]')!.click())
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((button) => button.textContent === 'Lathe')!.click())
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.includes('Apply to sheet'))!.click())
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Save changes'))!.click())
  expect(host.querySelector('dialog[open]')?.textContent).toContain("Quality's lot of 2 pieces, 2 already approved, will be withdrawn")
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.includes('Save changes'))!.click())
  const request = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/operation-sheet/save'))
  const body = JSON.parse(String(request?.[1]?.body))
  expect(body.parts[0].reinspect).toEqual({ qualityRevision: 4 })
  expect(body.revision).toBeUndefined()
})
