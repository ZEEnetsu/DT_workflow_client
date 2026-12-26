// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { menuFor } from '../../app/frame/menu'
import { AuthProvider, type Profile } from '../../state/auth'
import type { Register, RegisterDoc, RegisterLine } from './register-api'
import { RegisterPage } from './RegisterPage'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const batch = { code: '5069', name: 'Bolt press', firstSerial: '5069-01', status: 'Active' }
const line = (id: string, extra: Partial<RegisterLine> = {}): RegisterLine => ({ id, revision: 2, partNo: `5069-001-00${id.slice(-1)}`, partName: `Plate ${id}`, assemblyName: 'Base', quantity: 4, stage: 'Ordered', open: true, ...extra })
const doc = (extra: Partial<RegisterDoc>): RegisterDoc => ({ id: 'po:5069:V1:PO-26-00007', kind: 'PO', scope: 'mfg', batch, vendorCode: 'V1', vendorName: 'Apex', poNumber: 'PO-26-00007', date: '2026-12-01', due: '2026-12-20', status: 'Ordered', lines: [line('p1')], ...extra })
const mfg: Register = {
  pos: [
    doc({ lines: [line('p1'), line('p2'), line('p3', { stage: 'Received', received: 4, open: false })], status: 'Partially received' }),
    doc({ id: 'po:5069:V2:PO-26-00008', vendorCode: 'V2', vendorName: 'Bharat', poNumber: 'PO-26-00008', status: 'Delayed', lines: [line('p4', { stage: 'Delayed', request: { id: 'r1', at: '2026-12-22T05:00:00Z', by: 'ppc user', reason: 'Vendor is late' } }), line('p5', { stage: 'Delayed' })] }),
    doc({ id: 'cancel:c1', vendorCode: 'V3', vendorName: 'Crest', poNumber: 'PO-26-00002', status: 'Cancelled', lines: [line('p6', { stage: 'Cancelled', open: false })], cancellation: { by: 'Director', at: '2026-12-10T05:00:00Z', reason: 'Design changed' } }),
  ],
  rfqs: [doc({ id: 'rfq:5069:V3', kind: 'RFQ', vendorCode: 'V3', vendorName: 'Crest', poNumber: undefined, due: undefined, status: 'Quoted', lines: [line('p7', { stage: 'Quoted', price: '450' }), line('p8', { stage: 'Awaiting quote' })] })],
}
const stdLine = (id: string, extra: Partial<RegisterLine> = {}) => line(id, { modelNo: `MDL-${id}`, description: `Relay ${id}`, partNo: `STD-${id}`, ...extra })
const std: Register = {
  pos: [doc({ id: 'po:STD1:V1:PO-26-00011', scope: 'std', batch: { ...batch, code: 'STD1' }, poNumber: 'PO-26-00011', lines: [stdLine('s1'), stdLine('s2')] })],
  rfqs: [
    doc({ id: 'rfq:STD1:V2', kind: 'RFQ', scope: 'std', batch: { ...batch, code: 'STD1' }, vendorCode: 'V2', vendorName: 'Bharat', poNumber: undefined, status: 'Awaiting quote', lines: [stdLine('s3', { stage: 'Awaiting quote' })] }),
    doc({ id: 'rfq:STD1:V4:off', kind: 'RFQ', scope: 'std', offSystem: true, batch: { ...batch, code: 'STD1' }, vendorCode: 'V4', vendorName: 'Dyna', poNumber: undefined, status: 'Quoted', lines: [stdLine('s4', { stage: 'Quoted', price: '90' })] }),
  ],
}

const profile = (permissions: string[]): Profile => ({ user: { id: 'u', loginId: 'u', displayName: 'User', roles: [] }, permissions, workspaces: [], comingSoon: [] })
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
const click = async (element?: Element | null) => { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); await flush() }
const type = async (element: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
const rows = () => [...host.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-doc'))
const drawer = () => document.querySelector<HTMLElement>('[data-register-doc]')
/** The open window: request, cancel or decline. */
const dialog = () => document.querySelector<HTMLElement>('dialog[aria-labelledby^="rg-"]')!
const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

async function render(path: string, permissions: string[], fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<AuthProvider initialProfile={profile(permissions)}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/ppc/po-register" element={<RegisterPage kind="PO" role="ppc" />} />
    <Route path="/ppc/rfq-register" element={<RegisterPage kind="RFQ" role="ppc" />} />
    <Route path="/director/po-register" element={<RegisterPage kind="PO" role="director" />} />
    <Route path="/purchase/rfq-register" element={<RegisterPage kind="RFQ" role="purchase" />} />
    <Route path="/purchase/po-register" element={<RegisterPage kind="PO" role="purchase" />} />
  </Routes></MemoryRouter></AuthProvider>))
  await flush()
}

describe('PO and RFQ registers', () => {
  it('lists POs by tab, opens the details from a row and sends PPC a request for the picked parts', async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/vendor-register') return response(mfg)
      if (url === '/api/cancel-requests') return response(mfg)
      return response({ error: 'unexpected' }, 404)
    })
    await render('/ppc/po-register', ['parts.planning:write', 'parts:read'], fetcher)
    expect(tabs()).toEqual(['Open2', 'Requested1', 'Delayed1', 'Received0', 'Cancelled1', 'All3'])
    // Asked-about and delayed POs come first.
    expect(rows()).toEqual(['po:5069:V2:PO-26-00008', 'po:5069:V1:PO-26-00007'])
    expect(host.textContent).toContain('Cancellation requested')
    await click(host.querySelector('tr[data-doc="po:5069:V1:PO-26-00007"] td:nth-child(3)'))
    expect(drawer()?.textContent).toContain('PO PO-26-00007')
    expect(drawer()?.textContent).toContain('4 received')
    await click(button('Request cancellation…'))
    const window = dialog()
    const send = button('Send request', window)!
    // A received part can't be ticked; the rest start ticked, and the reason is required.
    const boxes = [...window.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([[true, false], [true, false], [false, true]])
    expect(window.textContent).toContain('2 of 3 parts chosen')
    expect(send.disabled).toBe(true)
    await click(boxes[1])
    expect(window.textContent).toContain('1 of 3 parts chosen')
    await type(window.querySelector('textarea')!, 'Vendor cannot hold the date')
    expect(send.disabled).toBe(false)
    await click(send)
    const call = fetcher.mock.calls.find(([url]) => url === '/api/cancel-requests')!
    expect(bodyOf(call[1])).toEqual({ machineCode: '5069', kind: 'PO', vendorCode: 'V1', poNumber: 'PO-26-00007', lines: [{ partId: 'p1', revision: 2 }], reason: 'Vendor cannot hold the date' })
    expect(said()).toContain('Request sent to the Director for 1 part.')
  })

  it('sorts by any column heading: up, down, then back to the urgency order', async () => {
    const fetcher = vi.fn(async (url: string) => url === '/api/vendor-register' ? response(mfg) : response({ error: 'unexpected' }, 404))
    await render('/ppc/po-register', ['parts.planning:write', 'parts:read'], fetcher)
    await click(button('All3'))
    const urgency = rows()
    expect(urgency[0]).toBe('po:5069:V2:PO-26-00008')
    const head = (label: string) => [...host.querySelectorAll('thead button.ui-sort')].find((item) => item.textContent === label)
    await click(head('Vendor'))
    expect(rows()).toEqual(['po:5069:V1:PO-26-00007', 'po:5069:V2:PO-26-00008', 'cancel:c1'])
    expect(head('Vendor')?.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
    await click(head('Vendor'))
    expect(rows()).toEqual(['cancel:c1', 'po:5069:V2:PO-26-00008', 'po:5069:V1:PO-26-00007'])
    expect(head('Vendor')?.closest('th')?.getAttribute('aria-sort')).toBe('descending')
    await click(head('Vendor'))
    expect(rows()).toEqual(urgency)
    // Status follows the PO's own order, not the alphabet.
    await click(head('Status'))
    expect(rows()).toEqual(['po:5069:V2:PO-26-00008', 'po:5069:V1:PO-26-00007', 'cancel:c1'])
  })

  it('opens a document from ?doc, and the Director declines or approves PPC\'s request', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/vendor-register') return response(mfg)
      if (url.endsWith('/vendor-orders/requests/dismiss')) return response({})
      if (url.endsWith('/vendor-orders/preview')) return response({ subject: 'Cancellation of PO-26-00008', html: '<p>Cancelled</p>' })
      if (url.endsWith('/vendor-orders/cancel')) return response({ email: { status: 'sent' } })
      return response({ error: `unexpected ${url} ${init?.method}` }, 404)
    })
    await render('/director/po-register?doc=po:5069:V2:PO-26-00008', ['orders:cancel', 'projects:read'], fetcher)
    expect(drawer()?.textContent).toContain('PPC asks to cancel this PO for 5069-001-004.')
    expect(drawer()?.textContent).toContain('“Vendor is late”')
    expect(button('Request cancellation…')).toBeUndefined()

    await click(button('Decline request'))
    await click(button('Decline request', dialog()))
    const decline = fetcher.mock.calls.find(([url]) => String(url).endsWith('/requests/dismiss'))!
    expect(decline[0]).toBe('/api/projects/5069/vendor-orders/requests/dismiss')
    expect(bodyOf(decline[1])).toEqual({ kind: 'PO', vendorCode: 'V2', poNumber: 'PO-26-00008', partIds: ['p4'] })
    expect(said()).toContain('Request declined for 1 part.')

    await click(button('Approve cancellation'))
    const window = dialog()
    // Only the part PPC asked about starts ticked; the reason is optional and the email is previewed.
    expect([...window.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((box) => box.checked)).toEqual([true, false])
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) }); await flush()
    expect(window.textContent).toContain('Cancellation of PO-26-00008')
    await click(button('Cancel PO', window))
    const cancel = fetcher.mock.calls.find(([url]) => String(url).endsWith('/vendor-orders/cancel'))!
    expect(bodyOf(cancel[1])).toEqual({ kind: 'PO', vendorCode: 'V2', poNumber: 'PO-26-00008', lines: [{ partId: 'p4', revision: 2 }] })
    expect(said()).toContain('PO PO-26-00008 cancelled for 1 part. Bharat was emailed.')
  })

  it('lets Purchase withdraw an STD RFQ itself, with the reason required and the email previewed', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/std/register') return response(std)
      if (url.endsWith('/cancel-preview')) return response({ subject: 'RFQ withdrawn', html: '<p>Withdrawn</p>' })
      if (url.endsWith('/cancel')) return response({ status: 'sent' })
      return response({ error: `unexpected ${url} ${init?.method}` }, 404)
    })
    await render('/purchase/rfq-register', ['std:purchase', 'std:cancel'], fetcher)
    // STD has no requests to the Director.
    expect(tabs()).toEqual(['Open2', 'Closed0', 'Withdrawn0', 'All2'])
    expect(host.textContent).toContain('MDL-s3')
    expect(host.textContent).toContain('Off-system')
    await click(button('View details of RFQ · Bharat'))
    await click(button('Withdraw RFQ…'))
    const window = dialog()
    expect(window.textContent).toContain('its quote is removed')
    const confirm = button('Withdraw RFQ', window)!
    expect(confirm.disabled).toBe(true)
    await type(window.querySelector('textarea')!, 'Bought from stock instead')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) }); await flush()
    expect(window.textContent).toContain('RFQ withdrawn')
    expect(fetcher.mock.calls.find(([url]) => String(url).endsWith('/cancel-preview'))![0]).toBe('/api/std/orders/STD1/cancel-preview')
    await click(confirm)
    const call = fetcher.mock.calls.find(([url]) => url === '/api/std/orders/STD1/cancel')!
    expect(bodyOf(call[1])).toMatchObject({ kind: 'RFQ', vendorCode: 'V2', lines: [{ id: 's3', revision: 2 }], reason: 'Bought from stock instead' })
    expect(bodyOf(call[1]).requestId).toEqual(expect.any(String))
    expect(said()).toContain('RFQ to Bharat withdrawn for 1 part. Bharat was emailed.')
  })

  it('records an off-system STD RFQ withdrawal without an email', async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/std/register') return response(std)
      if (url.endsWith('/cancel')) return response({ status: 'recorded' })
      return response({ error: 'unexpected' }, 404)
    })
    await render('/purchase/rfq-register?doc=rfq:STD1:V4:off', ['std:purchase', 'std:cancel'], fetcher)
    expect(drawer()?.textContent).toContain('Off-system')
    await click(button('Withdraw RFQ…'))
    const window = dialog()
    expect(window.textContent).not.toContain('Note to Dyna')
    expect(window.textContent).toContain('No email: it is recorded only.')
    await type(window.querySelector('textarea')!, 'Asked by phone, not needed now')
    await click(button('Withdraw RFQ', window))
    expect(bodyOf(fetcher.mock.calls.find(([url]) => String(url).endsWith('/cancel'))![1])).toMatchObject({ offSystem: true, kind: 'RFQ', vendorCode: 'V4' })
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/cancel-preview'))).toBe(false)
    expect(said()).toContain('Recorded only: no email for off-system work.')
  })

  it('holds an STD PO whose cancel email may have gone out until Purchase checks the mailbox', async () => {
    const pending: Register = { ...std, pos: [{ ...std.pos[0], pendingEmail: { dispatchId: 'd-9', kind: 'PO', status: 'uncertain', mailbox: 'purchase@denso.test' } }] }
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === '/api/std/register') return response(pending)
      if (url === '/api/std/dispatches/d-9/reconcile') return response({ status: 'sent' })
      return response({ error: 'unexpected' }, 404)
    })
    await render('/purchase/po-register?doc=po:STD1:V1:PO-26-00011', ['std:purchase', 'std:cancel'], fetcher)
    expect(host.textContent).toContain('Email to check')
    expect(drawer()?.textContent).toContain('Check purchase@denso.test for the message to Apex.')
    // Nothing else may go to the vendor until then.
    expect(button('Cancel PO…')).toBeUndefined()
    await click(button('It was sent'))
    expect(bodyOf(fetcher.mock.calls.find(([url]) => url === '/api/std/dispatches/d-9/reconcile')![1])).toEqual({ mailboxChecked: true, delivery: 'sent' })
    expect(said()).toContain('Recorded as sent: the cancellation now applies.')
  })

  it('shows a Purchase account without std:cancel the POs but no cancel button', async () => {
    const fetcher = vi.fn(async () => response(std))
    await render('/purchase/po-register?doc=po:STD1:V1:PO-26-00011', ['std:purchase'], fetcher)
    expect(drawer()?.textContent).toContain('MDL-s1')
    expect(button('Cancel PO…')).toBeUndefined()
  })
})

describe('register menu entries', () => {
  const pages = (permissions: string[]) => menuFor((permission) => permissions.includes(permission), false).flatMap((group) => group.pages.map((page) => page.to))
  it('gives PPC, Purchase and the Director both registers, and no STD orders page', () => {
    expect(pages(['parts.planning:write'])).toEqual(expect.arrayContaining(['/ppc/po-register', '/ppc/rfq-register']))
    expect(pages(['std:purchase'])).toEqual(expect.arrayContaining(['/purchase/po-register', '/purchase/rfq-register']))
    const director = pages(['projects:read', 'orders:cancel'])
    expect(director).toEqual(expect.arrayContaining(['/director/po-register', '/director/rfq-register']))
    expect(director).not.toContain('/director/std-orders')
    expect(pages(['projects:read'])).not.toContain('/director/po-register')
  })
})
