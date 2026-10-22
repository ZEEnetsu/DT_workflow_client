// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AllBatchesPage } from './AllBatchesPage'
import { AuthProvider, type Profile } from '../../state/auth'
import { usePickedBatch } from '../../shared/hooks/usePickedBatch'
import type { Batch } from '../../domain/types'

const profile: Profile = { user: { id: 'q', loginId: 'quality', displayName: 'Quality Lead', roles: ['quality'] }, permissions: ['quality:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
const batches: Batch[] = [
  { code: '5069-2', name: 'Bearing Press Machine', status: 'Active', modelCode: '5069', orderNo: 2, firstSerial: '3-BPM5069', serialNames: ['3-BPM5069', '4-BPM5069', '5-BPM5069'], machineCount: 3, since: '2026-10-02T00:00:00Z', internal: true },
  { code: '5069', name: 'Bearing Press Machine', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BPM5069', serialNames: ['1-BPM5069', '2-BPM5069'], machineCount: 2, since: '2026-09-01T00:00:00Z', company: 'Tata Motors' },
  { code: '5070', name: 'Rotary Indexing Station', status: 'Completed', modelCode: '5070', orderNo: 1, firstSerial: '1-RIS5070', serialNames: ['1-RIS5070'], machineCount: 1, since: '2026-08-01T00:00:00Z', company: 'Bajaj' },
]

/** The page the picker was on: it applies the batch picked on "View all batches" once. */
function Probe() {
  const [picked, setPicked] = useState<string[]>([])
  usePickedBatch((code) => setPicked((current) => [...current, code]))
  const location = useLocation()
  return <p id="probe">{`${location.pathname}${location.search}|${picked.join(',')}|${JSON.stringify(location.state)}`}</p>
}

const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function render(path: string) {
  vi.stubGlobal('fetch', vi.fn(async () => response({ batches })))
  await act(async () => root.render(<AuthProvider initialProfile={profile}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/batches" element={<AllBatchesPage />} />
    <Route path="/quality" element={<Probe />} />
    <Route path="/ppc/orders" element={<Probe />} />
  </Routes></MemoryRouter></AuthProvider>))
  await flush()
}
const rows = () => [...host.querySelectorAll('tbody tr')]
const cells = (row: Element) => [...row.querySelectorAll('td')].map((cell) => cell.textContent?.trim())
const type = async (control: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value)
    control.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('All batches', () => {
  it('lists every batch newest first with its serial, model, name, machines, client and status', async () => {
    await render('/batches?back=%2Fppc%2Forders')
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['First serial', 'Model', 'Machine name', 'Machines', 'Client', 'Status', 'Pick'])
    expect(rows().map((row) => cells(row).slice(0, 6))).toEqual([
      ['3-BPM5069', '5069#2', 'Bearing Press Machine', '3', 'Internal', 'Active'],
      ['1-BPM5069', '5069#1', 'Bearing Press Machine', '2', 'Tata Motors', 'Active'],
      ['1-RIS5070', '5070#1', 'Rotary Indexing Station', '1', 'Bajaj', 'Completed'],
    ])
    expect(host.querySelector('a[href="/ppc/orders"]')?.textContent).toBe('Back')
  })

  it('finds a batch by a serial other than its first, and a row picks it and goes back to the page it came from', async () => {
    await render('/batches?back=%2Fquality')
    // Quality works on active batches only.
    expect(rows().map((row) => cells(row)[0])).toEqual(['3-BPM5069', '1-BPM5069'])
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Search batches"]')!, '4-bpm')
    expect(rows().map((row) => cells(row)[0])).toEqual(['3-BPM5069'])
    await act(async () => (rows()[0].querySelector('td') as HTMLElement).click())
    await flush()
    // Applied once, then the state is cleared so a reload does not pick it again.
    expect(host.querySelector('#probe')?.textContent).toBe('/quality|5069-2|null')
  })

  it('goes back only to an in-app page', async () => {
    await render('/batches?back=%2F%2Fevil.example')
    expect(host.querySelector('a[href="/quality"]')?.textContent).toBe('Back')
    await act(async () => (host.querySelector<HTMLButtonElement>('button[aria-label^="Pick batch 1-BPM5069"]')!).click())
    await flush()
    expect(host.querySelector('#probe')?.textContent).toBe('/quality|5069|null')
  })
})
