// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Part } from '../../domain/types'
import { DeletePartDialog } from './DeletePartDialog'

const part = { id: 'model-part', partNo: '5069-001-001', partName: 'Bracket', revision: 3 } as Part
let root: Root, host: HTMLDivElement, removed: ReturnType<typeof vi.fn>, requests: { url: string; init?: RequestInit }[]
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  requests = []; removed = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, init })
    return init?.method === 'DELETE' ? reply({ orderCode: '5069-2', removed: true }) : reply({ orders: [
      { code: '5069', status: 'Active', partRevision: 4, blockedReason: 'RFQ sent' },
      { code: '5069-2', status: 'Draft', partRevision: 2 },
    ] })
  }))
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

it('reviews and removes only the chosen eligible order copy with both revisions', async () => {
  await act(async () => root.render(<DeletePartDialog part={part} modelCode="5069" onClose={vi.fn()} onDeleted={removed} />))
  expect(host.textContent).toContain('The model part and other orders remain')
  expect(host.textContent).toContain('Remove 5069-001-001 from order 5069-2')
  const options = [...host.querySelectorAll<HTMLInputElement>('input[type=radio]')]
  expect(options.map((item) => [item.disabled, item.checked])).toEqual([[true, false], [false, true]])
  await act(async () => { host.querySelector<HTMLButtonElement>('footer button:last-child')!.click() })
  expect(requests[1].url).toBe('/api/models/5069/orders/5069-2/parts/model-part')
  expect(requests[1].init?.method).toBe('DELETE')
  expect(JSON.parse(String(requests[1].init?.body))).toEqual({ revision: 3, partRevision: 2 })
  expect(removed).toHaveBeenCalledWith('5069-2')
})

it('keeps the review open and shows a stale-copy error', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'DELETE'
    ? reply({ error: 'This part changed after you opened it.' }, 409)
    : reply({ orders: [{ code: '5069-2', status: 'Draft', partRevision: 2 }] })))
  await act(async () => root.render(<DeletePartDialog part={part} modelCode="5069" onClose={vi.fn()} onDeleted={removed} />))
  await act(async () => { host.querySelector<HTMLButtonElement>('footer button:last-child')!.click() })
  expect(host.querySelector('dialog[open]')).toBeTruthy()
  expect(host.querySelector('[role=alert]')?.textContent).toContain('This part changed after you opened it.')
  expect(removed).not.toHaveBeenCalled()
})
