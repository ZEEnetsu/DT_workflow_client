// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import { dayLabel } from '../../domain/days'
import { todayIst } from '../../domain/input-rules'
import type { AppState, DeliveryStatus } from '../../domain/types'
import { App } from '../../app/App'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { MachiningPage } from './Machining'
import { PpcPage } from './Ppc'
import { QuotationPage } from './Quotations'
import { ReceivingPage } from './Receiving'

const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'machinists:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
// On PO-26-00011 from Meridian Toolcraft: 5069-004 was received on 6 Oct, 5069-005 is due in 2099 and
// 5069-003-001 (mfg-03) was due on 5 Oct and is not received, so it is Delayed.
function seed(): AppState {
  const state = createSeedState()
  const sent = (deliveryStatus: DeliveryStatus, expectedDate: string, extra = {}) => ({ route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], quotes: [{ vendorCode: 'VEN-002', price: '5200', expectedDate }], winningVendorCode: 'VEN-002', orderSentAt: '2026-10-01T05:00:00.000Z', poNumber: 'PO-26-00011', orderDate: '2026-10-01', deliveryStatus, ...extra } })
  return { ...state, parts: state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: sent('Ordered', '2099-01-20') }
    : part.id === 'mfg-04' ? { ...part, ppc: sent('Received', '2026-10-05', { receivedDate: '2026-10-06' }) }
    : part.id === 'mfg-03' ? { ...part, ppc: sent('Ordered', '2026-10-05') }
    : part) }
}

let host: HTMLDivElement, root: Root
// jsdom has no modal dialogs; the save review and the cancellation request open as one.
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // jsdom has no CSS.escape; the sheet engine uses it to find cells.
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { ...globalThis.CSS, escape: (value: string) => value.replace(/["\\]/g, '\\$&') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals()
  if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})

async function render(page: ReactNode, path = '/ppc/receiving', state = seed()) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/mail/status' ? response({ mode: 'preview', redirectTo: null }) : url === '/api/notifications' ? response({ unread: 0, items: [] }) : response(state)))
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady>{page}</DemoProvider></AuthProvider></MemoryRouter>))
}
const fire = (target: Element, type: string) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: type === 'dblclick' ? 2 : 1 }))
const footers = () => [...document.querySelectorAll('[aria-label="Unsaved sheet changes"]')].map((footer) => footer.textContent ?? '')
/** Opens the save review from the first sheet header's Save button. */
async function reviewSave() {
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Unsaved sheet changes"] button')].find((button) => button.textContent?.trim().startsWith('Save ('))!.click())
  return document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="save-sheet-title"]')!
}
const dialogButton = (dialog: Element, label: string) => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === label)!
const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith(label))!
const row = (id: string) => host.querySelector<HTMLTableRowElement>(`[data-part-row="${id}"]`)
const cells = (id: string) => [...row(id)!.querySelectorAll('td')].map((cell) => cell.textContent?.trim())
async function typeDate(cell: string, value: string) {
  const target = host.querySelector(`[data-cell="${cell}"]`)!
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) await act(async () => fire(target, type))
  const input = target.querySelector<HTMLInputElement>('input[type="date"]')!
  expect(input, `date editor in ${cell}`).not.toBeNull()
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
}

describe('Receiving', () => {
  it('shows the drawing PDF on both vendor and in-house receiving sheets', async () => {
    await render(<ReceivingPage />)
    expect(row('mfg-05')?.textContent).toContain('View PDF')
    await act(async () => root.unmount())
    root = createRoot(host)
    await render(<MachiningPage />, '/ppc/machining')
    expect(row('mfg-01')?.textContent).toContain('View PDF')
  })
  it('records an arrival against the PO balance and sends its quantity to the server', async () => {
    await render(<><ReceivingPage /><PpcPage /></>)
    expect(tab('Open').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('2 of 12 pcs received')
    expect(row('mfg-04')).toBeNull()
    await act(async () => [...row('mfg-05')!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Add arrival')!.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="arrival-title"]')!
    expect(dialog.textContent).toContain('8')
    const input = dialog.querySelector<HTMLInputElement>('#arrival-quantity')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '3'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(dialog.textContent).toContain('3 received · 5 pending')
    await act(async () => dialogButton(dialog, 'Record arrival').click())
    const call = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/parts/mfg-05/arrivals')!
    expect(JSON.parse(String(call[1]!.body))).toMatchObject({ quantity: 3, revision: expect.any(Number), requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
  })

  it('lists each PO of a part ordered in portions under its own PO, with arrivals and due date for that PO', async () => {
    const state = seed()
    const earlier = { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '5000', expectedDate: '2099-02-01' }], winningVendorCode: 'VEN-001', orderSentAt: '2026-09-20T05:00:00.000Z', poNumber: 'PO-26-00020', orderDate: '2026-09-20', deliveryStatus: 'Ordered' as const, orderQty: 5 }
    const parts = state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: { ...part.ppc, portions: [earlier], vendor: { ...part.ppc.vendor!, orderQty: 3 } } } : part)
    await render(<ReceivingPage />, '/ppc/receiving', { ...state, parts })
    const portion = host.querySelector<HTMLTableRowElement>('[data-order-row="mfg-05:PO-26-00020"]')!
    const live = host.querySelector<HTMLTableRowElement>('[data-order-row="mfg-05"]')!
    expect(portion.textContent).toContain('0 of 5')
    expect(portion.textContent).toContain('Earlier PO of this part')
    expect(live.textContent).toContain('0 of 3')
    // Each PO has its own heading.
    expect(host.textContent).toContain('PO-26-00020, 0 of 5 pcs received')
    // The earlier PO's arrival names it.
    await act(async () => [...portion.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Add arrival')!.click())
    const arrival = host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="arrival-title"]')!
    const input = arrival.querySelector<HTMLInputElement>('#arrival-quantity')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(arrival.textContent).toContain('2 received · 3 pending')
    await act(async () => dialogButton(arrival, 'Record arrival').click())
    const call = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/parts/mfg-05/arrivals')!
    expect(JSON.parse(String(call[1]!.body))).toMatchObject({ quantity: 2, poRef: 'PO-26-00020' })
    // Its due day is revised in its own window, not on the sheet.
    expect(portion.querySelector('[data-cell]')).toBeNull()
    await act(async () => [...host.querySelector('[data-order-row="mfg-05:PO-26-00020"]')!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Revise')!.click())
    const window = host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="order-date-title"]')!
    const day = window.querySelector<HTMLInputElement>('#order-date-day')!
    const soon = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 40 * 86_400_000).toISOString().slice(0, 10)
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(day, soon); day.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => dialogButton(window, 'Save date').click())
    const revise = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/parts/mfg-05/orders/revised-date')!
    expect(JSON.parse(String(revise[1]!.body))).toMatchObject({ poRef: 'PO-26-00020', revisedDate: soon, reason: '' })
  })

  it('completes a Denso Tech PO with no actual leftover return when its expected return is zero', async () => {
    const state = seed()
    const parts = state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, poTerms: { instruction: 'Return leftovers', material: { source: 'house' as const, specification: 'EN8', quantity: 10, unit: 'kg' as const, expectedReturn: 0 } } } } } : part)
    await render(<ReceivingPage />, '/ppc/receiving', { ...state, parts })
    await act(async () => [...row('mfg-05')!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Add arrival')!.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="arrival-title"]')!
    const input = dialog.querySelector<HTMLInputElement>('#arrival-quantity')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '8'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => dialogButton(dialog, 'Record arrival').click())
    expect(dialog.textContent).not.toContain('Record at least')
    const call = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/parts/mfg-05/arrivals')!
    expect(JSON.parse(String(call[1]!.body))).toMatchObject({ quantity: 8 })
    expect(JSON.parse(String(call[1]!.body))).not.toHaveProperty('returnedMaterialQty')
  })

  it('shows Order date, Due date, Status and Receiving date, and works out Delayed from the due day', async () => {
    await render(<ReceivingPage />)
    // Where a part stands comes first; the order's details follow. Excel keeps every column.
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Part', 'Status', 'Due date', 'Received / PO', 'Receiving date', 'Quality', 'Leftover returned', 'Priority', 'Qty', 'Batch qty', 'Order date', 'Assembly', 'Drawing', 'Arrivals'])
    const dates = (id: string) => [cells(id)[10], cells(id)[2], cells(id)[1]]
    // Order date 1 Oct, due 5 Oct and past it: Delayed, with the days late; nothing received yet.
    expect(dates('mfg-03')).toEqual(['1 Oct', expect.stringMatching(/^5 Oct\d+d late$/), 'Delayed'])
    expect(tab('Delayed').textContent).toBe('Delayed1')
    await act(async () => tab('Received').click())
    expect(dates('mfg-04')).toEqual(['1 Oct', '5 Oct', 'Received'])
    expect(cells('mfg-04')[4]).toBe('6 Oct')
    // The order date is the server's; a received order keeps its due date.
    expect(row('mfg-04')!.querySelector('[data-cell="mfg-04::vendor.orderDate"]')).toBeNull()
    expect(row('mfg-04')!.querySelector('[data-cell="mfg-04::vendor.revisedDate"]')?.getAttribute('title')).toBe('Received: the due date no longer changes.')
  })

  it('heads a purchase order with the range its lines are due in', async () => {
    await render(<ReceivingPage />)
    expect(host.querySelector('.ui-group-row')!.textContent).toContain('Due 5 Oct 2026 – 20 Jan 2099')
  })

  it('takes a revised due date: the agreed day stays, struck through, and the order is no longer Delayed', async () => {
    // A revised day may not be in the past, nor more than three years ahead.
    const inDays = (days: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
    await render(<ReceivingPage />)
    await typeDate('mfg-03::vendor.revisedDate', inDays(-1))
    expect(host.querySelector('[data-cell="mfg-03::vendor.revisedDate"]')?.textContent).toContain('Revised date cannot be in the past.')
    await typeDate('mfg-03::vendor.revisedDate', inDays(100))
    const due = host.querySelector('[data-cell="mfg-03::vendor.revisedDate"]')!
    expect(due.textContent).not.toContain('cannot be in the past')
    expect(due.querySelector('s')?.textContent).toBe('5 Oct')
    expect(due.textContent).toContain(dayLabel(inDays(100)))
    expect(host.querySelector('[data-cell="mfg-03::vendor.deliveryStatus"]')?.textContent).toBe('Ordered')
    // The first revised date needs no reason.
    expect(footers()[0]).toContain('1 unsaved')
    expect((await reviewSave()).textContent).toContain('No reason needed')
  })

  it('asks for a reason before removing an uninspected arrival', async () => {
    const state = seed()
    const lot = { id: '019af000-0000-7000-8000-000000000001', round: 1, source: 'Delivery' as const, qty: 2, orderRef: 'PO-26-00011', deliveredAt: '2026-10-06T05:00:00.000Z', deliveredBy: 'PPC' }
    const parts = state.parts.map((part) => part.id === 'mfg-04' ? { ...part, quality: { revision: 1, lots: [lot], reworks: [], issues: [] } } : part)
    await render(<ReceivingPage />, '/ppc/receiving', { ...state, parts })
    await act(async () => tab('Received').click())
    await act(async () => [...row('mfg-04')!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Arrival history')!.click())
    const dialog = host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="arrival-title"]')!
    await act(async () => dialogButton(dialog, 'Remove').click())
    const reason = dialog.querySelector<HTMLTextAreaElement>('#arrival-reason')!
    const write = async (text: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, text); reason.dispatchEvent(new Event('input', { bubbles: true })) }) }
    // The batch reason is checked as the server will: words, not "x"; the message shows once Save is pressed.
    await write('x')
    await act(async () => dialogButton(dialog, 'Remove arrival').click())
    expect(dialog.textContent).toContain('Write a short reason in words (at least 4 characters).')
    await write('Marked received by mistake')
    expect(dialog.textContent).not.toContain('Write a short reason')
  })

  it('sends old Deliveries links to Receiving with the part still selected', async () => {
    // The app shell needs what jsdom lacks.
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
    Element.prototype.scrollTo ??= () => undefined
    function Where() { const { pathname, search, hash } = useLocation(); return <output aria-label="Location">{`${pathname}${search}${hash}`}</output> }
    await render(<><App /><Where /></>, '/ppc/deliveries?part=mfg-05#history')
    expect(host.querySelector('h1')?.textContent).toBe('Vendor - Receiving')
    expect(row('mfg-05')?.getAttribute('data-selected')).toBe('true')
    expect(host.querySelector('output[aria-label="Location"]')?.textContent).toBe('/ppc/receiving?part=mfg-05#history')
  })
})

describe('cancellations on Receiving and the part panel', () => {
  const at = '2026-10-12T05:00:00.000Z'
  const request = { at, by: 'Rahul Mehta', byId: 'u', reason: 'Vendor cannot hold the date' }
  // 5069-003-001 (mfg-03) waits on PPC's cancellation request. PO-26-00007 for mfg-06 was cancelled (its email failed) and the part
  // went in-house; mfg-07's chosen vendor was cancelled before any PO, which Receiving does not list.
  function withCancellations(): AppState {
    const state = seed()
    const archived = (kind: 'PO' | 'Winner', email?: { dispatchId: string; status: 'failed' | 'sent' }) => ({
      flow: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '700', expectedDate: '2026-10-10' }], winningVendorCode: 'VEN-001', ...(kind === 'PO' ? { orderSentAt: '2026-10-02T05:00:00.000Z', poNumber: 'PO-26-00007', orderDate: '2026-10-02', deliveryStatus: 'Ordered' as const, orderQty: 6 } : {}) },
      archivedAt: at, archivedBy: 'Director', reason: 'Cancelled' as const,
      cancellation: { id: `c-${kind}`, kind, vendorCode: 'VEN-001', reason: 'Drawing revised', by: 'Anita Rao', byId: 'd', ...(email ? { email } : {}) },
    })
    return { ...state, parts: state.parts.map((part) => part.id === 'mfg-03' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, cancelRequest: request } } }
      : part.id === 'mfg-06' ? { ...part, ppc: { ...part.ppc, vendorHistory: [archived('PO', { dispatchId: 'd1', status: 'failed' })] } }
      : part.id === 'mfg-07' ? { ...part, ppc: { ...part.ppc, vendorHistory: [archived('Winner')] } }
      : part) }
  }
  async function renderWith(page: ReactNode, path: string, state: AppState) {
    // The part panel scrolls itself into view; jsdom does not scroll.
    Element.prototype.scrollIntoView ??= () => undefined
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => url === '/api/mail/status' ? response({ mode: 'preview', redirectTo: null }) : url === '/api/notifications' ? response({ unread: 0, items: [] }) : response(state))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady>{page}</DemoProvider></AuthProvider></MemoryRouter>))
    return fetcher
  }

  it('lists cancelled purchase orders on their own read-only tab, outside the receipt counts, with Retry for a failed email', async () => {
    const fetcher = await renderWith(<ReceivingPage />, '/ppc/receiving', withCancellations())
    expect(['Open', 'All', 'Cancelled'].map((label) => tab(label).textContent)).toEqual(['Open2', 'All3', 'Cancelled1'])
    // The request PPC sent shows on the row it is about.
    expect(row('mfg-03')!.textContent).toContain('Cancellation requested')
    expect(row('mfg-03')!.querySelector('[title="Rahul Mehta · 12 Oct 2026: Vendor cannot hold the date"]')).not.toBeNull()
    await act(async () => tab('Cancelled').click())
    expect(host.querySelector('[data-cell]')).toBeNull()
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['PO no.', 'Part', 'Vendor', 'Cancelled qty', 'Cancelled on', 'By', 'Reason', 'Email'])
    const cancelled = host.querySelector('[data-cancelled-row="mfg-06:2026-10-12T05:00:00.000Z"]')!
    expect([...cancelled.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['PO-26-00007', expect.stringContaining('Guard bracket'), 'Apex Precision Works', '6', '12 Oct', 'Anita Rao', 'Drawing revised', 'Not sentRetry'])
    expect(host.querySelectorAll('[data-cancelled-row]')).toHaveLength(1)
    await act(async () => cancelled.querySelector<HTMLButtonElement>('button[aria-label^="Retry the cancellation email"]')!.click())
    expect(fetcher.mock.calls.find(([url]) => url === '/api/cancellations/dispatches/d1/retry')?.[1]).toMatchObject({ method: 'POST' })
    expect(fetcher.mock.calls.some(([url]) => url === '/api/workspace')).toBe(true)
  })

  it('asks the Director to cancel from the part panel, with a reason; once asked, the request shows instead', async () => {
    // jsdom has no modal dialogs.
    const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
    onTestFinished(() => { if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })
    const fetcher = await renderWith(<PpcPage />, '/ppc?part=mfg-05', withCancellations())
    // The part drawer opens over the page, outside the sheet.
    const panel = () => document.querySelector('[data-row-editor]')!
    const ask = [...panel().querySelectorAll('button')].find((button) => button.textContent?.includes('Request cancellation'))!
    await act(async () => ask.click())
    const dialog = document.querySelector('dialog[aria-labelledby="cancel-request-title"]')!
    expect(dialog.textContent).toContain('PO-26-00011')
    const reason = dialog.querySelector('textarea')!
    const write = async (text: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, text); reason.dispatchEvent(new Event('input', { bubbles: true })) }) }
    const send = async () => { await act(async () => [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Send request'))!.click()) }
    // The reason is words, as the server asks; the message shows next to it and nothing is sent.
    await write('x')
    await send()
    expect(dialog.textContent).toContain('Write a short reason in words (at least 4 characters).')
    expect(fetcher.mock.calls.some(([url]) => url === '/api/parts/mfg-05/cancel-request')).toBe(false)
    await write('Vendor cannot hold the date')
    expect(dialog.textContent).not.toContain('Write a short reason')
    await send()
    const post = fetcher.mock.calls.find(([url]) => url === '/api/parts/mfg-05/cancel-request')!
    expect(post[1]).toMatchObject({ method: 'POST' })
    expect(JSON.parse(String(post[1]!.body))).toEqual({ reason: 'Vendor cannot hold the date', revision: 0 })
    await act(async () => root.render(<></>))
    // A part already asked about shows who asked and why, and no second button.
    await renderWith(<PpcPage />, '/ppc?part=mfg-03', withCancellations())
    expect(panel().textContent).toContain('Cancellation requested by Rahul Mehta on 12 Oct 2026: Vendor cannot hold the date')
    expect([...panel().querySelectorAll('button')].some((button) => button.textContent?.includes('Request cancellation'))).toBe(false)
  })

  it('says in the save review that choosing a vendor locks it, since only the Director can cancel it', async () => {
    const fetcher = await renderWith(<QuotationPage />, '/ppc/quotations', createSeedState())
    const cell = host.querySelector('[data-cell="mfg-04::winner"]')!
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) await act(async () => fire(cell, type))
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) => entry.textContent?.startsWith('Northstar Machining'))!.click())
    const dialog = await reviewSave()
    expect(dialog.textContent).toMatch(/Choosing Northstar Machining for 5069-\d{3}-\d{3} locks it; only the Director can cancel\./)
    // Kept editing: nothing is saved and the edit stays pending.
    await act(async () => dialogButton(dialog, 'Keep editing').click())
    expect(document.querySelector('dialog[aria-labelledby="save-sheet-title"]')).toBeNull()
    expect(fetcher.mock.calls.some(([url]) => url === '/api/parts/batch')).toBe(false)
    expect(footers()[0]).toContain('1 unsaved')
  })

  it('keeps cancelled orders in the part history with their reason, and frees the route', async () => {
    await renderWith(<PpcPage />, '/ppc?part=mfg-06', withCancellations())
    const panel = document.querySelector('[data-row-editor]')!
    await act(async () => [...panel.querySelectorAll<HTMLElement>('[role="tab"]')].find((item) => item.textContent?.startsWith('Earlier orders'))!.click())
    const history = [...panel.querySelectorAll('li')].find((item) => item.textContent?.includes('PO-26-00007'))!
    expect(history.textContent).toContain('Apex Precision Works')
    expect(history.textContent).toContain('PO-26-00007 cancelled')
    expect(history.textContent).toContain('Cancelled')
    expect(history.textContent).toContain('Reason: Drawing revised')
    // A cancelled order does not lock the route; a chosen vendor does.
    expect(host.querySelector('[data-cell="mfg-06::route"]')?.getAttribute('title')).toBeNull()
    expect(host.querySelector('[data-cell="mfg-05::route"]')?.getAttribute('title')).toBe('Chosen vendor — only the Director can cancel.')
  })
})

describe('inhouse - receiving', () => {
  it('sorts in-house parts into material queues and marks late material', async () => {
    await render(<MachiningPage />, '/ppc/machining?part=mfg-01')
    const count = (label: string) => tab(label).querySelector('b')?.textContent
    expect([count('To order'), count('Awaiting material'), count('Late material'), count('Received'), count('All')]).toEqual(['1', '1', '1', '1', '3'])
    expect(host.querySelector('h1')?.textContent).toBe('In-house - Receiving')
    expect(host.querySelector('[data-cell="mfg-01::material.assignedMachinist"]')).toBeNull()
    expect(host.querySelector('[data-part-row="mfg-01"]')?.getAttribute('data-selected')).toBe('true')
    expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Material late')
    expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toMatch(/\dd late/)
    await act(async () => tab('Late material').click())
    expect([...host.querySelectorAll('[data-part-row]')].map((row) => row.getAttribute('data-part-row'))).toEqual(['mfg-01'])
  })
})
