// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { AppState } from '../../domain/types'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { QuotationPage } from './Quotations'

const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'quotations:write', 'orders:send', 'vendors:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const sentOn = '2026-10-01T05:00:00.000Z'
// 5069-002-002 asked three vendors: Northstar and Kaveri had the RFQ (Northstar quoted ₹500), the third did not yet.
function seed(): AppState {
  const state = createSeedState()
  return { ...state, parts: state.parts.map((part) => part.id === 'mfg-04' ? { ...part, ppc: { route: 'Vendor' as const, vendor: {
    ...defaultVendorFlow(), selectedVendorCodes: ['VEN-003', 'VEN-005', 'VEN-001'], rfqSentAt: sentOn, rfqSentTo: { 'VEN-003': sentOn, 'VEN-005': sentOn },
    quotes: [{ vendorCode: 'VEN-003', price: '500', expectedDate: '' }],
  } } } : part) }
}

let host: HTMLDivElement, root: Root, fetcher: ReturnType<typeof vi.fn>
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  Element.prototype.scrollIntoView ??= () => undefined
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { ...globalThis.CSS, escape: (value: string) => value.replace(/["\\]/g, '\\$&') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

async function render(state = seed()) {
  fetcher = vi.fn(async (url: string, _init?: RequestInit) => url === '/api/mail/status' ? response({ mode: 'preview', redirectTo: null }) : url === '/api/notifications' ? response({ unread: 0, items: [] }) : response(url === '/api/parts/batch' ? { ok: true } : state))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={['/ppc/quotations']}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady><QuotationPage /></DemoProvider></AuthProvider></MemoryRouter>))
}
const panel = () => document.querySelector<HTMLElement>('[data-row-editor]')
const quotes = () => panel()?.querySelector<HTMLFormElement>('form[aria-label="Record quotations"]')
const field = (label: string) => quotes()!.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const press = (text: string, scope: ParentNode = document) => act(async () => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === text || button.getAttribute('aria-label') === text)!.click())
const openQuotes = () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-label^="Quotes for 5069-002-002"]')!.click())
const saved = () => fetcher.mock.calls.filter(([url]) => url === '/api/parts/batch').map(([, init]) => JSON.parse(String(init!.body)))

it('opens the part from its Quotes cell and records a price only for vendors who had the RFQ', async () => {
  await render()
  const cell = host.querySelector('button[aria-label^="Quotes for 5069-002-002"]')!
  expect(cell.textContent).toBe('1 of 3 pricedLowest ₹500 · Northstar Machining')
  await openQuotes()
  expect(quotes()!.querySelectorAll('.pn-quote')).toHaveLength(3)
  const third = quotes()!.querySelectorAll('.pn-quote')[2]
  expect(third.textContent).toContain('Send the RFQ first')
  expect(third.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.disabled).toBe(true)
  // A price that breaks the money rule is marked under its field and nothing is saved.
  const kaveri = quotes()!.querySelectorAll('.pn-quote')[1].querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
  for (const [typed, message] of [['0', 'Unit price must be more than zero.'], ['9700.125', 'Enter the unit price as a number with up to two decimals, like 1250.50.']]) {
    await type(kaveri, typed)
    expect(quotes()!.querySelectorAll('.pn-quote')[1].textContent).toContain(message)
  }
  await press('Save quotes', quotes()!)
  expect(saved()).toEqual([])
  // A first price needs no reason, and the lowest is marked live.
  await type(kaveri, '480')
  expect(quotes()!.querySelectorAll('.pn-quote')[1].textContent).toContain('Lowest')
  expect(quotes()!.textContent).toContain('1 change to save')
  expect(quotes()!.querySelector('textarea')).toBeNull()
  await press('Save quotes', quotes()!)
  expect(saved()).toHaveLength(1)
  expect(saved()[0]).toMatchObject({ sheet: 'PPC', reason: '' })
  expect(saved()[0].parts[0].ppc.vendor.quotes).toEqual([{ vendorCode: 'VEN-003', price: '500', expectedDate: '' }, { vendorCode: 'VEN-005', price: '480', expectedDate: '' }])
})

it('asks for a reason before overwriting a recorded price', async () => {
  await render()
  await openQuotes()
  const northstar = quotes()!.querySelectorAll('.pn-quote')[0].querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
  await type(northstar, '520')
  const reason = quotes()!.querySelector('textarea')!
  expect(reason).not.toBeNull()
  await press('Save quotes', quotes()!)
  expect(saved()).toEqual([])
  expect(quotes()!.textContent).toContain('Reason is required.')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Vendor revised the quote')
    reason.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await press('Save quotes', quotes()!)
  expect(saved()[0].reason).toBe('Vendor revised the quote')
  expect(saved()[0].parts[0].ppc.vendor.quotes[0]).toMatchObject({ vendorCode: 'VEN-003', price: '520' })
})

it('waits while the part has unsaved sheet edits', async () => {
  await render()
  const winner = host.querySelector('[data-cell="mfg-04::winner"]')!
  const northstar = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.startsWith('Northstar Machining'))
  // The list opens on a press; a busy test run can need a moment before it stands there.
  for (let tries = 0; tries < 5 && !northstar(); tries++) {
    for (const kind of ['mousedown', 'mouseup', 'click']) await act(async () => { winner.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, detail: 1 })) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  }
  await act(async () => northstar()!.click())
  await openQuotes()
  expect(quotes()!.textContent).toContain('Save or discard this part\'s changes on the sheet first.')
  expect(field('Unit price from Northstar Machining').disabled).toBe(true)
})

it('opens a vendor\'s details from its quotation without touching the sheet', async () => {
  await render()
  await openQuotes()
  await press('View details of Northstar Machining', quotes()!)
  expect(document.querySelector('dialog[aria-labelledby="vendor-details-VEN-003-title"]')).not.toBeNull()
  expect(host.querySelector('[data-cell][aria-selected="true"]')).toBeNull()
})

it('records the vendor\'s quotation ref, checked and cleaned, without a reason for a first ref', async () => {
  await render()
  await openQuotes()
  const ref = field('Quotation ref. from Northstar Machining')
  expect(ref.maxLength).toBe(60)
  expect(quotes()!.querySelectorAll('.pn-quote')[0].textContent).toContain('printed on the PO')
  await type(ref, '  NMW/Q/412,   18 Dec 2026 ')
  expect(quotes()!.textContent).toContain('Northstar Machining · Quotation ref.')
  expect(quotes()!.querySelector('textarea')).toBeNull()
  await press('Save quotes', quotes()!)
  expect(saved()).toHaveLength(1)
  expect(saved()[0].parts[0].ppc.vendor.quotes[0]).toEqual({ vendorCode: 'VEN-003', price: '500', expectedDate: '', reference: 'NMW/Q/412, 18 Dec 2026' })
})
