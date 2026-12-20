// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeedState } from '../../data/demo'
import type { AppState } from '../../domain/types'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { OperationPlanningPage } from './OperationRouteSheet'
import type { MachinePlanView } from './machine-plan-api'

const profile = { user: { id: 'ppc', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const seed = createSeedState()
const withOps = (operations: { id: string; type: 'VMC' | 'CNC' | 'Lathe'; hoursPerPiece: string }[]): AppState => ({ ...seed, parts: seed.parts.map((part) => part.id === 'mfg-01' ? { ...part, ppc: { ...part.ppc, route: 'In-house' as const, operations } } : part) })
const planned = withOps([{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:00' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30' }])
const summary = (id: string, code: string, type: string, machinistName?: string, queueClearMinutes = 0) => ({ id, code, type, status: 'Active' as const, jobCount: 0, workedMinutes: 0, remainingMinutes: 0, idleMinutes: 0, incomplete: false, queueClearMinutes, ...(machinistName ? { machinistId: `m-${id}`, machinistName } : {}) })
const plan: MachinePlanView = {
  revision: 2,
  shopMachines: [
    { id: 'vmc-1', code: 'VMC-1', type: 'VMC', status: 'Active', revision: 1, machinistId: 'm-vmc-1' },
    { id: 'cnc-1', code: 'CNC-1', type: 'CNC', status: 'Active', revision: 1, machinistId: 'm-cnc-1' },
    { id: 'lathe-1', code: 'LATHE-1', type: 'Lathe', status: 'Active', revision: 1, machinistId: 'm-lathe-1' },
    { id: 'lathe-2', code: 'LATHE-2', type: 'Lathe', status: 'Active', revision: 1, machinistId: null },
  ],
  machines: [summary('vmc-1', 'VMC-1', 'VMC', 'Meera'), summary('cnc-1', 'CNC-1', 'CNC', 'Rohan'), summary('lathe-1', 'LATHE-1', 'Lathe', 'Kavya', 30), summary('lathe-2', 'LATHE-2', 'Lathe', undefined, 600)],
  machinistLoad: [],
  jobs: [
    { key: 'mfg-01/op-1', partId: 'mfg-01', stepId: 'op-1', index: 0, steps: 2, modelNo: '5069', modelName: 'Press', orderCode: planned.selectedMachineCode, partNo: '5069-001-001', partName: 'Plate', type: 'VMC', machineId: 'vmc-1', machinistId: 'm-vmc-1', priority: 'Normal', pieces: 2, completedPieces: 0, status: 'Queued', estimateMinutes: 120, actualMinutes: 0, remainingMinutes: 120 },
    { key: 'mfg-01/op-2', partId: 'mfg-01', stepId: 'op-2', index: 1, steps: 2, modelNo: '5069', modelName: 'Press', orderCode: planned.selectedMachineCode, partNo: '5069-001-001', partName: 'Plate', type: 'CNC', machineId: 'cnc-1', machinistId: 'm-cnc-1', priority: 'Normal', pieces: 2, completedPieces: 0, status: 'Queued', estimateMinutes: 60, actualMinutes: 0, remainingMinutes: 60 },
  ],
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const serve = (state: AppState, view: MachinePlanView, saved: (url: string) => Response = () => json({ parts: [], plan: view })) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).includes('/operation-sheet/save') ? saved(String(url)) : json(String(url).includes('/machine-plan') ? view : state)))

let root: Root, host: HTMLDivElement
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  serve(planned, plan)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const render = async (state: AppState = planned) => act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
const cell = (index: number) => host.querySelector<HTMLElement>(`[data-operation-cell="mfg-01:${index}"]`)!
const field = <T extends HTMLElement>(index: number, label: string) => {
  const target = [...cell(index).querySelectorAll('label')].find((node) => node.textContent === label)
  return (target ? document.getElementById(target.htmlFor) : cell(index).querySelector('select')) as T
}
const choose = async (select: HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value)
  select.dispatchEvent(new Event('change', { bubbles: true }))
})
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => input.focus())
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
  await act(async () => input.blur())
}
const button = (text: string, scope: ParentNode = host) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.includes(text))!
const saveRequest = () => vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/operation-sheet/save'))
const headers = () => [...host.querySelectorAll('thead th')].map((node) => node.textContent)

it('edits a time in the cell, keeps it as a draft and reviews it before one save', async () => {
  await render()
  expect(headers()).toEqual(['Part', 'OP1', 'OP2', 'OP3', 'OP4', 'OP5'])
  expect(host.querySelectorAll('[data-part-row="mfg-01"]')).toHaveLength(1)
  // Each cell shows its fields directly: no dialog opens on a click.
  await act(async () => cell(0).click())
  expect(host.querySelector('dialog[open]')).toBeNull()
  expect(field<HTMLSelectElement>(0, 'Operation').value).toBe('VMC')
  expect(field<HTMLSelectElement>(0, 'Machine').selectedOptions[0].textContent).toBe('VMC-1 · Meera')
  await type(field<HTMLInputElement>(0, 'Time / part'), '1:15')
  expect(cell(0).textContent).toContain('Edited')
  expect(cell(0).textContent).toContain('= 2:30 hr')
  expect(host.querySelector('[aria-label="Unsaved operation changes"]')?.textContent).toContain('1 part unsaved')
  expect(saveRequest()).toBeUndefined()
  await act(async () => button('Save (1)').click())
  const review = host.querySelector('dialog[open]')!
  expect(review.textContent).toContain("each machine's machinist runs its work")
  expect(review.textContent).toContain('VMC-1 · Meera · 1:15 hr / part')
  await act(async () => button('Save changes', review).click())
  const body = JSON.parse(String(saveRequest()?.[1]?.body))
  expect(body.parts[0].steps).toEqual([{ id: 'op-1', type: 'VMC', hoursPerPiece: '1:15', machineId: 'vmc-1' }, { id: 'op-2', type: 'CNC', hoursPerPiece: '0:30', machineId: 'cnc-1' }])
  expect(JSON.stringify(body)).not.toContain('machinistId')
})

it('adds an operation in the next slot with the least loaded machine of that type already chosen', async () => {
  await render()
  expect(cell(2).dataset.cardState).toBe('Add')
  expect(cell(3).dataset.cardState).toBe('Empty')
  await choose(cell(2).querySelector('select')!, 'Lathe')
  expect(field<HTMLSelectElement>(2, 'Operation').value).toBe('Lathe')
  const machine = field<HTMLSelectElement>(2, 'Machine')
  expect(machine.value).toBe('lathe-1')
  expect([...machine.options].map((option) => option.textContent)).toEqual(['Choose a machine', 'LATHE-1 · Kavya', 'LATHE-2 · no machinist'])
  expect(cell(2).textContent).toContain('New')
  // The slot after the new operation becomes the add slot.
  expect(cell(3).dataset.cardState).toBe('Add')
  // Changing the operation type picks that type's machine again.
  await choose(field<HTMLSelectElement>(1, 'Operation'), 'Lathe')
  expect(field<HTMLSelectElement>(1, 'Machine').value).toBe('lathe-1')
})

it('shows a bad time beside its field and blocks Save until it is fixed', async () => {
  await render()
  const time = field<HTMLInputElement>(1, 'Time / part')
  await type(time, '1:75')
  expect(time.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(time.getAttribute('aria-describedby')!)?.textContent).toContain('Enter positive hours:minutes')
  expect(host.querySelector('[aria-label="Unsaved operation changes"]')?.textContent).toContain('1 to fix')
  expect(button('Save (1)').disabled).toBe(true)
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })))
  expect(host.querySelector('dialog[open]')).toBeNull()
  await type(field<HTMLInputElement>(1, 'Time / part'), '45')
  expect(field<HTMLInputElement>(1, 'Time / part').value).toBe('45:00')
  expect(field<HTMLInputElement>(1, 'Time / part').getAttribute('aria-invalid')).toBe('false')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })))
  expect(host.querySelector('dialog[open]')?.textContent).toContain('Review operation changes')
})

it('undoes the last edit, removes an operation and discards every draft', async () => {
  await render()
  await type(field<HTMLInputElement>(0, 'Time / part'), '2:00')
  await act(async () => (cell(1).querySelector('[aria-label="Remove OP2 from 5069-001-001"]') as HTMLButtonElement).click())
  expect(cell(1).dataset.cardState).toBe('Add')
  await act(async () => button('Undo').click())
  expect(field<HTMLSelectElement>(1, 'Operation').value).toBe('CNC')
  expect(field<HTMLInputElement>(0, 'Time / part').value).toBe('2:00')
  await act(async () => button('Discard').click())
  expect(field<HTMLInputElement>(0, 'Time / part').value).toBe('1:00')
  expect(host.querySelector('[aria-label="Unsaved operation changes"]')).toBeNull()
})

it('grows the columns to the next free slot up to OP10', async () => {
  const five = withOps(['op-1', 'op-2', 'op-3', 'op-4', 'op-5'].map((id) => ({ id, type: 'VMC' as const, hoursPerPiece: '1:00' })))
  serve(five, { ...plan, jobs: [] })
  await render(five)
  expect(headers().at(-1)).toBe('OP6')
  expect(cell(5).dataset.cardState).toBe('Add')
  await act(async () => root.unmount())
  root = createRoot(host)
  const ten = withOps(Array.from({ length: 10 }, (_, index) => ({ id: `op-${index + 1}`, type: 'VMC' as const, hoursPerPiece: '1:00' })))
  serve(ten, { ...plan, jobs: [] })
  await render(ten)
  expect(headers().at(-1)).toBe('OP10')
  expect(headers()).toHaveLength(11)
  expect(host.querySelector('[data-part-row="mfg-01"] [data-card-state="Add"]')).toBeNull()
})

it('saves a move from the grip immediately with its stable step IDs', async () => {
  await render()
  await act(async () => cell(0).querySelector<HTMLElement>('[aria-roledescription="draggable operation"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })))
  expect(JSON.parse(String(saveRequest()?.[1]?.body)).parts[0].steps.map((step: { id: string }) => step.id)).toEqual(['op-2', 'op-1'])
  expect(host.querySelector('dialog[open]')).toBeNull()
})

it('restores the saved order when an immediate move conflicts', async () => {
  await render()
  serve(planned, plan, () => json({ error: 'The route changed. Refresh and review it again.' }, 409))
  await act(async () => cell(0).querySelector<HTMLElement>('[aria-roledescription="draggable operation"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })))
  expect(field<HTMLSelectElement>(0, 'Operation').value).toBe('VMC')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Refresh and review')
})

it('lifts an operation dragged by its grip', async () => {
  await render()
  const grip = cell(0).querySelector<HTMLElement>('[aria-roledescription="draggable operation"]')!
  await act(async () => grip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 15, clientY: 15 })))
  await act(async () => document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 30, clientY: 15 })))
  expect(document.querySelector('.route-card--lifted')).not.toBeNull()
  await act(async () => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 30, clientY: 15 })))
  // Typing in a field never starts a drag.
  expect(field<HTMLSelectElement>(0, 'Operation').closest('[aria-roledescription="draggable operation"]')).toBeNull()
})

it('shows running work read-only and keeps the next add slot after work starts', async () => {
  const running = { ...planned, machineJobs: { 'mfg-01/op-1': { status: 'Running' as const, completedPieces: 0, actualSeconds: 0 } } }
  serve(running, { ...plan, asOf: new Date().toISOString(), jobs: [{ ...plan.jobs[0], status: 'Running' as const, workedSeconds: 70 }, plan.jobs[1]] })
  await render(running)
  expect(cell(0).getAttribute('aria-disabled')).toBe('true')
  expect(cell(0).dataset.cardState).toBe('Active')
  expect(cell(0).querySelector('select, input')).toBeNull()
  expect(cell(0).textContent).toContain('VMC-1 · Meera')
  expect(cell(0).textContent).toContain('1:58:50 hr')
  expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Sequence locked by work history')
  expect(cell(0).querySelector('[aria-roledescription="draggable operation"]')).toBeNull()
  expect(cell(2).dataset.cardState).toBe('Add')
})

it('lets a waiting operation of a started part change machine while its operation and time stay locked', async () => {
  const running = { ...planned, machineJobs: { 'mfg-01/op-1': { status: 'Running' as const, completedPieces: 0, actualSeconds: 0 } } }
  serve(running, { ...plan, jobs: [{ ...plan.jobs[0], status: 'Running' as const }, { ...plan.jobs[1], blocker: 'Machinist is unavailable' }] })
  await render(running)
  expect(cell(1).textContent).toContain('Machinist is unavailable')
  expect(field<HTMLSelectElement>(1, 'Operation').disabled).toBe(true)
  expect(field<HTMLInputElement>(1, 'Time / part').disabled).toBe(true)
  expect(field<HTMLSelectElement>(1, 'Machine').disabled).toBe(false)
  expect(cell(1).querySelector('[aria-label^="Remove"]')).toBeNull()
})

it('shows work-state colors and filters by operation without saving', async () => {
  await render()
  expect(cell(0).dataset.cardState).toBe('Idle')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.startsWith('Filter'))!.click())
  const operation = document.querySelector<HTMLElement>('section[aria-label="Operation"]')!
  await act(async () => [...operation.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.includes('VMC'))!.click())
  expect(host.querySelector('[aria-label="Active filters"]')?.textContent).toContain('Operation: VMC')
  expect(host.querySelectorAll('[data-part-row="mfg-01"]')).toHaveLength(1)
  expect(saveRequest()).toBeUndefined()
})

it('lists parts by their saved route, so a draft never moves its row', async () => {
  const noTime = withOps([{ id: 'op-1', type: 'VMC', hoursPerPiece: '' }])
  serve(noTime, { ...plan, jobs: [plan.jobs[0]] })
  await render(noTime)
  const tabs = () => [...host.querySelectorAll('[role=tab]')].map((tab) => tab.textContent)
  const pick = async (label: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((tab) => tab.textContent?.startsWith(label))!.click())
  expect(tabs()).toEqual(['All3', 'To plan3', 'Planned0', 'In work0', 'Finished0'])
  await pick('To plan')
  await type(field<HTMLInputElement>(0, 'Time / part'), '1:00')
  expect(host.querySelectorAll('[data-part-row="mfg-01"]')).toHaveLength(1)
  expect(tabs()).toEqual(['All3', 'To plan3', 'Planned0', 'In work0', 'Finished0'])
  await pick('Finished')
  expect(host.querySelector('[data-part-row="mfg-01"]')).toBeNull()
  expect(host.textContent).toContain('No parts match')
})

it('maps paused and finished machine work to distinct box signals', async () => {
  serve(planned, { ...plan, jobs: [{ ...plan.jobs[0], status: 'Paused' as const }, { ...plan.jobs[1], status: 'Finished' as const, workedBy: ['Rohan', 'Kavya'] }] })
  await render()
  expect(cell(0).dataset.cardState).toBe('On hold')
  expect(cell(0).dataset.s).toBe('hold')
  expect(cell(0).textContent).toContain('Paused')
  expect(cell(1).dataset.cardState).toBe('Finished')
  expect(cell(1).dataset.s).toBe('done')
  expect(cell(1).textContent).toContain('Worked by Rohan, Kavya')
})

it('shows that adding an operation after machining withdraws Quality\'s lot, and confirms it in the save', async () => {
  const lot = { id: 'lot-1', round: 1, source: 'In-house machining' as const, qty: 2, deliveredAt: '2026-12-08T10:00:00.000Z', deliveredBy: 'Worker',
    verdict: { counts: { ok: 2, rework: 0, reject: 0 }, findings: {}, at: '2026-12-08T11:00:00.000Z', by: 'Quality', byId: 'quality' } }
  const done = { ...planned, parts: planned.parts.map((part) => part.id === 'mfg-01' ? { ...part, quality: { revision: 4, lots: [lot], reworks: [], issues: [] } } : part),
    machineJobs: { 'mfg-01/op-1': { status: 'Finished' as const, completedPieces: 2, actualSeconds: 1 }, 'mfg-01/op-2': { status: 'Finished' as const, completedPieces: 2, actualSeconds: 1 } } }
  serve(done, { ...plan, jobs: plan.jobs.map((job) => ({ ...job, status: 'Finished' as const })) })
  await render(done)
  await choose(cell(2).querySelector('select')!, 'Lathe')
  await type(field<HTMLInputElement>(2, 'Time / part'), '0:20')
  await act(async () => button('Save (1)').click())
  const review = host.querySelector('dialog[open]')!
  expect(review.textContent).toContain("Quality's lot of 2 pieces, 2 already approved, will be withdrawn")
  await act(async () => button('Save changes', review).click())
  const body = JSON.parse(String(saveRequest()?.[1]?.body))
  expect(body.parts[0].reinspect).toEqual({ qualityRevision: 4 })
  expect(body.parts[0].steps[2]).toEqual({ type: 'Lathe', hoursPerPiece: '0:20', machineId: 'lathe-1' })
})
