// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeedState } from '../../data/demo'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { OperationPlanningPage } from './OperationPlanning'

const profile = { user: { id: 'ppc', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const seed = createSeedState()
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '\\$&') } })
  Element.prototype.scrollIntoView = vi.fn()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(seed), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const cell = (key: string) => host.querySelector<HTMLElement>(`[data-cell="mfg-01::${key}"]`)!
const edit = async (key: string) => act(async () => cell(key).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 })))
const setInput = async (value: string) => {
  const input = cell('operations.0.hours').querySelector<HTMLInputElement>('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

it('edits in the sheet, calculates batch hours live, and reviews changes before saving', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={seed} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
  expect(host.querySelector('th[title="Select every Operation 1 hr/part cell"]')?.classList.contains('text-right')).toBe(true)
  expect(cell('operations.0.hours').getAttribute('title')).toContain('Choose this operation first')
  await edit('operations.0.type')
  await act(async () => [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent === 'VMC')!.click())
  expect(cell('operations.0.type').textContent).toContain('VMC')
  expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Needs estimate')
  await edit('operations.0.hours')
  await setInput('1:15')
  expect(cell('operations.0.hours').textContent).toContain('Batch 2 hr 30 min')
  expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Estimated')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.includes('Save (2)'))!.click())
  const review = host.querySelector('dialog[aria-labelledby="save-sheet-title"]')!
  expect(review.textContent).toContain('Operation 1 operation')
  expect(review.textContent).toContain('Operation 1 hr/part')
  expect(review.textContent).toContain('No reason needed for operation planning edits.')
})

it('shifts later steps and their hours when an early operation is removed without a reason', async () => {
  const planned = { ...seed, parts: seed.parts.map((part) => part.id === 'mfg-01' ? { ...part, ppc: { ...part.ppc, operations: [
    { type: 'VMC' as const, hoursPerPiece: '1.25' }, { type: 'VMC' as const, hoursPerPiece: '0.5' }, { type: 'Welding' as const, hoursPerPiece: '0.75' },
  ] } } : part) }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(planned), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={planned} initialReady><OperationPlanningPage /></DemoProvider></AuthProvider></MemoryRouter>))
  await edit('operations.0.type')
  await act(async () => [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent === 'Remove operation')!.click())
  expect(cell('operations.0.type').textContent).toContain('VMC')
  expect(cell('operations.0.hours').textContent).toContain('0 hr 30 min')
  expect(cell('operations.1.type').textContent).toContain('Welding')
  expect(cell('operations.1.hours').textContent).toContain('0 hr 45 min')
  expect(cell('operations.2.type').textContent).toContain('Choose operation')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((node) => /^Save \(/.test(node.textContent?.trim() ?? ''))!.click())
  const review = host.querySelector('dialog[aria-labelledby="save-sheet-title"]')!
  expect(review.textContent).toContain('Operation 2 operation')
  expect(review.textContent).toContain('No reason needed for operation planning edits.')
  expect(review.querySelector('textarea[aria-label="Reason for changes"]')).toBeNull()
})
