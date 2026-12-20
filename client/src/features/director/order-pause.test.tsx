// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DirectorPage } from './Director'
import { AuthProvider, type Profile } from '../../state/auth'
import type { OrderPause, Project } from './api'

const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Dev', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish', 'projects:delete', 'parts:create', 'orders:cancel'], workspaces: [], comingSoon: [] }
const base: Project = { code: '5069', name: 'Bolt Press Machine', status: 'Active', revision: 1, codeLocked: true, modelCode: '5069', orderNo: 1, serialPrefix: 'BPM', machineCount: 1, serials: [1], machineNames: ['1-BPM5069'], expectedDeliveryDate: '2099-12-20' }
const pause = (kind: OrderPause['kind'], reason: string, extra: Partial<OrderPause> = {}): OrderPause => ({ kind, from: 'Active', at: '2026-10-28T05:00:00.000Z', by: 'Dev', reason, ...extra })
const line = (partId: string, stage: 'Ordered' | 'Received' | 'RFQ sent') => ({ partId, partNo: `5069-001-00${partId}`, partName: 'Plate', assemblyName: 'Frame', quantity: 1, revision: 1, stage })
const vendorView = {
  machineCode: '5069', status: 'Active', chosen: [], cancelled: [],
  orders: [{ kind: 'PO', vendorCode: 'V1', vendorName: 'Apex', poNumber: 'PO-26-00001', lines: [line('1', 'Ordered')] }, { kind: 'PO', vendorCode: 'V2', vendorName: 'Blue', poNumber: 'PO-26-00002', lines: [line('2', 'Received')] }],
  rfqs: [{ kind: 'RFQ', vendorCode: 'V3', vendorName: 'Crest', lines: [line('3', 'RFQ sent')] }],
}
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

/** The Director's API with one order whose state follows the actions posted. */
function server(start: Project, extra: Project[] = []) {
  let current = start
  const posts: { url: string; body: unknown }[] = []
  const after: Record<string, (project: Project, reason?: string) => Project> = {
    hold: (project, reason) => ({ ...project, status: 'On hold', pauses: [...project.pauses ?? [], pause('hold', reason!)] }),
    resume: (project) => ({ ...project, status: 'Active', pauses: (project.pauses ?? []).map((item) => ({ ...item, endedAt: '2026-10-29T05:00:00.000Z' })) }),
    delete: (project, reason) => ({ ...project, status: 'Deleted', pauses: [...project.pauses ?? [], pause('delete', reason!)] }),
    restore: (project) => ({ ...project, status: 'Active', pauses: (project.pauses ?? []).map((item) => ({ ...item, endedAt: '2026-10-29T05:00:00.000Z' })) }),
  }
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const action = /^\/api\/projects\/5069\/(hold|resume|delete|restore)$/.exec(url)?.[1]
    if (action && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { revision: number; reason?: string }
      posts.push({ url, body })
      current = { ...after[action](current, body.reason), revision: current.revision + 1 }
      return response(current)
    }
    if (url === '/api/projects') return response({ projects: [current, ...extra], history: [] })
    if (url === '/api/projects/5069/machines') return response({ serialPrefix: 'BPM', machines: [] })
    if (url === '/api/projects/5069/assemblies') return response({ assemblies: [] })
    if (url === '/api/projects/5069/vendor-orders') return response(vendorView)
    return response({ error: `Unexpected ${url}` }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  return { posts }
}
const render = async (path: string) => {
  await act(async () => root.render(<AuthProvider initialProfile={director}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/director" element={<DirectorPage />} />
    <Route path="/director/projects/:code" element={<DirectorPage />} />
  </Routes></MemoryRouter></AuthProvider>))
  await flush()
}

describe('Director hold and resume', () => {
  it('puts an active order on hold with a reason the teams read, then resumes it in one click', async () => {
    const { posts } = server(base)
    await render('/director/projects/5069')
    await click(button('Put on hold'))
    const dialog = document.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('Put 5069 · #1 on hold?')
    expect(dialog.textContent).toContain('PPC can still mark their deliveries Received')
    // No reason, no request.
    const submit = () => [...dialog.querySelectorAll('button')].find((item) => item.textContent?.includes('Put on hold'))
    await click(submit())
    expect(dialog.textContent).toContain('Reason is required.')
    expect(posts).toEqual([])
    await type(dialog.querySelector('textarea')!, 'Client payment pending')
    await click(submit())
    expect(posts).toEqual([{ url: '/api/projects/5069/hold', body: { revision: 1, reason: 'Client payment pending' } }])

    const banner = host.querySelector('section[aria-label="Order on hold"]')!
    expect(banner.textContent).toContain('by Dev: Client payment pending')
    expect(banner.textContent).toContain('Every team sees it read-only; PPC can still record deliveries.')
    expect(button('Put on hold')).toBeUndefined()
    expect(button('Mark completed')).toBeUndefined()
    await click(button('Resume'))
    expect(posts[1]).toEqual({ url: '/api/projects/5069/resume', body: { revision: 2 } })
    expect(host.querySelector('section[aria-label="Order on hold"]')).toBeNull()
    expect(button('Put on hold')).toBeTruthy()
  })
})

describe('Director delete and restore', () => {
  it('warns about vendor work still open, deletes with a reason, and restores from the order page', async () => {
    const { posts } = server(base)
    await render('/director/projects/5069')
    await click(button('Delete'))
    const dialog = document.querySelector('dialog[open]')!
    // One PO still waiting (the other was received) and one RFQ out.
    expect(dialog.textContent).toContain('1 purchase order not fully received and 1 RFQ still open. Vendors are not told')
    await type(dialog.querySelector('textarea')!, 'Entered twice by mistake')
    await click(button('Delete order'))
    expect(posts).toEqual([{ url: '/api/projects/5069/delete', body: { revision: 1, reason: 'Entered twice by mistake' } }])

    expect(host.querySelector('section[aria-label="Order deleted"]')!.textContent).toContain('by Dev: Entered twice by mistake')
    expect([...host.querySelectorAll('a')].some((link) => link.textContent?.includes('Edit project'))).toBe(false)
    expect(button('Delete')).toBeUndefined()
    await click(button('Restore'))
    expect(posts[1]).toEqual({ url: '/api/projects/5069/restore', body: { revision: 2 } })
    expect(host.querySelector('section[aria-label="Order deleted"]')).toBeNull()
  })

  it('keeps deleted orders under their own tab and marks orders on hold', async () => {
    server({ ...base, status: 'On hold', pauses: [pause('hold', 'Waiting for the client')] }, [
      { ...base, code: '5070', modelCode: '5070', name: 'Rotary Station', serialPrefix: 'RS', status: 'Deleted', pauses: [pause('delete', 'Duplicate')] },
    ])
    await render('/director')
    const rows = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('aria-label') ?? tr.querySelector('td')?.textContent)
    expect(rows()).toEqual(['Model 5069 Bolt Press Machine', '5069 · #1'])
    const badge = [...host.querySelectorAll('tbody span')].find((span) => span.textContent === 'On hold')!
    expect(badge.closest('.ui-status')?.getAttribute('data-s')).toBe('hold')
    expect(host.textContent).toContain('1 more on hold')
    const tabs = [...host.querySelectorAll('[role="tab"]')]
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Projects1', 'Deleted1'])
    await click(tabs[1] as HTMLElement)
    expect(rows()).toEqual(['Model 5070 Rotary Station', '5070 · #1'])
    expect(host.querySelector('tbody')!.textContent).toContain('Deleted 28 Oct')
  })
})
