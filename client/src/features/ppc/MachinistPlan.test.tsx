// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSeedState } from '../../data/demo'
import { planRows } from '../../domain/operation-queue'
import { moveTo, pinTo, queueKey } from '../../domain/operation-queue-rules'
import type { AppState, OperationQueue, OperationStep, Part, QueueItem } from '../../domain/types'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { MachinistPlanPage } from './MachinistPlan'

const profile = { user: { id: 'ppc', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'machinists:read', 'machinists:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const steps = (types: OperationStep['type'][]): OperationStep[] => types.map((type, index) => ({ id: `op-${index + 1}`, type, hoursPerPiece: index === 0 ? '1.5' : '' }))
const ROUTES: Record<string, OperationStep['type'][]> = {
  'mfg-01': ['VMC', 'CNC', 'Drilling M/C', 'Tapping', 'Welding'],
  'mfg-02': ['Lathe', 'Milling M/C', 'Surface Grinder', 'VMC', 'Lathe'],
  'mfg-06': ['Welding', 'Drilling M/C', 'Tapping', 'CNC', 'VMC'],
  'xtra-1': ['CNC', 'VMC', 'Lathe', 'Tapping', 'Welding'],
  'xtra-2': ['Lathe', 'CNC', 'Drilling M/C', 'Surface Grinder', 'VMC'],
  'xtra-3': ['Milling M/C', 'Lathe', 'VMC', 'CNC', 'Tapping'],
}

/**
 * Six in-house parts with five operations each: 30 rows, so page 2 starts at #26. One row is pinned to the top,
 * one to the bottom; parts take turns operation by operation, which keeps each part's route in order.
 */
function fixture(): AppState {
  const seed = createSeedState()
  const template = seed.parts.find((part) => part.id === 'mfg-02')!
  const extra = ['xtra-1', 'xtra-2', 'xtra-3'].map((id, n): Part => ({ ...template, id, partNo: `DT-5069-10${n + 1}`, partName: `Extra part ${n + 1}` }))
  const parts = [...seed.parts, ...extra].map((part) => ROUTES[part.id] ? { ...part, ppc: { ...part.ppc, operations: steps(ROUTES[part.id]) } } : part)
  const ids = Object.keys(ROUTES)
  const items: QueueItem[] = []
  for (let index = 0; index < 5; index++) for (const partId of ids) items.push({ partId, stepId: `op-${index + 1}` })
  items[0] = { ...items[0], pin: 'top', machinistId: 'mch-1' } // mfg-01 Op 1 VMC, Sanjay
  items[1] = { ...items[1], machinistId: 'mch-2' } // mfg-02 Op 1 Lathe, Arvind (material received)
  items[29] = { ...items[29], pin: 'bottom' } // xtra-3 Op 5 Tapping
  return { ...seed, parts, operationQueues: { '5069': { revision: 0, items } } }
}

let host: HTMLDivElement, root: Root, state: AppState, calls: { url: string; body?: Record<string, unknown> }[], conflict: boolean
/** A stand-in server: applies each change with the same rules and bumps the revision. */
function server(url: string, init?: RequestInit) {
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined
  calls.push({ url, body })
  if (!url.includes('/operation-queue')) return new Response(JSON.stringify(state), { status: 200, headers: { 'Content-Type': 'application/json' } })
  const queue = state.operationQueues!['5069']
  if (conflict || body!.revision !== queue.revision) return new Response(JSON.stringify({ error: 'The operation plan changed after you opened it. The list has been refreshed; try again.' }), { status: 409 })
  const entries = queue.items.map((item) => ({ ...item, key: queueKey(item.partId, item.stepId), index: Number(item.stepId.slice(3)) - 1 }))
  const key = String(body!.key)
  const next = body!.action === 'move' ? moveTo(entries, key, Number(body!.to)).entries! : body!.action === 'pin' ? pinTo(entries, key, body!.pin as 'top' | null).entries!
    : entries.map((item) => item.key === key ? { ...item, machinistId: (body!.machinistId as string | null) ?? undefined } : item)
  const updated: OperationQueue = { revision: queue.revision + 1, items: next.map(({ partId, stepId, pin, machinistId }) => ({ partId, stepId, ...(pin ? { pin } : {}), ...(machinistId ? { machinistId } : {}) })) }
  state = { ...state, operationQueues: { '5069': updated } }
  return new Response(JSON.stringify({ queue: updated }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '\\$&') } })
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  sessionStorage.clear()
  state = fixture(); calls = []; conflict = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => server(url, init)))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const render = (path = '/ppc/machinist-plan') => act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady><MachinistPlanPage /></DemoProvider></AuthProvider></MemoryRouter>))
const row = (key: string) => host.querySelector<HTMLTableRowElement>(`[data-plan-row="${key}"]`)!
const numbers = () => [...host.querySelectorAll('[data-plan-row]')].map((node) => node.querySelector('td:nth-child(2) strong')!.textContent)
const handle = (key: string) => row(key).querySelector<HTMLButtonElement>('button[aria-roledescription="draggable row"]')!
const press = (target: Element, key: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
const said = () => host.querySelector('[aria-live="assertive"]')!.textContent
const posts = () => calls.filter((call) => call.url.includes('/operation-queue')).map((call) => call.body)
const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.trim().startsWith(text))!
const type = (input: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })

describe('machinist plan page', () => {
  it('numbers every operation across the batch, pins rows with a lock, and continues the numbers on page 2', async () => {
    await render()
    expect(host.textContent).toContain('Machinist operation plan')
    expect(numbers()).toHaveLength(25)
    expect(numbers().slice(0, 3)).toEqual(['#1', '#2', '#3'])
    const pinned = row('mfg-01/op-1')
    expect(pinned.dataset.pinned).toBe('top')
    expect(pinned.querySelector('button[aria-roledescription]')).toBeNull()
    expect(pinned.textContent).toContain('Pinned to the top')
    expect(row('mfg-02/op-1').textContent).toContain('Op 1 of 5 · Lathe')
    expect(row('mfg-02/op-1').textContent).toContain('1 hr 30 min/pc')
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!.click())
    expect(numbers()).toEqual(['#26', '#27', '#28', '#29', '#30'])
    expect(row('xtra-3/op-5').dataset.pinned).toBe('bottom')
  })

  it('moves with the keyboard: Space lifts, arrows skip places the route forbids, Space drops and saves at once', async () => {
    await render()
    // mfg-01 Op 2 (CNC) is #7; its Op 1 is pinned at #1, so it may go up to #2.
    const lifted = handle('mfg-01/op-2')
    await press(lifted, ' ')
    expect(said()).toContain('Picked up 5069-001-001 · Op 2 · CNC, #7 of 30. It can go to #2–12.')
    for (let step = 0; step < 5; step++) await press(lifted, 'ArrowUp')
    expect(row('mfg-02/op-1').dataset.drop).toBe('before')
    await press(lifted, 'ArrowUp')
    expect(said()).toContain('Cannot go higher: Op 2 must stay after Op 1 (#1).')
    await press(lifted, ' ')
    expect(posts()).toEqual([{ action: 'move', key: 'mfg-01/op-2', to: 2, revision: 0 }])
    expect(numbers()[1]).toBe('#2')
    expect(row('mfg-01/op-2').querySelector('td:nth-child(2)')!.textContent).toBe('#2')
    expect(host.textContent).toContain('5069-001-001 · Op 2 · CNC moved from #7 to #2.')
  })

  it('cancels a keyboard move with Escape and leaves the list as it was', async () => {
    await render()
    const lifted = handle('mfg-02/op-2')
    await press(lifted, 'Enter')
    await press(lifted, 'ArrowDown')
    await press(lifted, 'Escape')
    expect(said()).toContain('Cancelled.')
    expect(posts()).toEqual([])
    expect(host.querySelector('[data-drop]')).toBeNull()
  })

  it('moves to a typed number across pages, refusing pinned places in the field itself', async () => {
    await render()
    await act(async () => row('mfg-06/op-1').querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click())
    const menu = document.body.querySelector('[role="menu"]')!
    // Its Op 2 is at #9, so it can go no lower than #8, and its later operations must be pinned first.
    expect(button('Pin to bottom', menu).textContent).toContain('Pin Op 5 to the bottom first.')
    expect(button('Move to bottom', menu).textContent).toContain('#8')
    await act(async () => button('Move to #', menu).click())
    const dialog = document.body.querySelector('dialog[open]')!
    const input = dialog.querySelector<HTMLInputElement>('input')!
    await type(input, '1')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(dialog.textContent).toContain('#1 is pinned to the top. Choose #2–8.')
    await type(input, '8')
    expect(dialog.textContent).toContain('Lands at #8, on page 1')
    await act(async () => button('Move to #8', dialog).click())
    expect(posts()).toEqual([{ action: 'move', key: 'mfg-06/op-1', to: 8, revision: 0 }])
    expect(row('mfg-06/op-1').querySelector('td:nth-child(2)')!.textContent).toBe('#8')
  })

  it('offers only machinists with the operation\'s skill, saves the choice, and undoes it', async () => {
    await render()
    const select = row('mfg-01/op-2').querySelector<HTMLSelectElement>('select')!
    expect([...select.options].map((option) => option.textContent)).toEqual(['Unassigned', 'Sanjay Kumar · MCH-001 · 1 op'])
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'mch-1'); select.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(posts()).toEqual([{ action: 'assign', key: 'mfg-01/op-2', machinistId: 'mch-1', revision: 0 }])
    expect(host.textContent).toContain('Sanjay Kumar (MCH-001) will do 5069-001-001 · Op 2 · CNC.')
    expect(row('mfg-01/op-2').textContent).toContain('Material pending')
    await act(async () => button('Undo', host).click())
    expect(posts()[1]).toEqual({ action: 'assign', key: 'mfg-01/op-2', machinistId: null, revision: 1 })
    expect(row('mfg-01/op-2').querySelector('td:nth-child(5)')!.textContent).toBe('Unassigned')
  })

  it('puts the list back and reloads the plan when someone else changed it first', async () => {
    await render()
    conflict = true
    const lifted = handle('mfg-02/op-2')
    await press(lifted, ' ')
    await press(lifted, 'ArrowDown')
    await press(lifted, 'ArrowDown')
    await press(lifted, ' ')
    expect(host.textContent).toContain('The operation plan changed after you opened it.')
    expect(calls.some((call) => call.url.includes('/api/workspace'))).toBe(true)
    expect(row('mfg-02/op-2').querySelector('td:nth-child(2)')!.textContent).toBe('#8')
  })

  it('opens on a part from its drawer link, marking its operations', async () => {
    await render('/ppc/machinist-plan?part=xtra-3')
    expect(row('xtra-3/op-1').dataset.selected).toBe('true')
    expect(row('xtra-3/op-2').dataset.selected).toBe('true')
    expect(row('mfg-01/op-1').dataset.selected).toBeUndefined()
  })
})

describe('machinist plan rows', () => {
  it('derives each status from the machinist and the raw material', () => {
    const base = fixture()
    const items = base.operationQueues!['5069'].items.map((item, index) => index === 2 ? { ...item, machinistId: 'mch-3' } : index === 3 ? { ...item, machinistId: 'gone' } : item)
    const machinists = base.machinists!.map((person) => person.id === 'mch-3' ? { ...person, removedAt: '2026-12-05T00:00:00.000Z' } : person)
    const rows = planRows({ ...base, machinists, operationQueues: { '5069': { revision: 0, items } } }, '5069')
    expect(rows.slice(0, 5).map((row) => [row.key, row.status, row.check])).toEqual([
      ['mfg-01/op-1', 'Material pending', undefined],
      ['mfg-02/op-1', 'Ready', undefined],
      ['mfg-06/op-1', 'Check machinist', 'Deleted from the directory'],
      ['xtra-1/op-1', 'Check machinist', 'Not in the directory'],
      ['xtra-2/op-1', 'Unassigned', undefined],
    ])
    expect(rows.map((row) => row.position)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1))
  })
})
