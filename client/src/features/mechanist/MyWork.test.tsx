// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PlannedJob } from '../ppc/machine-plan-api'
import { MyWorkPage } from './MyWork'

const job = (over: Partial<PlannedJob>): PlannedJob => ({ key: 'a/op-2', partId: 'a', stepId: 'op-2', index: 1, steps: 2, modelNo: '5069', modelName: 'Press', orderCode: '5069',
  partNo: '5069-001-001', partName: 'Plate', type: 'CNC', machineId: 'cnc', machinistId: 'me', priority: 'Normal', pieces: 4, completedPieces: 1,
  status: 'Running', estimateMinutes: 240, actualMinutes: 30, remainingMinutes: 180, workedSeconds: 1800, previousKey: 'a/op-1', readyPieces: 1, startMinutes: 0, ...over })
let host: HTMLDivElement, root: Root, calls: { path: string; body?: Record<string, unknown> }[]
const work = (jobs: PlannedJob[]) => ({ revision: 7, asOf: new Date().toISOString(), person: { id: 'me', code: 'MCH-001', name: 'Sanjay' }, machines: [{ id: 'cnc', code: 'CNC-1', type: 'CNC', status: 'Active' }], jobs })
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  calls = []
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const serve = (jobs: PlannedJob[]) => vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
  calls.push({ path: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined })
  return new Response(JSON.stringify(String(url).endsWith('/action') ? { revision: 8 } : work(jobs)), { status: 200, headers: { 'Content-Type': 'application/json' } })
}))
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === text)!

it('records pieces that came through the operation before, and keeps Finish for when that operation is done', async () => {
  serve([job({})])
  await act(async () => root.render(<MyWorkPage />))
  expect(button('Finish').disabled).toBe(true)
  expect(host.textContent).toContain('Finish unlocks once OP 1 has finished')
  await act(async () => button('Record pieces').click())
  const input = host.querySelector<HTMLInputElement>('dialog[open] input[type="number"]')!
  // Only 2 pieces have come through OP 1 (1 recorded here + 1 ready).
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '3'); input.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(host.querySelector('dialog[open]')?.textContent).toContain('Only 2 pieces have come through OP 1 so far')
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2'); input.dispatchEvent(new Event('input', { bubbles: true })) })
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find((item) => item.textContent === 'Record pieces')!.click())
  // The job's own status guards the action, not the shop-wide revision.
  expect(calls.find((call) => call.path.endsWith('/my-work/action'))?.body).toEqual({ expectedStatus: 'Running', key: 'a/op-2', action: 'Record', completedPieces: 2 })
})

it('waits for a piece from the operation before instead of offering Start', async () => {
  serve([job({ status: 'Queued', completedPieces: 0, readyPieces: 0, startMinutes: 60 })])
  await act(async () => root.render(<MyWorkPage />))
  expect(host.textContent).toContain('Waiting for OP 1 to finish a piece')
  expect(button('Start').disabled).toBe(true)
})
