// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { todayIst } from '../../domain/input-rules'
import { AuthProvider, type Profile } from '../../state/auth'
import { StdDirectDialog } from './StdDirectDialog'
import { StdOrderProvider } from './StdOrderScope'
import type { StdLine, StdView } from './std-api'

const profile: Profile = { user: { id: 'buyer', loginId: 'buyer', displayName: 'Buyer', roles: ['purchase'] }, permissions: ['std:read', 'std:purchase', 'std:receive'], workspaces: [{ key: 'purchase', label: 'Purchase', path: '/purchase' }], comingSoon: [] }
const line: StdLine = { id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 2, inStock: 0, orderQty: 2, receivedQty: 0, revision: 3, approvedAt: '2026-11-17T09:00:00Z', assigneeId: 'buyer', part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Main relay', modelNo: 'R-100', make: 'Maker' } }
const second: StdLine = { ...line, id: 'line-2', catalogId: 'catalog-2', orderQty: 3, part: { ...line.part, id: 'catalog-2', partNo: '5069-001-002', description: 'Bearing' } }
const data: StdView = { order: { code: '5069', name: 'Press', status: 'Active', machineCount: 1 }, lines: [line, second], vendors: [{ code: 'VEN-001', name: 'Apex Components', email: 'apex@example.com', hardware: true }, { code: 'VEN-002', name: 'Boreal Parts', email: '', hardware: true }], dispatches: [], events: [] }
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
let mailAttempts: number

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.localStorage.clear()
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000001' })
  mailAttempts = 0
  fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/std/orders') return new Response(JSON.stringify({ orders: [data.order] }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/direct-orders')) return new Response(JSON.stringify({ rows: [{ id: line.id, revision: 4 }] }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/mail/batch')) {
      mailAttempts += 1
      return new Response(JSON.stringify({ results: [{ vendorCode: 'VEN-001', status: mailAttempts === 1 ? 'failed' : 'sent', error: mailAttempts === 1 ? 'Mailbox unavailable' : undefined }] }), { headers: { 'Content-Type': 'application/json' } })
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

async function render(lines: StdLine[]) {
  await act(async () => root.render(<AuthProvider initialProfile={profile}><StdOrderProvider><StdDirectDialog lines={lines} data={data} act={async (action) => action()} onClose={() => {}} /></StdOrderProvider></AuthProvider>))
  await act(async () => { await Promise.resolve() })
  return document.querySelector('dialog')!
}
async function enter(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function enterArea(input: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const vendorField = () => document.querySelector<HTMLSelectElement>('#std-direct-vendor')!
async function choose(code: string) {
  await act(async () => { vendorField().value = code; vendorField().dispatchEvent(new Event('change', { bubbles: true })) })
}
async function click(label: string) {
  const button = [...document.querySelectorAll('dialog button')].find((item) => item.textContent?.includes(label)) as HTMLButtonElement
  expect(button).toBeTruthy()
  await act(async () => button.click())
}

it('shows each vendor with its code, and calculates a single-part total', async () => {
  const dialog = await render([line])
  expect(dialog.querySelector('article')?.textContent).toContain('Main relay')
  expect(dialog.querySelector('table')).toBeNull()
  expect([...vendorField().options].map((option) => option.text)).toContain('Apex Components (VEN-001)')
  await choose('VEN-001')
  expect(dialog.textContent).toContain('PO email:')
  expect(dialog.textContent).toContain('apex@example.com')
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-date')!, todayIst())
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '125.50')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('₹251')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('GST (18%)₹45.18')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('Grand total₹296.18')
  await click('Review direct order')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')?.textContent).toContain('Apex Components')
})

it('asks for a price and a delivery date per part, and fills every date from one field', async () => {
  const dialog = await render([line, second])
  expect(dialog.querySelectorAll('table tbody tr')).toHaveLength(2)
  expect(dialog.textContent).not.toContain('quantities-only')
  await click('Review direct order')
  expect(dialog.textContent).toContain('Choose a vendor.')
  expect([...dialog.querySelectorAll('.ui-field-error')].filter((item) => item.textContent === 'Choose a delivery date.')).toHaveLength(2)
  expect([...dialog.querySelectorAll('.ui-field-error')].filter((item) => item.textContent === 'Enter the unit price.')).toHaveLength(2)
  await choose([...vendorField().options].find((option) => option.text.startsWith('Boreal'))!.value)
  expect(dialog.textContent).toContain('needs a valid email address')
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '0')
  expect(dialog.textContent).toContain('Unit price must be more than zero')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('Check unit prices')
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '125')
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-same-date')!, todayIst())
  expect(dialog.querySelector<HTMLInputElement>('input[aria-label="Delivery date for 5069-001-001"]')!.value).toBe(todayIst())
  expect(dialog.querySelector<HTMLInputElement>('input[aria-label="Delivery date for 5069-001-002"]')!.value).toBe(todayIst())
  expect(dialog.textContent).not.toContain('Choose a delivery date.')
  expect(dialog.textContent).toContain('Enter the unit price.')
})

it('sends each part with its own price and delivery date, and names the dates in the review', async () => {
  const later = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/std/orders') return new Response(JSON.stringify({ orders: [data.order] }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/direct-orders')) return new Response(JSON.stringify({ rows: [{ id: line.id, revision: 4 }, { id: second.id, revision: 4 }] }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/mail/batch')) return new Response(JSON.stringify({ results: [{ vendorCode: 'VEN-001', status: 'sent' }] }), { headers: { 'Content-Type': 'application/json' } })
    throw new Error(`Unexpected request: ${url}`)
  })
  const dialog = await render([line, second])
  await choose('VEN-001')
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-same-date')!, todayIst())
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Delivery date for 5069-001-002"]')!, later)
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '125.50')
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-002"]')!, '40')
  await click('Review direct order')
  const review = dialog.querySelector('[aria-label="Confirm the purchase order"]')!.textContent!
  expect(review).toContain('with a delivery date per part')
  expect(review).toContain('5069-001-002')
  await click('Send PO')
  const [, options] = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/direct-orders'))!
  const body = JSON.parse(String(options.body))
  expect(body.deliveryDate).toBeUndefined()
  expect(body.rows).toEqual([{ id: line.id, revision: 3, price: '125.50', deliveryDate: todayIst() }, { id: second.id, revision: 3, price: '40', deliveryDate: later }])
})

it('retries the email without saving the direct-order terms again', async () => {
  const dialog = await render([line])
  await choose('VEN-001')
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-date')!, todayIst())
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '125.50')
  await enterArea(dialog.querySelector<HTMLTextAreaElement>('#std-direct-po-paymentTerms')!, 'Net 30')
  await click('Review direct order')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')?.textContent).toContain('for delivery on')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')?.textContent).toContain('Net 30')
  await click('Send PO')
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('Mailbox unavailable')
  expect(vendorField().matches(':disabled')).toBe(true)
  await click('Retry sending')
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/direct-orders'))).toHaveLength(1)
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/mail/batch'))).toHaveLength(2)
  const sends = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/mail/batch'))
  for (const [, options] of sends) expect(JSON.parse(String(options.body)).poTermsByVendor).toEqual({ 'VEN-001': { paymentTerms: 'Net 30' } })
})

it('blocks a PO term above 50 words before saving the direct order', async () => {
  const dialog = await render([line])
  await choose('VEN-001')
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-date')!, todayIst())
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '40')
  const field = dialog.querySelector<HTMLTextAreaElement>('#std-direct-po-warranty')!
  const fifty = Array.from({ length: 50 }, (_, index) => `word${index}`).join(' ')
  await enterArea(field, `${fifty} extra`)
  expect(field.getAttribute('aria-invalid')).toBe('true')
  await click('Review direct order')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')).toBeNull()
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/direct-orders'))).toBe(false)
  await enterArea(field, fifty)
  await click('Review direct order')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')).toBeTruthy()
})
