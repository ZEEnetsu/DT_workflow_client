// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useParams } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DirectorPage } from './Director'
import { AuthProvider, type Profile } from '../../state/auth'
import type { Project } from './api'

const client = (company: string) => ({ name: 'Contact', company, email: 'contact@example.com', phone: '', gst: '', address: '' })
const order = (code: string, extra: Partial<Project>): Project => ({ code, name: 'Bolt Press Machine', status: 'Active', revision: 1, codeLocked: true, modelCode: code.slice(0, 4), serialPrefix: 'BPM', ...extra })
const projects: Project[] = [
  order('5069-2', { orderNo: 2, client: client('Mahindra'), machineCount: 3, serials: [6, 7, 8], machineNames: ['6-BPM5069', '7-BPM5069', '8-BPM5069'], expectedDeliveryDate: '2099-12-20', status: 'Draft' }),
  order('5069', { orderNo: 1, client: client('Tata Motors'), machineCount: 5, serials: [1, 2, 3, 4, 5], machineNames: ['1-BPM5069', '2-BPM5069', '3-BPM5069', '4-BPM5069', '5-BPM5069'], expectedDeliveryDate: '2020-01-10' }),
  order('5081', { name: 'Bolt Press Machine XL', serialPrefix: 'BPX', orderNo: 1, machineCount: 1, serials: [1], machineNames: ['1-BPX5081'], status: 'Draft' }),
  order('5090', { name: 'Test Rig', serialPrefix: 'TR', orderNo: 1, machineCount: 2, serials: [1, 2], machineNames: ['1-TR5090', '2-TR5090'], client: { kind: 'internal', name: '', company: '', email: '', phone: '', gst: '', address: '' } }),
  order('5091', { name: 'Fixture Press', serialPrefix: 'FP', orderNo: 1, machineCount: 1, serials: [1], machineNames: ['1-FP5091'], client: { ...client(''), name: 'Priya Rao' } }),
]

const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Director', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish', 'parts:create'], workspaces: [], comingSoon: [] }
function Opened() { return <p id="opened">{useParams().code}</p> }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Director project list', () => {
  it('lists orders as rows under their model, with one New order button in the list header', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ projects, history: [] })))
    await act(async () => root.render(<AuthProvider initialProfile={director}><MemoryRouter initialEntries={['/director']}><Routes>
      <Route path="/director" element={<DirectorPage />} />
      <Route path="/director/projects/:code" element={<Opened />} />
    </Routes></MemoryRouter></AuthProvider>))
    await flush()

    const rows = [...host.querySelectorAll('tbody tr')]
    const text = (tr: Element) => [...tr.querySelectorAll('td')].map((cell) => cell.textContent?.trim())
    // Model heading rows, each followed by its orders in order-number order.
    expect(rows.map((tr) => tr.getAttribute('aria-label') ?? text(tr)[0])).toEqual(['Model 5069 Bolt Press Machine', '5069 · #1', '5069 · #2', 'Model 5081 Bolt Press Machine XL', '5081 · #1', 'Model 5090 Test Rig', '5090 · #1', 'Model 5091 Fixture Press', '5091 · #1'])
    expect(rows[0].textContent).toContain('n-BPM5069 · 8 machines · 2 orders')
    expect(text(rows[1]).slice(0, 6)).toEqual(['5069 · #1', 'Tata Motors', '5', '1-BPM5069 – 5-BPM5069', '2020-01-10 · Overdue', 'Active'])
    expect(text(rows[2]).slice(0, 6)).toEqual(['5069 · #2', 'Mahindra', '3', '6-BPM5069 – 8-BPM5069', '2099-12-20', 'Draft'])
    expect(text(rows[4]).slice(1, 5)).toEqual(['Client details to add', '1', '1-BPX5081', 'To add'])
    // An internal order says so where the company would be; a client without a company shows the client's name.
    expect(text(rows[6]).slice(1, 4)).toEqual(['Internal', '2', '1-TR5090, 2-TR5090'])
    expect(text(rows[8])[1]).toBe('Priya Rao')

    // One way to start an order: the list header's button. No card grid, no page-heading button.
    const starts = [...host.querySelectorAll('a')].filter((link) => /new (order|project)|create/i.test(link.textContent ?? ''))
    expect(starts.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([['New order', '/director/new']])
    const listTitle = [...host.querySelectorAll('h2')].find((title) => title.textContent?.startsWith('Projects'))!
    expect(listTitle.parentElement!.contains(starts[0])).toBe(true)

    // Search finds internal orders by that word.
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search models, orders or clients"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'internal')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect([...host.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('aria-label') ?? text(tr)[0])).toEqual(['Model 5090 Test Rig', '5090 · #1'])
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // A click anywhere on an order row opens it.
    await act(async () => ([...host.querySelectorAll('tbody tr')][2].querySelectorAll('td')[1] as HTMLElement).click())
    expect(host.querySelector('#opened')?.textContent).toBe('5069-2')
  })
})
