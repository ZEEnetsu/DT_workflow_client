// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import type { JourneyStep, PartJourney } from './api'
import { gapLabel, PartJourneyPage, stampParts, stepGaps } from './PartJourney'

const done = (at?: string, note?: string): JourneyStep => ({ state: 'done', ...(at ? { at } : {}), ...(note ? { note } : {}) })
const journey: PartJourney = {
  code: '5069', name: 'Bolt Press', units: 2,
  assemblies: [
    { code: '001', name: 'Frame', parts: 2, units: 2, completed: 2, build: done('2026-10-16T06:00:00.000Z', 'Built 2/2') },
    { code: '002', name: 'Head', parts: 1, units: 2, completed: 0, build: { state: 'todo', note: 'Collecting parts' } },
  ],
  parts: [
    {
      id: 'a', partNo: '5069-001-001', partName: 'Base plate', assemblyCode: '001', material: 'EN8', quantity: 1, batchQty: 2, route: 'Vendor', reorder: false,
      steps: {
        imported: done('2026-10-01T05:00:00.000Z'), drawing: done('2026-10-02T06:15:00.000Z'), rfq: done('2026-10-03T04:00:00.000Z', 'To 2 vendors'),
        vendor: done('2026-10-05T09:30:00.000Z', 'Apex Precision'), po: done('2026-10-06T08:35:00.000Z', 'PO-26-00001'), received: done('2026-10-12'), quality: done('2026-10-13T08:20:00.000Z', '2 pcs OK'),
      },
    },
    {
      id: 'b', partNo: '5069-001-002', partName: 'Guide pin', assemblyCode: '001', material: 'EN31', quantity: 2, batchQty: 4, route: 'Direct', reorder: true,
      steps: {
        imported: done('2026-10-01T05:00:00.000Z'), drawing: done('2026-10-02T06:15:00.000Z'), rfq: { state: 'skip', note: 'Direct order' },
        vendor: done('2026-10-04T10:00:00.000Z', 'Apex Precision'), po: done('2026-10-04T12:00:00.000Z', 'PO-26-00002'), received: { state: 'late', note: 'Delayed 3d' }, quality: { state: 'todo' },
      },
    },
    {
      id: 'c', partNo: '5069-002-001', partName: 'Cam', assemblyCode: '002', material: '', quantity: 1, batchQty: 2, route: 'In-house', reorder: false,
      steps: {
        imported: done(undefined, 'Time not recorded'), drawing: done('2026-10-02T06:15:00.000Z'), rfq: { state: 'skip', note: 'In-house' }, vendor: { state: 'skip', note: 'In-house' },
        po: { state: 'skip', note: 'In-house' }, received: { state: 'skip', note: 'In-house' }, quality: { state: 'skip', note: 'Not tracked' },
      },
    },
  ],
}

describe('part journey times', () => {
  it('shows India time, and a day alone without a time', () => {
    expect(stampParts('2026-10-06T08:35:00.000Z')).toMatchObject({ day: '6 Oct', time: '14:05' })
    expect(stampParts('2026-10-06T08:35:00.000Z').full).toMatch(/6 Oct 2026.*14:05 IST/)
    // 23:30 UTC is already the next morning in India.
    expect(stampParts('2026-10-06T23:30:00.000Z')).toMatchObject({ day: '7 Oct', time: '05:00' })
    expect(stampParts('2026-10-12')).toEqual({ day: '12 Oct', full: '12 Oct 2026' })
  })

  it('counts days taken in India days, passing over steps without a time', () => {
    expect(gapLabel('2026-10-05T04:00:00.000Z', '2026-10-05T12:00:00.000Z')).toBe('same day')
    // 23:30 and 00:30 India time: one day later, though only an hour apart.
    expect(gapLabel('2026-10-05T18:00:00.000Z', '2026-10-05T19:00:00.000Z')).toBe('+1 day')
    expect(gapLabel('2026-10-06T08:35:00.000Z', '2026-10-12')).toBe('+6 days')
    expect(gapLabel('2026-10-06T08:35:00.000Z', '2026-10-01T05:00:00.000Z')).toBeUndefined()
    expect(gapLabel(undefined, '2026-10-01T05:00:00.000Z')).toBeUndefined()
    expect(stepGaps([done('2026-10-01T05:00:00.000Z'), { state: 'skip', note: 'Direct order' }, done(undefined, 'Apex'), done('2026-10-04T10:00:00.000Z'), { state: 'now', note: 'Due 30 Oct' }]))
      .toEqual([undefined, undefined, undefined, '+3 days', undefined])
  })
})

const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Director', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish', 'drawings:read'], workspaces: [], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function open(body: unknown = journey, status = 200) {
  const fetcher = vi.fn(async () => response(body, status))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<AuthProvider initialProfile={director}><MemoryRouter initialEntries={['/director/projects/5069/journey']}><Routes><Route path="/director/projects/:code/journey" element={<PartJourneyPage />} /></Routes></MemoryRouter></AuthProvider>))
  await flush()
  return fetcher
}
const row = (partNo: string) => host.querySelector(`tr[data-part="${partNo}"]`)!
/** The step cells of a part row, after its six basic columns. */
const cells = (partNo: string) => [...row(partNo).querySelectorAll('td')].slice(6)
const head = (label: string) => [...host.querySelectorAll('th')].find((cell) => cell.firstElementChild?.textContent === label)!
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()) }
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('Director part journey sheet', () => {
  it('lays every part out by assembly with a stamped cell per step and the build once per assembly', async () => {
    const fetcher = await open()
    expect(fetcher).toHaveBeenCalledWith('/api/projects/5069/journey', expect.anything())
    expect(host.querySelector('h1')?.textContent).toBe('Bolt Press')
    expect(host.textContent).toContain('DIRECTOR / 5069 · #1')
    expect(host.querySelector('a[href="/director/projects/5069"]')?.textContent).toBe('Project')
    expect([...host.querySelectorAll('th')].map((cell) => cell.firstElementChild?.textContent ?? cell.textContent)).toEqual([
      'Part no.', 'Preview', 'Part name', 'Material', 'Qty', 'Batch qty', 'Imported', 'Drawing', 'RFQ sent', 'Vendor chosen', 'PO sent', 'Received', 'Quality OK', 'Assembled',
    ])
    // Parts off a step's route do not count towards it.
    expect(head('Received').lastElementChild?.textContent).toBe('1/2')
    expect(head('RFQ sent').lastElementChild?.getAttribute('data-all')).toBe('true')
    expect(head('Assembled').lastElementChild?.textContent).toBe('1/2')

    const rows = [...host.querySelectorAll('tbody tr')].map((item) => item.getAttribute('data-assembly') ?? item.getAttribute('data-part'))
    expect(rows).toEqual(['001', '5069-001-001', '5069-001-002', '002', '5069-002-001'])
    const frame = host.querySelector('tr[data-assembly="001"]')!
    expect(frame.textContent).toContain('5069-001Frame2 parts · 2 machines')
    // Built three days after the last part of the assembly passed Quality.
    expect(frame.lastElementChild?.textContent).toBe('16 Oct11:30+3 days')
    expect(host.querySelector('tr[data-assembly="002"]')!.lastElementChild?.textContent).toBe('Collecting parts')
    expect(row('5069-001-001').lastElementChild?.textContent).toBe('')

    expect(cells('5069-001-001').slice(0, 7).map((cell) => cell.textContent)).toEqual([
      '1 Oct10:30', '2 Oct11:45+1 day', '3 Oct09:30+1 day', '5 Oct15:00+2 days', '6 Oct14:05+1 day', '12 Oct+6 days', '13 Oct13:50+1 day',
    ])
    const po = cells('5069-001-001')[4].querySelector('[data-state="done"]')!
    expect(po.getAttribute('title')).toMatch(/^PO sent · 6 Oct 2026.*14:05 IST · PO-26-00001$/)
  })

  it('shows where a part waits, what is late, what is off its route, and re-orders', async () => {
    await open()
    const pin = cells('5069-001-002')
    expect(pin[2].getAttribute('data-state')).toBe('skip')
    expect(pin[2].textContent).toBe('Direct order')
    // A skipped step is passed over: the vendor was chosen two days after the drawing.
    expect(pin[3].textContent).toBe('4 Oct15:30+2 days')
    expect(pin[5].getAttribute('data-state')).toBe('late')
    expect(pin[5].textContent).toBe('Delayed 3d')
    expect(pin[6].querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Quality OK: not reached yet')
    expect(row('5069-001-002').textContent).toContain('Guide pinRe-orderDirect order')
    // A direct order carries the lightning mark on its name and on the skipped RFQ step; other routes do not.
    expect(pin[2].querySelector('svg')).not.toBeNull()
    expect(row('5069-001-002').children[2].querySelectorAll('svg')).toHaveLength(2)
    expect(row('5069-001-001').textContent).not.toContain('Direct order')
    const cam = cells('5069-002-001')
    expect(cam[0].textContent).toBe('DoneTime not recorded')
    expect(cam.slice(2, 7).map((cell) => cell.textContent)).toEqual(['In-house', 'In-house', 'In-house', 'In-house', 'Not tracked'])
    expect(row('5069-002-001').children[3].textContent).toBe('—')
  })

  it('narrows by search and filters and says how many parts are shown', async () => {
    await open()
    expect(host.textContent).not.toContain('of 3 parts')
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Search part no. or name"]')!, 'head')
    expect([...host.querySelectorAll('tr[data-part]')].map((item) => item.getAttribute('data-part'))).toEqual(['5069-002-001'])
    expect(host.textContent).toContain('1 of 3 parts')
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Search part no. or name"]')!, '')
    await click([...host.querySelectorAll('button')].find((item) => item.textContent === 'Filters'))
    const attention = document.querySelector('[role="dialog"][aria-label="Filters"] section[aria-label="Attention"]')!
    expect([...attention.querySelectorAll('button')].map((item) => item.querySelector('span')?.textContent)).toEqual(['Late', 'Re-order', 'None'])
    await click([...attention.querySelectorAll('button')].find((item) => item.textContent?.startsWith('Late')))
    expect([...host.querySelectorAll('tr[data-part]')].map((item) => item.getAttribute('data-part'))).toEqual(['5069-001-002'])
    expect([...host.querySelectorAll('tr[data-assembly]')].map((item) => item.getAttribute('data-assembly'))).toEqual(['001'])
    const nowAt = document.querySelector('[role="dialog"][aria-label="Filters"] section[aria-label="Now at"]')!
    expect([...nowAt.querySelectorAll('button')].map((item) => item.querySelector('span')?.textContent)).toEqual(['Receiving', 'All OK', 'Not tracked'])
  })

  it('says when the order has no MFG parts, and offers a retry when loading fails', async () => {
    await open({ ...journey, assemblies: [], parts: [] })
    expect(host.textContent).toContain('No MFG parts on this order yet.')
    await act(async () => root.unmount()); root = createRoot(host)
    await open({ error: 'Project not found.' }, 404)
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Project not found.')
    expect([...host.querySelectorAll('button')].some((item) => item.textContent === 'Try again')).toBe(true)
  })
})
