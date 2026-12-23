// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Machinist, ShopMachine } from '../../domain/types'
import { DirectorMachinesPage } from '../director/Machines'
import { MachineSettingsDialog } from '../ppc/MachineDialogs'
import { cncPlan, plannedJob } from '../ppc/machine-plan-fixtures'
import type { MachinePlanView } from '../ppc/machine-plan-api'
import type { ShopMachineEntry } from './machines-api'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const people: Machinist[] = [
  { id: 'worker', code: 'MCH-001', name: 'Sanjay', skills: ['CNC'], addedAt: '', addedBy: '' },
  { id: 'rohan', code: 'MCH-002', name: 'Rohan', skills: ['CNC', 'VMC'], addedAt: '', addedBy: '' },
  { id: 'kavya', code: 'MCH-003', name: 'Kavya', skills: ['Lathe'], addedAt: '', addedBy: '' },
]
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const dialog = () => document.querySelector('dialog[open]')!
const buttonIn = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const choose = async (select: HTMLSelectElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })) })
const type = async (input: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
const sent = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method && init.method !== 'GET').map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init!.body)) }))

describe('PPC machine settings', () => {
  const settings = async (machine: ShopMachine, view: MachinePlanView, onSaved = vi.fn()) => {
    vi.stubGlobal('fetch', vi.fn(async () => response(view)))
    await act(async () => root.render(<MachineSettingsDialog machine={machine} view={view} people={people} onClose={() => undefined} onSaved={onSaved} />))
    return onSaved
  }
  const cnc = (view: MachinePlanView) => view.shopMachines.find((item) => item.id === 'cnc')!

  it("shows who takes over the machine's waiting and running work and saves the new machinist", async () => {
    const view = cncPlan()
    const onSaved = await settings(cnc(view), view)
    const select = dialog().querySelector('select')!
    expect([...select.options].map((option) => option.textContent)).toEqual(['No machinist', 'Sanjay (MCH-001)', 'Rohan (MCH-002)'])
    expect(dialog().textContent).toContain('Sanjay keeps 4 waiting operations and 1 running or on hold on CNC-1.')
    expect(buttonIn(dialog(), 'Save settings').disabled).toBe(true)
    await choose(select, 'rohan')
    expect(dialog().textContent).toContain('Rohan takes over 4 waiting operations and 1 running or on hold on CNC-1.')
    expect(dialog().textContent).toContain('MachinistSanjayRohan')
    await act(async () => buttonIn(dialog(), 'Save settings').click())
    await flush()
    expect(sent()).toEqual([{ url: '/api/machine-plan/machines/cnc/settings', body: { revision: 0, machinistId: 'rohan', setupMinutes: 0, status: 'Active' } }])
    expect(onSaved.mock.calls[0][1]).toBe('CNC-1 settings saved · Rohan runs it now')
  })

  it('refuses a machinist busy on another machine, a bad setup time, and going out of service with work running', async () => {
    const view = cncPlan([...cncPlan().jobs, plannedJob('v/op-1', '5069-001-020', 0, 30, { machineId: 'vmc', type: 'VMC', machinistId: 'rohan', status: 'Paused' })])
    view.shopMachines = view.shopMachines.map((item) => item.id === 'vmc' ? { ...item, machinistId: 'rohan' } : item)
    await settings(cnc(view), view)
    const select = dialog().querySelector('select')!
    expect([...select.options].map((option) => option.textContent)).toContain('Rohan (MCH-002) · also on VMC-1')
    await choose(select, 'rohan')
    expect(select.getAttribute('aria-invalid')).toBe('true')
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('Rohan has work running or on hold on VMC-1. Stop or finish one of the two jobs first.')
    expect(buttonIn(dialog(), 'Save settings').disabled).toBe(true)
    await choose(select, 'worker')
    const setup = dialog().querySelector<HTMLInputElement>('input[type="number"]')!
    await type(setup, '-3')
    expect(setup.getAttribute('aria-invalid')).toBe('true')
    expect(dialog().textContent).toContain('Enter whole minutes from 0 to 600.')
    await type(setup, '25')
    await act(async () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')][1].click())
    expect(dialog().textContent).toContain('Stop the 1 operation running or on hold on CNC-1 first.')
    expect(buttonIn(dialog(), 'Save settings').disabled).toBe(true)
  })

  it('has no machinist to choose on a quick machine', async () => {
    const view = cncPlan()
    view.shopMachines = [...view.shopMachines, { id: 'drill', code: 'DRILL-1', type: 'Drilling M/C', status: 'Active', revision: 2, machinistId: null }]
    await settings(view.shopMachines.at(-1)!, view)
    expect(dialog().querySelector('select')).toBeNull()
    expect(dialog().textContent).toContain('Quick machine: no fixed machinist.')
    await type(dialog().querySelector<HTMLInputElement>('input[type="number"]')!, '5')
    await act(async () => buttonIn(dialog(), 'Save settings').click())
    await flush()
    expect(sent()[0].body).toEqual({ revision: 2, machinistId: null, setupMinutes: 5, status: 'Active' })
  })
})

describe('Director machine directory', () => {
  const entries: ShopMachineEntry[] = [
    { id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active', setupMinutes: 10, revision: 3, quick: false, machinist: { id: 'worker', code: 'MCH-001', name: 'Sanjay' }, openOperations: 5, createdAt: '2026-12-01T05:00:00.000Z', createdBy: 'Director' },
    { id: 'vmc', code: 'VMC-1', type: 'VMC', status: 'Active', setupMinutes: 0, revision: 0, quick: false, openOperations: 1, createdAt: '2026-12-01T05:00:00.000Z', createdBy: 'Director' },
    { id: 'drill', code: 'DRILL-1', type: 'Drilling M/C', status: 'Out of service', setupMinutes: 0, revision: 1, quick: true, openOperations: 0, createdAt: '2026-12-01T05:00:00.000Z', createdBy: 'Director' },
  ]
  it('lists the machines with who runs them and adds one from a dialog', async () => {
    const lathe: ShopMachineEntry = { id: 'lathe', code: 'LATHE-1', type: 'Lathe', status: 'Active', setupMinutes: 15, revision: 0, quick: false, openOperations: 0, createdAt: '2026-12-14T05:00:00.000Z', createdBy: 'Director' }
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST' ? response({ machines: [...entries, lathe], id: 'lathe' }) : response({ machines: entries })))
    await act(async () => root.render(<MemoryRouter><DirectorMachinesPage /></MemoryRouter>))
    await flush()
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Code', 'Type', 'Machinist', 'Setup', 'Open operations', 'Status', 'Updated', 'Edit'])
    expect([...host.querySelectorAll('tbody tr')].map((row) => row.querySelector('td')?.textContent)).toEqual(['VMC-1', 'CNC-1'])
    expect(host.querySelector('tbody')?.textContent).toContain('No machinist yet')
    expect(host.textContent).toContain('Without a machinist')
    await act(async () => buttonIn(host, 'Out of service1').click())
    expect(host.querySelector('tbody')?.textContent).toContain('Shared · whoever is free')
    await act(async () => buttonIn(host, 'Add machine').click())
    const code = dialog().querySelector<HTMLInputElement>('input:not([type])')!
    await type(code, 'LATHE-1')
    await choose(dialog().querySelector('select')!, 'Lathe')
    await type(dialog().querySelector<HTMLInputElement>('input[type="number"]')!, '15')
    await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(sent()).toEqual([{ url: '/api/machine-plan/machines', body: { code: 'LATHE-1', type: 'Lathe', setupMinutes: 15 } }])
    expect(said()).toContain('LATHE-1 added. PPC picks its machinist in Machine settings.')
    expect([...host.querySelectorAll('tbody tr')].map((row) => row.querySelector('td')?.textContent)).toContain('LATHE-1')
  })
})
