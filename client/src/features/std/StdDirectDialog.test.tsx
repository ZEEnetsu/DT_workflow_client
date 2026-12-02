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
const data: StdView = { order: { code: '5069', name: 'Press', status: 'Active', machineCount: 1 }, lines: [line, second], vendors: [{ code: 'VEN-001', name: 'Apex Components', email: 'apex@example.com' }, { code: 'VEN-002', name: 'Boreal Parts', email: '' }], dispatches: [], events: [] }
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
async function click(label: string) {
  const button = [...document.querySelectorAll('dialog button')].find((item) => item.textContent?.includes(label)) as HTMLButtonElement
  expect(button).toBeTruthy()
  await act(async () => button.click())
}

it('searches vendors by code, selects with keyboard, and calculates a single-part total', async () => {
  const dialog = await render([line])
  expect(dialog.querySelector('article')?.textContent).toContain('Main relay')
  expect(dialog.querySelector('table')).toBeNull()
  const vendor = dialog.querySelector<HTMLInputElement>('[role="combobox"]')!
  await act(async () => vendor.focus())
  await enter(vendor, 'VEN-001')
  expect(dialog.querySelector('[role="option"]')?.textContent).toContain('Apex Components')
  await act(async () => vendor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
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

it('shows field errors and explains quantities-only pricing for multiple parts', async () => {
  const dialog = await render([line, second])
  expect(dialog.querySelectorAll('table tbody tr')).toHaveLength(2)
  await click('Review direct order')
  expect(dialog.textContent).toContain('Choose a vendor.')
  expect(dialog.textContent).toContain('Choose a delivery date.')
  const vendor = dialog.querySelector<HTMLInputElement>('[role="combobox"]')!
  await act(async () => vendor.focus())
  await enter(vendor, 'Boreal')
  await act(async () => vendor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(dialog.textContent).toContain('needs a valid email address')
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '0')
  expect(dialog.textContent).toContain('Unit price must be more than zero')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('Check unit prices')
  await enter(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')!, '125')
  expect(dialog.querySelector('[aria-label="Order summary"]')?.textContent).toContain('Quantities only')
})

it('retries the email without saving the direct-order terms again', async () => {
  const dialog = await render([line])
  const vendor = dialog.querySelector<HTMLInputElement>('[role="combobox"]')!
  await act(async () => vendor.focus())
  await enter(vendor, 'Apex')
  await act(async () => vendor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-date')!, todayIst())
  await enterArea(dialog.querySelector<HTMLTextAreaElement>('#std-direct-po-paymentTerms')!, 'Net 30')
  await click('Review direct order')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')?.textContent).toContain('quantities only')
  expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')?.textContent).toContain('Net 30')
  await click('Send PO')
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('Mailbox unavailable')
  expect(dialog.querySelector<HTMLInputElement>('[role="combobox"]')?.disabled).toBe(true)
  await click('Retry sending')
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/direct-orders'))).toHaveLength(1)
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/mail/batch'))).toHaveLength(2)
  const sends = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/mail/batch'))
  for (const [, options] of sends) expect(JSON.parse(String(options.body)).poTermsByVendor).toEqual({ 'VEN-001': { paymentTerms: 'Net 30' } })
})

it('blocks a PO term above 50 words before saving the direct order', async () => {
  const dialog = await render([line])
  const vendor = dialog.querySelector<HTMLInputElement>('[role="combobox"]')!
  await act(async () => vendor.focus())
  await enter(vendor, 'Apex')
  await act(async () => vendor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await enter(dialog.querySelector<HTMLInputElement>('#std-direct-date')!, todayIst())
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
