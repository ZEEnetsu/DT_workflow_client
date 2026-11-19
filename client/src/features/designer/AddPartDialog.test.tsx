// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddPartDialog } from './AddPartDialog'

const assemblies = { assemblies: [{ code: '001', name: 'Base frame', nextPartNo: '5069-001-005' }, { code: '002', name: 'Press head', nextPartNo: '5069-002-002' }], nextAssemblyCode: '003' }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  sessionStorage.clear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })

const field = <T extends HTMLElement = HTMLInputElement>(label: string) => {
  const found = [...host.querySelectorAll('label')].find((item) => item.textContent?.trim().startsWith(label))
  return found?.querySelector('input, select') as T | undefined
}
const type = async (control: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true })) }) }
const choose = async (control: HTMLSelectElement, value: string) => { await act(async () => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) }) }

describe('Add part', () => {
  it('suggests the next number, offers a new assembly, and posts the import columns', async () => {
    const created = { id: 'new', partNo: '5069-003-001', kind: 'STD' }
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST' ? response({ part: created }) : response(assemblies))
    vi.stubGlobal('fetch', fetcher)
    const onCreated = vi.fn()
    await act(async () => root.render(<AddPartDialog machineCode="5069" onClose={() => undefined} onCreated={onCreated} />))
    await flush()
    expect(field('Part number')!.value).toBe('5069-001-005')
    await choose(field<HTMLSelectElement>('Assembly')!, '002')
    expect(field('Part number')!.value).toBe('5069-002-002')
    await choose(field<HTMLSelectElement>('Assembly')!, 'new')
    expect(field('Part number')!.value).toBe('5069-003-001')
    await type(field('Assembly name')!, 'Guard')

    // MFG details are offered only for MFG parts.
    expect(field('Hardening')).toBeDefined()
    await choose(field<HTMLSelectElement>('List')!, 'STD')
    expect(field('Hardening')).toBeUndefined()

    await type(field('Part name')!, 'Hex bolt M10')
    await type(field('Quantity')!, '12')
    await type(field('Material')!, 'Steel 8.8')
    await choose(field<HTMLSelectElement>('Priority')!, 'High')
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(post[0]).toBe('/api/models/5069/parts')
    expect(JSON.parse(String(post[1]!.body))).toEqual({ kind: 'STD', partNo: '5069-003-001', partName: 'Hex bolt M10', assemblyName: 'Guard', priority: 'High', quantity: 12, material: 'Steel 8.8', hardening: '', surfaceTreatment: '', drawnBy: '' })
    expect(onCreated).toHaveBeenCalledWith(created)
  })

  it('keeps the list fixed when opened from a list tab and re-suggests after a clash', async () => {
    let calls = 0
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return response({ error: 'Part number 5069-001-005 already exists.' }, 409)
      calls++
      return response(calls === 1 ? assemblies : { ...assemblies, assemblies: [{ ...assemblies.assemblies[0], nextPartNo: '5069-001-006' }, assemblies.assemblies[1]] })
    })
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<AddPartDialog machineCode="5069" kind="MFG" onClose={() => undefined} onCreated={() => undefined} />))
    await flush()
    expect(field('List')).toBeUndefined()
    await type(field('Part name')!, 'Guide pin')
    await type(field('Material')!, 'EN24')
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(host.querySelector('[role=alert]')?.textContent).toContain('already exists')
    expect(field('Part number')!.value).toBe('5069-001-006')
    expect(field('Part name')!.value).toBe('Guide pin')
  })

  it('shows the import rules next to each field and posts nothing while one fails', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST' ? response({ part: {} }) : response(assemblies))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<AddPartDialog machineCode="5069" kind="MFG" onClose={() => undefined} onCreated={() => undefined} />))
    await flush()
    const messages = () => [...host.querySelectorAll('[role=alert]')].map((item) => item.textContent)
    const submit = async () => { await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
    // Nothing shows before typing; pressing Add part shows what is missing.
    expect(messages()).toEqual([])
    await submit()
    expect(messages()).toEqual(['Part name is required.', 'Material is required.'])
    await type(field('Part name')!, 'x'.repeat(121))
    await type(field('Quantity')!, '2.5')
    await type(field('Material')!, 'EN​24')
    await type(field('Hardening')!, '***')
    expect(messages()).toEqual(['Part name can be at most 120 characters.', 'Quantity must be a whole number.', 'Material contains hidden characters. Retype it.', 'Hardening needs letters or digits.'])
    expect(field('Part name')!.getAttribute('aria-invalid')).toBe('true')
    await type(field('Quantity')!, '100001')
    expect(messages()).toContain('Quantity must be from 1 to 1,00,000.')
    await submit()
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })
})
