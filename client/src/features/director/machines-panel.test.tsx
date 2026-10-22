// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MachinesPanel } from './MachinesPanel'
import type { Project } from './api'
import { orderQuantity, orderShort, requiredPieces } from '../../domain/model'
import type { Part, VendorFlow } from '../../domain/types'

const project: Project = { code: '5069', name: 'Bolt Press Machine', status: 'Active', revision: 4, codeLocked: true, machineCount: 3, serialPrefix: 'BPM', machineNames: ['1-BPM5069', '2-BPM5069', '3-BPM5069'] }
const machines = { serialPrefix: 'BPM', machines: [
  { serial: 1, name: '1-BPM5069', status: 'Assembled', assembled: 2, assemblies: 2 },
  { serial: 2, name: '2-BPM5069', status: 'In build', assembled: 1, assemblies: 2 },
  { serial: 3, name: '3-BPM5069', status: 'Not started', assembled: 0, assemblies: 2 },
] }
const impact = { from: 3, to: 5, added: ['4-BPM5069', '5-BPM5069'], removed: [], parts: [{ partNo: '5069-001-001', partName: 'Plate', before: 6, after: 10, ordered: 6, short: 4, spare: 0 }] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})
const button = (label: string) => [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label) as HTMLButtonElement | undefined
const click = async (element?: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await flush() }
const type = async (element: HTMLTextAreaElement, value: string) => {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('Director machines panel', () => {
  it('lists each machine with its progress and changes the count through a preview of what it does', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/projects/5069/machines' && init?.method !== 'POST') return response(machines)
      if (url === '/api/projects/5069/machines/impact?count=5') return response(impact)
      if (init?.method === 'POST') return response({ project: { ...project, revision: 5, machineCount: 5 }, impact })
      return response({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetcher)
    const changed = vi.fn()
    await act(async () => root.render(<MachinesPanel project={project} canEdit onChanged={changed} />))
    await flush()
    expect([...host.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['1-BPM50692/2 assemblies builtAssembled', '2-BPM50691/2 assemblies builtIn build', '3-BPM50690/2 assemblies builtNot started'])
    expect(host.textContent).toContain('Serials n-BPM5069')
    expect(button('Change')!.disabled).toBe(true)
    await click(button('One machine more'))
    await click(button('One machine more'))
    await click(button('Change'))
    const dialog = document.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('3 → 5 machines')
    expect(dialog.textContent).toContain('Adds 4-BPM5069, 5-BPM5069.')
    expect(dialog.textContent).toContain('1 part already ordered will be short: 5069-001-001 (4 pcs). PPC re-orders them once the purchase order is received.')
    // An active order's change needs a reason in words, checked beside the field before anything is sent.
    const reason = dialog.querySelector('textarea')!
    await click(button('Build 5 machines'))
    expect(dialog.textContent).toContain('Reason for the change is required.')
    expect(reason.getAttribute('aria-invalid')).toBe('true')
    await type(reason, 'ok')
    expect(dialog.textContent).toContain('Write a short reason for the change in words (at least 4 characters).')
    expect(fetcher.mock.calls.some(([, call]) => call?.method === 'POST')).toBe(false)
    await type(reason, 'Client ordered two more')
    expect(reason.getAttribute('aria-invalid')).toBe('false')
    await click(button('Build 5 machines'))
    const [, init] = fetcher.mock.calls.find(([, call]) => call?.method === 'POST')!
    expect(JSON.parse(String(init!.body))).toEqual({ count: 5, revision: 4, confirm: true, reason: 'Client ordered two more' })
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ machineCount: 5, revision: 5 }))
  })

  it('stops a change that would remove a machine already building, and offers no change on a completed order', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('impact')
      ? response({ from: 3, to: 1, added: [], removed: ['3-BPM5069'], blocked: '1-BPM5069, 2-BPM5069 have started building, so the order needs at least 2 machines.', parts: [] })
      : response(machines)))
    await act(async () => root.render(<MachinesPanel project={project} canEdit onChanged={() => undefined} />))
    await flush()
    await click(button('One machine less'))
    await click(button('One machine less'))
    await click(button('Change'))
    expect(document.querySelector('dialog[open]')!.textContent).toContain('1-BPM5069, 2-BPM5069 have started building, so the order needs at least 2 machines.')
    expect(button('Build 1 machine')!.disabled).toBe(true)
    await act(async () => root.render(<MachinesPanel project={{ ...project, status: 'Completed' }} canEdit onChanged={() => undefined} />))
    await flush()
    expect(button('Change')).toBeUndefined()
  })

  it('changes a draft order without asking for a reason', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => init?.method === 'POST' ? response({ project: { ...project, status: 'Draft', revision: 5, machineCount: 4 }, impact })
      : url.includes('impact') ? response({ ...impact, to: 4, added: ['4-BPM5069'] }) : response(machines))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MachinesPanel project={{ ...project, status: 'Draft' }} canEdit onChanged={() => undefined} />))
    await flush()
    await click(button('One machine more'))
    await click(button('Change'))
    expect(document.querySelector('dialog[open] textarea')).toBeNull()
    await click(button('Build 4 machines'))
    const [, init] = fetcher.mock.calls.find(([, call]) => call?.method === 'POST')!
    expect(JSON.parse(String(init!.body))).toEqual({ count: 4, revision: 4, confirm: true })
  })
})

describe('quantities for every machine', () => {
  const sent = (orderQty: number, extra: Partial<VendorFlow> = {}): VendorFlow => ({ selectedVendorCodes: ['V1'], rfqSubject: '', rfqBody: '', quotes: [], winningVendorCode: 'V1', orderSentAt: '2026-10-10T00:00:00Z', orderDate: '2026-10-10', deliveryStatus: 'Ordered', orderQty, ...extra })
  const part = (vendor: VendorFlow): Part => ({ id: 'a', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, units: 5, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Vendor', vendor } })
  it('multiplies the per-machine quantity, and shows pieces a sent order did not ask for until it is received', () => {
    expect(requiredPieces({ quantity: 2, units: 5 })).toBe(10)
    expect(requiredPieces({ quantity: 2 })).toBe(2)
    expect(orderQuantity(part(sent(6)))).toBe(6)
    expect(orderShort(part(sent(6)))).toBe(4)
    expect(orderShort(part(sent(6, { deliveryStatus: 'Received' })))).toBe(0)
    expect(orderShort(part(sent(6, { reorder: { lotIds: [], startedAt: '', startedBy: '' } })))).toBe(0)
    expect(orderShort(part({ ...sent(6), orderSentAt: undefined, orderQty: undefined }))).toBe(0)
  })
})
