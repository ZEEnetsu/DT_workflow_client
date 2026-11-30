// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StdPurchaseMinor } from './StdPurchaseMinor'
import type { MinorLine } from './std-api'

const part = { partNo: '5069-001-001', description: 'Relay', modelNo: 'R1', make: 'Maker' }
const lines: MinorLine[] = [
  { id: 'newer', orderCode: '5070', machineName: 'Rotary', orderStatus: 'Active', orderQty: 2, receivedQty: 0, revision: 3, approvedAt: '2026-11-29T08:00:00Z', routedAt: '2026-11-29T09:00:00Z', part },
  { id: 'older', orderCode: '5069', machineName: 'Press', orderStatus: 'Active', orderQty: 5, receivedQty: 5, revision: 4, approvedAt: '2026-11-28T08:00:00Z', routedAt: '2026-11-28T09:00:00Z', part: { ...part, partNo: '5069-001-002' } },
]

let root: Root
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith('/minor/lines') ? { lines: lines.map((line) => line.id === 'newer' && fetchMock.mock.calls.some(([path]) => String(path).endsWith('/newer/receive')) ? { ...line, receivedQty: 2, revision: 4 } : line) } : { line: {} }), { headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

it('shows the single cross-order sheet, reviews the full quantity, and keeps received rows visible', async () => {
  await act(async () => root.render(<StdPurchaseMinor />))
  expect([...document.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Machine Name', 'Part no.', 'Description', 'Model No.', 'QTY', 'Make', 'Action'])
  expect([...document.querySelectorAll('tbody tr')].map((row) => row.textContent)).toEqual([expect.stringContaining('Rotary'), expect.stringContaining('Press')])
  expect(document.querySelectorAll('tbody button')).toHaveLength(1)
  await act(async () => document.querySelector<HTMLButtonElement>('tbody button')!.click())
  expect(document.querySelector('dialog')?.textContent).toContain('2 remaining')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.includes('Confirm receipt'))!.click())
  const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/minor/lines/newer/receive'))!
  expect(JSON.parse(request[1].body)).toEqual({ revision: 3 })
  expect(document.querySelectorAll('tbody button')).toHaveLength(0)
  expect(document.querySelectorAll('tbody tr')).toHaveLength(2)
})
