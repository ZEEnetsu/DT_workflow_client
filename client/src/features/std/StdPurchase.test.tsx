// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { StdOrderProvider } from './StdOrderScope'
import { StdPurchase, type PurchasePage } from './StdPurchase'
import type { StdMajorOverview, StdView } from './std-api'

const profile: Profile = { user: { id: 'buyer', loginId: 'buyer', displayName: 'Buyer One', roles: ['purchase'] }, permissions: ['std:read', 'std:purchase', 'std:receive'], workspaces: [{ key: 'purchase', label: 'Purchase', path: '/purchase' }], comingSoon: [] }
const line: StdView['lines'][number] = {
  id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 2, inStock: 0, orderQty: 2, receivedQty: 0, revision: 3,
  approvedAt: '2026-11-17T09:00:00Z', assigneeId: 'buyer', assigneeName: 'Buyer One',
  part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Main relay', modelNo: 'R-100', make: 'Maker' },
}
const view: StdView = { order: { code: '5069', name: 'Press', status: 'Active', machineCount: 1 }, lines: [line], vendors: [{ code: 'VEN-001', name: 'Apex', email: 'apex@example.com', hardware: true }], dispatches: [], events: [] }
let root: Root
let currentView: StdView
let currentOverview: StdMajorOverview

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', '') } })
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  currentView = view
  currentOverview = { order: view.order, lines: [{ ...line, receipts: [], canAct: true }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/std/orders' ? { orders: [view.order] } : url.endsWith('/major-overview') ? currentOverview : currentView), { headers: { 'Content-Type': 'application/json' } })))
})
afterEach(() => { act(() => root.unmount()); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); vi.unstubAllGlobals() })

async function render(page: PurchasePage) {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdPurchase page={page} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

/** Every request, with its method and body; writes answer as the server does. */
function record() {
  const requests: { url: string; method?: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    requests.push({ url, method: options?.method, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url.endsWith('/major-overview') ? currentOverview : options?.method ? { updated: 1 } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  return requests
}
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.getAttribute('aria-label') === label || item.textContent?.trim() === label)!
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()) }
const input = (scope: ParentNode, label: string) => scope.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const type = async (field: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })) })
/** Opens a checklist cell, ticks the named choices and applies them. */
async function tick(cell: string, names: string[]) {
  await click(button(cell))
  for (const name of names) await click([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes(name)))
  await click(button('Done', document.body))
}

it('shows one Vendors and one Quotes column, with the details beside the sheet', async () => {
  await render('quotations')
  const heads = [...document.querySelectorAll('thead th')].map((cell) => cell.textContent)
  expect(heads).toEqual(['Part', 'Stage', 'Winner', 'Delivery date', 'Email', 'Sourcing', 'Vendors', 'Quotes', 'Order qty', 'Label No.', 'Make', 'Category', 'Assembly'])
  expect(document.querySelector('h1')?.textContent).toBe('Get quotation')
  expect(document.body.textContent).toContain('Main relay')
  expect(document.querySelector('[role="tablist"]')?.textContent).toContain('RFQ to send1')
  expect(document.querySelector('[data-row-editor]')).toBeNull()
  // The menu holds the pages: no row of page buttons and no sender line.
  expect(document.querySelector('nav[aria-label="STD Purchase sheets"]')).toBeNull()
  expect(document.body.textContent).not.toContain('Purchase sender')
  await click(button('More for Get quotation', document.body))
  expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toContain('Add external vendor…')
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Add external vendor…'))
  expect(document.querySelector('dialog[open]')?.textContent).toContain('vendor')
  await click(button('Cancel', document.querySelector('dialog[open]')!))
  await click(button('Open 5069-001-001 details'))
  const drawer = document.querySelector('[data-row-editor]')!
  expect(drawer.textContent).toContain('Order qty2')
  expect(drawer.querySelector('form[aria-label="Quotations"]')?.textContent).toContain('0 of 5 vendors')
})

it('edits an off-system PO in the sheet and reviews without sending email', async () => {
  const requests: { url: string; body?: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    requests.push({ url, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    return new Response(JSON.stringify(url === '/api/std/orders' ? { orders: [view.order] } : currentView), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('orders')
  await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Select PO 5069-001-001"]')!.click())
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Record off-system PO (1)'))!.click())
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect(document.querySelector('dialog')).toBeNull()
  const setField = async (label: string, value: string) => {
    await act(async () => sheet.querySelector<HTMLElement>(`[aria-label="Edit ${label}"]`)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    const input = sheet.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
  }
  await setField('Vendor for 5069-001-001', 'Apex')
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const delivery = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  await setField('Placed date for 5069-001-001', today)
  await setField('Expected date for 5069-001-001', delivery)
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Save all (1)'))!.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="offline-review-title"]')!
  expect(dialog.textContent).toContain('No email will be sent')
  await act(async () => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Save all')!.click())
  expect(requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body).toMatchObject({ rows: [{ id: 'line-1', revision: 3, vendorName: 'Apex', placedDate: today, deliveryDate: delivery, price: '' }] })
  expect(requests.some((request) => request.url.endsWith('/mail/batch'))).toBe(false)
})

it('accepts a free-text vendor and validates the price in the PO sheet', async () => {
  const requests: { url: string; body?: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    requests.push({ url, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    return new Response(JSON.stringify(url === '/api/std/orders' ? { orders: [view.order] } : currentView), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('orders')
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  const setField = async (label: string, value: string) => {
    await act(async () => sheet.querySelector<HTMLElement>(`[aria-label="Edit ${label}"]`)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    const input = sheet.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
  }
  await setField('Vendor for 5069-001-001', 'Local counter supplier')
  await setField('Unit price for 5069-001-001', 'abc')
  expect(sheet.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-001-001"]')?.value).toBe('')
  await setField('Unit price for 5069-001-001', '125.50')
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const delivery = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  await setField('Placed date for 5069-001-001', today)
  await setField('Expected date for 5069-001-001', delivery)
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Save all (1)'))!.click())
  await act(async () => [...document.querySelectorAll<HTMLDialogElement>('[aria-labelledby="offline-review-title"] button')].find((button) => button.textContent === 'Save all')!.click())
  expect(requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body).toMatchObject({ rows: [{ vendorName: 'Local counter supplier', price: '125.50', placedDate: today, deliveryDate: delivery }] })
  expect(requests.some((request) => request.url.endsWith('/external-vendors') || request.url.endsWith('/mail/batch'))).toBe(false)
})

it('records an off-system RFQ in the part details and saves the part in one step', async () => {
  const requests = record()
  await render('quotations')
  await click(button('Open 5069-001-001 details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  await click(button('Add off-system RFQ', drawer))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const due = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
  expect(input(drawer, 'Request date from off-system vendor 1').value).toBe(today)
  await click(button('Save quotations', drawer))
  expect(drawer.textContent).toContain('Enter the vendor name.')
  await type(input(drawer, 'Vendor of new off-system RFQ 1'), 'Walk-in supplier')
  await type(input(drawer, 'Unit price from Walk-in supplier'), '80.5.1')
  expect(drawer.textContent).toContain('Enter the unit price as a number')
  await type(input(drawer, 'Unit price from Walk-in supplier'), '80')
  await type(input(drawer, 'Expected date from Walk-in supplier'), due)
  expect(drawer.querySelector('[aria-label="Quotation changes"]')?.textContent).toContain('Walk-in supplier · New off-system RFQ')
  await click(button('Save quotations', drawer))
  const saved = requests.find((request) => request.url.endsWith('/lines/line-1/quotations'))
  expect(saved?.method).toBe('PUT')
  expect(saved?.body).toEqual({ revision: 3, quotes: [], offSystem: [{ name: 'Walk-in supplier', requestedDate: today, price: '80', expectedAt: due }], reason: '' })
  expect(requests.some((request) => request.url.endsWith('/mail/batch'))).toBe(false)
})

it('records an emailed vendor\'s price in the details, and not before its RFQ', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' }, quotes: [] }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  const requests = record()
  await render('quotations')
  await click(button('Quotes for 5069-001-001: 0 of 2 priced. Open the part\'s details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  expect(input(drawer, 'Unit price from Beacon').disabled).toBe(true)
  expect(drawer.textContent).toContain('Send the RFQ first')
  await type(input(drawer, 'Unit price from Apex'), '120.50')
  await click(button('Save quotations', drawer))
  expect(requests.find((request) => request.url.endsWith('/lines/line-1/quotations'))?.body).toEqual({ revision: 3, quotes: [{ vendorCode: 'VEN-001', price: '120.50', expectedAt: '' }, { vendorCode: 'VEN-002', price: '', expectedAt: '' }], reason: '' })
})

it('offers only Hardware vendors in the Vendors cell, keeping one of another type the part already has', async () => {
  const jobShop = { code: 'VEN-003', name: 'Job Shop', email: 'job@example.com', hardware: false }
  currentView = { ...view, vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }, jobShop] }
  await render('quotations')
  await click(button('Vendors for 5069-001-001'))
  const offered = () => [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent ?? '')
  expect(offered().some((text) => text.includes('Apex'))).toBe(true)
  expect(offered().some((text) => text.includes('Beacon'))).toBe(true)
  expect(offered().some((text) => text.includes('Job Shop'))).toBe(false)
  expect(document.body.textContent).toContain('Hardware vendors')
  await act(async () => root.unmount())
  root = createRoot(document.getElementById('test-root')!)
  currentView = { ...currentView, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-003'] }] }
  await render('quotations')
  await click(button('Vendors for 5069-001-001'))
  expect(offered().some((text) => text.includes('Job Shop'))).toBe(true)
})

it('keeps the details read-only while the row has unsaved sheet edits', async () => {
  currentView = { ...view, vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  await render('quotations')
  await tick('Vendors for 5069-001-001', ['Beacon'])
  await click(button('Open 5069-001-001 details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  expect(drawer.textContent).toContain('Save or discard this part\'s changes on the sheet first.')
  expect(button('Add off-system RFQ', drawer)).toBeUndefined()
})

it('records one off-system RFQ for several parts from the page menu', async () => {
  currentView = { ...view, lines: [line, { ...line, id: 'line-2', revision: 4, catalogId: 'catalog-2', part: { ...line.part, id: 'catalog-2', partNo: '5069-001-002', description: 'Fuse' } }, { ...line, id: 'line-3', poSentAt: '2026-11-20T00:00:00Z', part: { ...line.part, partNo: '5069-001-003' } }] }
  const requests = record()
  await render('quotations')
  await click(button('More for Get quotation', document.body))
  await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.startsWith('Record off-system RFQ for several parts')))
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-rfq-record-title"]')!
  expect(dialog.querySelectorAll('ul[aria-label="Parts for this RFQ"] li')).toHaveLength(2)
  await click(button('Record RFQ', dialog))
  expect(dialog.textContent).toContain('Choose the vendor, or New vendor.')
  expect(dialog.textContent).toContain('Choose at least one part.')
  const vendor = dialog.querySelector<HTMLSelectElement>('select')!
  await act(async () => { vendor.value = 'VEN-001'; vendor.dispatchEvent(new Event('change', { bubbles: true })) })
  await click(dialog.querySelector('label.ui-check input'))
  expect(dialog.textContent).toContain('Apex · ')
  await click(button('Record RFQ', dialog))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  expect(requests.find((request) => request.url.endsWith('/rfqs/record'))?.body).toEqual({ vendorCode: 'VEN-001', requestedDate: today, rows: [{ id: 'line-1', revision: 3 }, { id: 'line-2', revision: 4 }] })
  expect(requests.some((request) => request.url.endsWith('/mail/batch'))).toBe(false)
})

it('offers only priced RFQ vendors as winner, then asks for the delivery date', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z', 'VEN-002': '2026-11-18T09:00:00Z' }, quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '' }] }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  await render('quotations')
  await click(button('Winner for 5069-001-001'))
  const options = [...document.querySelectorAll('[role="option"]')]
  expect(options.map((option) => option.textContent)).toEqual(['No winner yet', 'Apex₹80'])
  await act(async () => (options[1] as HTMLElement).click())
  expect(input(document, 'Delivery date for 5069-001-001').value).toBe('')
  expect(document.body.textContent).toContain('Needed before the PO')
  expect(document.body.textContent).toContain('1 unsaved')
})

it('reviews STD PO recipients and parts before sending', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' }, chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '2026-12-10' }] }] }
  const calls: string[] = []
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    calls.push(url)
    if (url.endsWith('/mail/batch')) bodies.push(JSON.parse(String(options?.body)))
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url === '/api/std/mail/status' ? { mode: 'google', redirectTo: 'test@example.com' } : url.endsWith('/mail/batch') ? { results: [{ vendorCode: 'VEN-001', lineIds: ['line-1'], status: 'sent' }], mode: 'simulated' } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('orders')
  expect(document.querySelector('table[aria-label="STD Purchase orders sheet"]')?.textContent).toContain('2026-12-10')
  const rowSend = [...document.querySelectorAll<HTMLButtonElement>('table[aria-label="STD Purchase orders sheet"] tbody button')].find((button) => button.textContent?.includes('Send PO'))!
  await act(async () => rowSend.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  expect(dialog.textContent).toContain('apex@example.com')
  expect(dialog.textContent).toContain('every email goes to test@example.com')
  expect(dialog.textContent).toContain('5069-001-001')
  expect(dialog.textContent).toContain('Due 2026-12-10')
  expect(dialog.textContent).toContain('GST (18%)')
  expect(dialog.textContent).toContain('₹28.80')
  expect(calls.some((url) => url.endsWith('/mail/batch'))).toBe(false)
  const payment = dialog.querySelector<HTMLTextAreaElement>('#std-po-VEN-001-paymentTerms')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(payment, 'Net 30'); payment.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(dialog.textContent).toContain('Payment termsNet 30')
  const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Send POs'))!
  await act(async () => confirm.click())
  expect(calls.some((url) => url.endsWith('/mail/batch'))).toBe(true)
  expect(bodies[0]).toMatchObject({ poTermsByVendor: { 'VEN-001': { paymentTerms: 'Net 30' } } })
})

it('keeps PO terms and totals separate for each vendor in a combined review', async () => {
  currentView = { ...view, lines: [
    { ...line, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '10', expectedAt: '2026-12-10' }] },
    { ...line, id: 'line-2', catalogId: 'catalog-2', part: { ...line.part, id: 'catalog-2', partNo: '5069-001-002' }, sourcing: 'Direct', chosenVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '', expectedAt: '2026-12-10' }] },
  ], vendors: [...view.vendors, { code: 'VEN-002', name: 'Meridian', email: 'meridian@example.com', hardware: true }] }
  await render('orders')
  const send = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send all pending orders'))!
  await act(async () => send.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  const apex = dialog.querySelector('section[aria-label="Email to Apex"]')!
  const meridian = dialog.querySelector('section[aria-label="Email to Meridian"]')!
  expect(apex.textContent).toContain('Grand total₹23.60')
  expect(meridian.textContent).toContain('Quantities only · GST 18%')
  expect(meridian.textContent).not.toContain('Grand total')
  const warranty = dialog.querySelector<HTMLTextAreaElement>('#std-po-VEN-002-warranty')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(warranty, 'word '.repeat(51)); warranty.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(warranty.getAttribute('aria-invalid')).toBe('true')
  expect([...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send POs'))?.disabled).toBe(true)
})

it('prefills a failed PO retry with its saved vendor terms', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '2026-12-10' }] }], dispatches: [{ id: 'dispatch-1', lineId: 'line-1', lineIds: ['line-1'], kind: 'ORDER', vendorCode: 'VEN-001', status: 'failed', poNumber: 'PO-26-00001', poTerms: { warranty: '12 months' } }] }
  await render('orders')
  const retry = [...document.querySelectorAll<HTMLButtonElement>('section[aria-label="STD vendor email review"] button')].find((button) => button.textContent?.includes('Retry email'))!
  await act(async () => retry.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  expect(dialog.querySelector<HTMLTextAreaElement>('#std-po-VEN-001-warranty')?.value).toBe('12 months')
  expect(dialog.textContent).toContain('Warranty12 months')
})

it('reviews only unsent RFQ recipients before sending', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' } }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  await render('quotations')
  const send = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send all pending RFQs'))!
  await act(async () => send.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  expect(dialog.textContent).toContain('beacon@example.com')
  expect(dialog.textContent).not.toContain('apex@example.com')
  expect(dialog.textContent).toContain('Qty 2')
})

it('reviews and validates separate RFQ wording for each vendor', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'] }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/mail/batch')) bodies.push(JSON.parse(String(options?.body)))
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url === '/api/std/mail/status' ? { mode: 'preview' } : url.endsWith('/mail/batch') ? { results: [{ vendorCode: 'VEN-001', status: 'sent' }, { vendorCode: 'VEN-002', status: 'sent' }] } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('quotations')
  const send = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send all pending RFQs'))!
  await act(async () => send.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  const apex = dialog.querySelector('section[aria-label="Email to Apex"]')!
  const beacon = dialog.querySelector('section[aria-label="Email to Beacon"]')!
  expect(apex.querySelectorAll('textarea')).toHaveLength(7)
  expect(apex.querySelector('label[for="std-rfq-VEN-001-price"]')?.textContent).toContain('Price')
  const price = apex.querySelector<HTMLTextAreaElement>('#std-rfq-VEN-001-price')!
  const insurance = beacon.querySelector<HTMLTextAreaElement>('#std-rfq-VEN-002-insurance')!
  const type = async (field: HTMLTextAreaElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })) })
  await type(price, 'Quote per piece in INR')
  await type(insurance, 'word '.repeat(51))
  const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send RFQs'))!
  expect(insurance.getAttribute('aria-invalid')).toBe('true')
  expect(confirm.disabled).toBe(true)
  expect(bodies).toHaveLength(0)
  await type(insurance, 'Buyer arranged')
  expect(apex.textContent).toContain('PriceQuote per piece in INR')
  expect(beacon.textContent).toContain('InsuranceBuyer arranged')
  expect(confirm.disabled).toBe(false)
  await act(async () => confirm.click())
  expect(bodies[0]).toMatchObject({ rfqTermsByVendor: { 'VEN-001': { price: 'Quote per piece in INR' }, 'VEN-002': { insurance: 'Buyer arranged' } } })
})

it('prefills saved RFQ terms on a failed email retry', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'] }], dispatches: [{ id: 'dispatch-rfq', lineId: 'line-1', lineIds: ['line-1'], kind: 'RFQ', vendorCode: 'VEN-001', status: 'failed', rfqTerms: { validity: '30 days' } }] }
  await render('quotations')
  const retry = [...document.querySelectorAll<HTMLButtonElement>('section[aria-label="STD vendor email review"] button')].find((button) => button.textContent?.includes('Retry email'))!
  await act(async () => retry.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  expect(dialog.querySelector<HTMLTextAreaElement>('#std-rfq-VEN-001-validity')?.value).toBe('30 days')
  expect(dialog.textContent).toContain('Validity30 days')
})

it('directs a saved winner without a date back to quotations', async () => {
  currentOverview = { order: view.order, lines: [{ ...line, receipts: [], canAct: true, chosenVendorCode: 'VEN-001', vendorName: 'Apex', readyForPo: false }] }
  await render('main')
  const sheet = document.querySelector('table[aria-label="Purchase Major main sheet"]')!
  expect(sheet.textContent).toContain('Delivery date needed')
  expect(sheet.querySelector('a[href="/purchase/quotations"]')?.textContent).toBe('Add delivery date')
})

it('shows all routes in the Major main sheet while Minor and unassigned rows stay view only', async () => {
  currentOverview = { order: view.order, lines: [
    { ...line, canAct: true, chosenVendorCode: 'VEN-001', vendorName: 'Apex', poSentAt: '2026-11-20T00:00:00Z', expectedAt: '2026-11-24', receivedQty: 1, receipts: [{ quantity: 1, receivedAt: '2026-11-23T00:00:00Z' }] },
    { ...line, id: 'line-2', part: { ...line.part, partNo: '5069-001-002', description: 'Minor switch' }, purchaseRoute: 'minor', assigneeName: 'Minor Buyer', canAct: false, chosenVendorCode: undefined, receivedQty: 2, receipts: [{ quantity: 2, receivedAt: '2026-11-25T00:00:00Z' }] },
    { ...line, id: 'line-3', part: { ...line.part, partNo: '5069-001-003', description: 'Unrouted fuse' }, approvedAt: undefined, assigneeId: undefined, assigneeName: undefined, receipts: [], canAct: false },
  ] }
  await render('main')
  const sheet = document.querySelector('table[aria-label="Purchase Major main sheet"]')!
  expect(sheet).toBeTruthy()
  expect(sheet.querySelectorAll('tbody tr')).toHaveLength(3)
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toEqual(expect.arrayContaining(['Route', 'Vendor', 'Next step', 'Current status', 'Delivery due', 'Received on', 'Delay']))
  expect(sheet.textContent).toContain('Minor switch')
  expect(sheet.textContent).toContain('Unrouted fuse')
  expect(sheet.textContent).toContain('Apex')
  expect(sheet.textContent).toContain('2026-11-23')
  expect(sheet.querySelectorAll('tbody a[href="/purchase/receiving"]')).toHaveLength(1)
  expect(sheet.querySelectorAll('tbody tr')[1].querySelector('a')).toBeNull()
  expect(sheet.textContent).toContain('Purchase Minor')
  // Minor and unrouted rows stand only under All; the tabs follow Purchase Major's next step.
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['All3', 'To quote0', 'To order0', 'On order0', 'Delayed1', 'Received0'])
  await click([...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'On order0'))
  expect(sheet.querySelector('tbody')!.textContent).toBe('')
  await click([...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'All3'))
  await click(button('Open 5069-001-002 details'))
  expect(document.querySelector('[aria-label="5069-001-002 details"]')?.textContent).toContain('Next stepReceived by Minor')
  const search = document.querySelector<HTMLInputElement>('input[placeholder="Search part, vendor or Purchase Person"]')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Minor switch'); search.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(sheet.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(sheet.textContent).not.toContain('Unrouted fuse')
})

it('keeps the part, model and description in one Part column', async () => {
  const description = 'IV3 CAMERA COMMUNICATION CABLE [SAMPLE: VERIFY TYPE]'
  currentView = { ...view, lines: [{ ...line, part: { ...line.part, description, shortForm: 'K12' } }] }
  await render('quotations')
  const part = document.querySelector('tbody td.ui-part-col')!
  expect(part.querySelector('[data-export-part="Description"]')?.textContent).toBe(description)
  expect(part.querySelector('[data-export-part="Part no."]')?.textContent).toBe('5069-001-001')
  expect(part.querySelector('[data-export-part="Model no."]')?.textContent).toBe('R-100')
  expect(document.querySelector('thead th.ui-part-col')?.getAttribute('data-export-columns')).toBe('Part no.|Model no.|Description')
  expect(document.querySelector('tbody tr')?.textContent).toContain('K12')
})

it('keeps unsaved quotation cells when returning to the sheet, and saves them after a review', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' } }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  const requests = record()
  await render('quotations')
  await click(button('Vendors for 5069-001-001'))
  const apex = [...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('Apex'))!
  expect(apex.getAttribute('aria-disabled')).toBe('true')
  expect(apex.textContent).toContain('RFQ sent')
  await click(button('Cancel', document.body))
  await tick('Vendors for 5069-001-001', ['Beacon'])
  expect(document.body.textContent).toContain('1 unsaved')
  act(() => root.unmount())
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  await render('quotations')
  expect(button('Vendors for 5069-001-001').textContent).toContain('Apex, Beacon')
  await click(button('Save (1)', document.body))
  const review = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-quote-save-title"]')!
  expect(review.textContent).toContain('Apex, Beacon')
  await click(button('Save changes', review))
  expect(requests.find((request) => request.url.endsWith('/sourcing/batch'))?.body).toEqual({ rows: [{ id: 'line-1', revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [] }] })
})

it('shows direct ordering and delay on the PO sheet', async () => {
  await render('orders')
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect(sheet.textContent).toContain('Direct order')
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toContain('Delay days')
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toEqual(expect.arrayContaining(['Label No.', 'Make', 'Category']))
  expect(sheet.querySelector('thead th.ui-part-col')?.getAttribute('data-export-columns')).toBe('Part no.|Model no.|Description')
  // The lists carry the counts; a part without a winner waits under Not ready.
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['To send0', 'Not ready1', 'Ordered0', 'Received0', 'All1'])
  expect(button('Send all pending orders (0)').disabled).toBe(true)
  await click(button('More for Purchase orders', document.body))
  expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['This sheet as Excel', 'Add external vendor…'])
  expect(document.querySelector('[data-row-editor]')).toBeNull()
})

it('sorts receiving by category and keeps separate off-system POs with the same reference', async () => {
  const ordered = { ...line, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', poSentAt: '2026-11-18', poSource: 'manual' as const, poNumber: 'COUNTER-1', expectedAt: '2099-12-31' }
  currentView = { ...view, lines: [
    { ...ordered, id: 'line-1', manualPoId: 'first', part: { ...line.part, category: 'ELEC', partNo: '5069-001-001' } },
    { ...ordered, id: 'line-2', manualPoId: 'second', part: { ...line.part, category: 'MECH', partNo: '5069-001-002' } },
  ] }
  await render('receiving')
  const sheet = document.querySelector('table[aria-label="STD Receiving sheet"]')!
  await click(sheet.querySelector('thead button.ui-sort'))
  const groups = () => [...sheet.querySelectorAll('tr.ui-group-row')].map((row) => row.querySelector('strong')?.textContent)
  expect(groups()).toEqual(['MECH', 'COUNTER-1', 'ELEC', 'COUNTER-1'])
  await click(sheet.querySelector('tr.ui-group-row button'))
  expect(groups()).toEqual(['MECH', 'ELEC', 'COUNTER-1'])
})

it('records an arrival and a new due date through small windows', async () => {
  currentView = { ...view, lines: [{ ...line, revision: 5, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '2026-11-21' }], poNumber: 'PO-26-00001', poSentAt: '2026-11-18T09:00:00Z', expectedAt: '2026-11-21' }] }
  const requests = record()
  await render('receiving')
  const sheet = document.querySelector('table[aria-label="STD Receiving sheet"]')!
  expect(sheet.textContent).toContain('PO-26-00001')
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toContain('Delay days')
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Open1', 'Delayed1', 'Due in 3 days0', 'Received0', 'All1'])
  expect(sheet.querySelector('input')).toBeNull()

  await click(button('Record arrival for 5069-001-001'))
  const arrival = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-arrival-title"]')!
  const quantity = input(arrival, 'Receipt quantity for 5069-001-001')
  expect(quantity.value).toBe('2')
  await type(quantity, '3')
  await click(button('Record arrival', arrival))
  expect(arrival.textContent).toContain('Only 2 are still to come.')
  await type(quantity, '1')
  expect(arrival.textContent).toContain('1 of 2 received after this · 1 still to come')
  await click(button('Record arrival', arrival))
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  expect(requests.find((request) => request.url.endsWith('/lines/line-1/receipts'))?.body).toEqual({ revision: 5, quantity: 1, receivedAt: today, reason: '' })

  await click(button('Change due date for 5069-001-001'))
  const due = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-due-title"]')!
  await click(button('Save due date', due))
  expect(due.textContent).toContain('Choose the new due date.')
  expect(due.textContent).toContain('Reason is required.')
  await type(input(due, 'Revised due date for 5069-001-001'), '2026-11-26')
  expect(due.textContent).toContain('21 Nov → 26 Nov')
  expect(due.textContent).toContain('5 days later')
  const reason = due.querySelector<HTMLTextAreaElement>('textarea')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Vendor short of stock'); reason.dispatchEvent(new Event('input', { bubbles: true })) })
  await click(button('Save due date', due))
  expect(requests.find((request) => request.url.endsWith('/lines/line-1/expected'))?.body).toEqual({ revision: 5, revisedExpectedAt: '2026-11-26', reason: 'Vendor short of stock' })
})

it('keeps a delayed multi-part PO in one receiving group', async () => {
  const ordered = { ...line, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', poSentAt: '2026-11-18T09:00:00Z' }
  currentView = { ...view, lines: [
    { ...ordered, id: 'line-1', poNumber: 'PO-26-00002', expectedAt: '2026-11-17', part: { ...line.part, partNo: '5069-001-001' } },
    { ...ordered, id: 'line-2', poNumber: 'PO-26-00001', expectedAt: '2099-12-31', part: { ...line.part, partNo: '5069-001-002' } },
    { ...ordered, id: 'line-3', poNumber: 'PO-26-00002', expectedAt: '2099-12-31', part: { ...line.part, partNo: '5069-001-003' } },
  ] }
  await render('receiving')
  const groups = [...document.querySelectorAll('table[aria-label="STD Receiving sheet"] tr.ui-group-row')]
  expect(groups.map((group) => group.textContent)).toEqual([expect.stringContaining('PO-26-00002'), expect.stringContaining('PO-26-00001')])
  expect(groups[0].textContent).toContain('Delayed')
  expect([...document.querySelectorAll('table[aria-label="STD Receiving sheet"] tr[data-po]')].map((row) => row.getAttribute('data-po'))).toEqual(['PO-26-00002', 'PO-26-00002', 'PO-26-00001'])
})
