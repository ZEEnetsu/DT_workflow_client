// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VendorOrders } from './VendorOrders'
import { DirectorPage } from './Director'
import type { Project, ProjectEvent } from './api'
import { AuthProvider, type Profile } from '../../state/auth'
import type { VendorOrders as VendorOrdersData } from '../../lib/vendor-orders-api'
import { EmailHistory } from '../../shared/components/EmailRecordCard'
import type { EmailLog } from '../../domain/types'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const line = (partId: string, extra = {}) => ({ partId, partNo: `5069-001-00${partId.slice(-1)}`, partName: `Plate ${partId}`, assemblyName: 'Base', quantity: 2, revision: 3, stage: 'Ordered' as const, due: '2026-10-25', action: 'PO' as const, ...extra })
const view: VendorOrdersData = {
  machineCode: '5069', status: 'Active',
  orders: [{ kind: 'PO', vendorCode: 'V1', vendorName: 'Apex', poNumber: 'PO-26-00007', orderDate: '2026-10-10', lines: [
    line('p1', { cancelRequest: { at: '2026-10-21T05:00:00Z', by: 'ppc user', byId: 'u2', reason: 'Vendor is late' } }),
    line('p2', { stage: 'Delayed' }),
    line('p3', { stage: 'Received', action: undefined }),
  ] }],
  chosen: [{ kind: 'Winner', vendorCode: 'V2', vendorName: 'Bharat', lines: [line('p4', { stage: 'Winner chosen', action: 'Winner' })] }],
  rfqs: [{ kind: 'RFQ', vendorCode: 'V3', vendorName: 'Crest', lines: [line('p5', { stage: 'RFQ sent', action: 'RFQ', due: undefined })] }],
  cancelled: [{ id: 'c1', kind: 'PO', vendorCode: 'V1', vendorName: 'Apex', poNumber: 'PO-26-00002', reason: 'Design changed', note: 'Sorry', by: 'Director', at: '2026-10-15T05:00:00Z', email: { dispatchId: 'd-1', status: 'failed' }, lines: [{ partId: 'p6', partNo: '5069-001-006', partName: 'Plate p6', quantity: 4 }] }],
}
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label) as HTMLButtonElement | undefined
const click = async (element?: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await flush() }
const type = async (element: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const render = async (fetcher: ReturnType<typeof vi.fn>, entry = '/director/projects/5069') => {
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={[entry]}><VendorOrders code="5069" /></MemoryRouter>))
  await flush()
}

describe('Director vendor orders', () => {
  it('groups by purchase order, chosen vendor and RFQ, highlights a PPC request and declines it', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/requests/p1/dismiss')) return response({ ...view, orders: [{ ...view.orders[0], lines: view.orders[0].lines.map((item) => ({ ...item, cancelRequest: undefined })) }] })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher, '/director/projects/5069?line=p1')
    expect([...host.querySelectorAll('h3')].map((item) => item.textContent)).toEqual(['Purchase orders', 'Chosen, not ordered', 'Open RFQs'])
    const po = host.querySelector('article[aria-label^="PO-26-00007"]')!
    expect(po.textContent).toContain('Apex · ordered 10 Oct 2026')
    expect([...po.querySelectorAll('li')].map((item) => item.querySelector('.ui-status')?.textContent)).toEqual(['Ordered', 'Delayed', 'Received'])
    expect(button('Cancel order', po)).toBeTruthy()
    expect(button('Cancel selection')).toBeTruthy()
    expect(button('Withdraw RFQ')).toBeTruthy()
    // The linked line is the one PPC asked about.
    const target = host.querySelector('#vo-target')!
    expect(target.getAttribute('data-highlight')).toBe('true')
    expect(target.textContent).toContain('PPC asks to cancel: “Vendor is late” · ppc user')
    expect(host.textContent).toContain('1cancellation request')
    // Cancelled work stays folded away with its failed email open for a retry.
    const cancelled = host.querySelector('details')!
    expect(cancelled.open).toBe(true)
    expect(cancelled.textContent).toContain('Order cancelled')
    expect(cancelled.textContent).toContain('Design changed')
    expect(cancelled.textContent).toContain('Email not sent')
    expect(button('Retry', cancelled)).toBeTruthy()

    await click(button('Dismiss', target))
    expect(fetcher.mock.calls.some(([url, init]) => url === '/api/projects/5069/vendor-orders/requests/p1/dismiss' && init?.method === 'POST')).toBe(true)
    expect(said()).toContain('Request declined. PPC has been told the order stays.')
    expect(host.querySelector('[data-request="true"]')).toBeNull()
  })

  it('cancels picked lines of a PO with an optional reason, an optional note and a sandboxed email preview', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/vendor-orders/preview')) return response({ subject: 'Order cancelled · PO-26-00007 · stop all work', html: '<p>Stop all work</p>', text: 'Stop all work' })
      if (url.endsWith('/vendor-orders/cancel')) return response({ ...view, orders: [], email: { dispatchId: 'd-2', status: 'sent', to: 'apex@supplier.test' } })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher)
    await click(button('Cancel order'))
    const dialog = document.querySelector('dialog[open]')!
    expect(dialog.querySelector('h2')!.textContent).toBe('Cancel purchase order')
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([[true, false], [true, false], [false, true]])
    await click(boxes[1])
    const confirm = button('Cancel order & email vendor', dialog)!
    // The reason is optional, so a ticked line is enough.
    expect(confirm.disabled).toBe(false)
    expect(dialog.textContent).toContain('Kept internal. The vendor does not see it.')
    const [reason, note] = [...dialog.querySelectorAll('textarea')]
    await type(reason, 'Client changed the design')
    await type(note, 'Please hold the material')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
    await flush()
    const [, previewInit] = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/preview')).at(-1)!
    expect(JSON.parse(String(previewInit!.body))).toEqual({ kind: 'PO', vendorCode: 'V1', poNumber: 'PO-26-00007', partIds: ['p1'], note: 'Please hold the material' })
    const frame = dialog.querySelector('iframe')!
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toBe('<p>Stop all work</p>')
    expect(dialog.textContent).toContain('Order cancelled · PO-26-00007 · stop all work')
    expect(confirm.disabled).toBe(false)
    await click(confirm)
    const [, cancelInit] = fetcher.mock.calls.find(([url]) => String(url).endsWith('/cancel'))!
    expect(JSON.parse(String(cancelInit!.body))).toEqual({ kind: 'PO', vendorCode: 'V1', poNumber: 'PO-26-00007', lines: [{ partId: 'p1', revision: 3 }], reason: 'Client changed the design', note: 'Please hold the material' })
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(said()).toContain('Order cancelled. Apex was emailed at apex@supplier.test')
  })

  it('checks the reason and the note beside each field before cancelling, with the server messages', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/vendor-orders/preview')) return response({ subject: 'Order cancelled', html: '<p>Stop</p>', text: 'Stop' })
      if (url.endsWith('/vendor-orders/cancel')) return response({ ...view, orders: [], email: { dispatchId: 'd-3', status: 'sent' } })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher)
    await click(button('Cancel order'))
    const dialog = document.querySelector('dialog[open]')!
    const [reason, note] = [...dialog.querySelectorAll('textarea')]
    await type(reason, 'x')
    await click(button('Cancel order & email vendor', dialog))
    expect(dialog.textContent).toContain('Write a short reason in words (at least 4 characters).')
    expect(reason.getAttribute('aria-invalid')).toBe('true')
    // A hidden character in the note: the message shows, and the preview waits for a note the server accepts.
    await type(note, 'Please\u202e hold')
    expect(dialog.textContent).toContain('Note to the vendor contains hidden characters. Retype it.')
    expect(dialog.textContent).toContain('The email preview follows once the note can be sent.')
    await click(button('Cancel order & email vendor', dialog))
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/cancel'))).toBe(false)
    await type(reason, 'Client changed the design')
    await type(note, 'Please hold the material')
    expect(dialog.textContent).not.toContain('Write a short reason')
    expect(dialog.textContent).not.toContain('hidden characters')
    await click(button('Cancel order & email vendor', dialog))
    const [, cancelInit] = fetcher.mock.calls.find(([url]) => String(url).endsWith('/cancel'))!
    expect(JSON.parse(String(cancelInit!.body))).toMatchObject({ reason: 'Client changed the design', note: 'Please hold the material' })
  })

  it('approves PPC’s request from the line: Dismiss first, Approve cancellation last, and no reason is needed', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/vendor-orders/preview')) return response({ subject: 'Order cancelled', html: '<p>Stop</p>', text: 'Stop' })
      if (url.endsWith('/vendor-orders/cancel')) return response({ ...view, orders: [], email: { dispatchId: 'd-4', status: 'sent' } })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher, '/director/projects/5069?line=p1')
    const request = button('Dismiss', host.querySelector('#vo-target')!)!.parentElement!
    expect([...request.querySelectorAll('button')].map((item) => item.textContent?.trim())).toEqual(['Dismiss', 'Approve cancellation'])
    await click(button('Approve cancellation', request))
    const dialog = document.querySelector('dialog[open]')!
    expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((box) => box.checked)).toEqual([true, false, false])
    await click(button('Cancel order & email vendor', dialog))
    const [, cancelInit] = fetcher.mock.calls.find(([url]) => String(url).endsWith('/cancel'))!
    expect(JSON.parse(String(cancelInit!.body))).toEqual({ kind: 'PO', vendorCode: 'V1', poNumber: 'PO-26-00007', lines: [{ partId: 'p1', revision: 3 }] })
  })

  it('shows "No reason given" for a cancellation made without one', async () => {
    const fetcher = vi.fn(async () => response({ ...view, cancelled: [{ ...view.cancelled[0], reason: '' }] }))
    await render(fetcher)
    expect(host.querySelector('details')!.textContent).toContain('No reason given')
  })

  it('cancels a chosen vendor without a note, a preview or an email', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/vendor-orders/cancel')) return response({ ...view, chosen: [] })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher)
    await click(button('Cancel selection'))
    const dialog = document.querySelector('dialog[open]')!
    expect(dialog.querySelectorAll('textarea')).toHaveLength(1)
    expect(dialog.querySelector('iframe')).toBeNull()
    await type(dialog.querySelector('textarea')!, 'Wrong vendor')
    await click(button('Cancel selection', dialog))
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/preview'))).toBe(false)
    expect(said()).toContain('Bharat is no longer chosen.')
  })

  it('retries a cancellation email that did not go out', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/cancellations/dispatches/d-1/retry') return response({ dispatchId: 'd-1', status: 'sent' })
      if (!init?.method || init.method === 'GET') return response(view)
      return response({ error: 'unexpected' }, 404)
    })
    await render(fetcher)
    await click(button('Retry', host.querySelector('details')!))
    expect(said()).toContain('Apex was emailed.')
  })
})

describe('cancellation notices in email history', () => {
  it('shows CANCEL and WITHDRAW records with their own title and no price or file rows', async () => {
    const base = { vendorCode: 'V1', subject: 'Order cancelled · PO-26-00007 · stop all work', body: 'ORDER CANCELLATION', attachmentNames: [], actor: 'Director', at: '2026-10-20T05:00:00Z', mode: 'google' as const, lines: [{ partNo: '5069-001-001', partName: 'Plate', quantity: 2 }] }
    const emails: EmailLog[] = [{ ...base, id: 'e1', kind: 'CANCEL', poNumber: 'PO-26-00007' }, { ...base, id: 'e2', kind: 'WITHDRAW', subject: 'Quotation request withdrawn · Model 5069 #1' }]
    await act(async () => root.render(<EmailHistory emails={emails} vendorName={() => 'Apex'} />))
    expect([...host.querySelectorAll('li')].map((item) => item.querySelector('button span span')?.textContent)).toEqual(['Order cancelled PO-26-00007', 'Quotation request withdrawn'])
    await click(host.querySelector<HTMLButtonElement>('li button')!)
    expect(host.textContent).not.toContain('Unit price')
    expect(host.textContent).not.toContain('Files')
    expect(host.textContent).toContain('Plate')
  })
})

describe('Director order page', () => {
  it('shows Vendor orders to the Director and each cancellation once in the project history', async () => {
    const project: Project = { code: '5069', name: 'Press', status: 'Active', revision: 1, codeLocked: true }
    const event = (id: string, partNo: string): ProjectEvent => ({ id, batchId: 'c1', partId: id, machineCode: '5069', actor: 'Director', at: '2026-10-20T05:00:00Z', reason: 'Design changed', cancellation: { id: 'c1', kind: 'PO' }, changes: [
      { field: 'Purchase order', before: 'PO-26-00007 · Ordered', after: 'Cancelled' }, { field: 'Vendor', before: 'Apex', after: 'Order cancelled' },
      { field: 'Cancelled parts', before: '', after: `${partNo} · Plate · 2 pcs` }, { field: 'Email', before: '', after: 'Cancellation email to Apex' },
    ] })
    const history = [event('e1', '5069-001-001'), event('e2', '5069-001-002')]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/projects' ? response({ projects: [project], history })
      : url.endsWith('/vendor-orders') ? response(view) : url.endsWith('/machines') ? response({ serialPrefix: 'BPM', machines: [] }) : response({ assemblies: [] })))
    const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Director', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish', 'orders:cancel'], workspaces: [], comingSoon: [] }
    await act(async () => root.render(<AuthProvider initialProfile={director}><MemoryRouter initialEntries={['/director/projects/5069']}><Routes><Route path="/director/projects/:code" element={<DirectorPage />} /></Routes></MemoryRouter></AuthProvider>))
    await flush(); await flush()
    expect(host.querySelector('#vendor-orders-title')?.textContent).toContain('Vendor orders')
    const entries = [...host.querySelectorAll('section')].find((section) => section.querySelector('h2')?.textContent === 'Project history')!.querySelectorAll('details')
    expect(entries).toHaveLength(1)
    expect(entries[0].parentElement!.textContent).toContain('Purchase order cancelled · Design changed')
    expect(entries[0].textContent).toContain('Cancelled parts5069-001-001 · Plate · 2 pcs, 5069-001-002 · Plate · 2 pcs')
    expect(entries[0].textContent).toContain('EmailCancellation email to Apex')
    expect(entries[0].textContent).toContain('Before: PO-26-00007 · Ordered')
  })
})
