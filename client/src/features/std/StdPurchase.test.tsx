// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { StdOrderProvider } from './StdOrderScope'
import { StdPurchase, type PurchasePage } from './StdPurchase'
import type { StdMajorOverview, StdView } from './std-api'
import { dayYearLabel } from '../../domain/days'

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
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const daysOn = (days: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const dialog = (id: string) => document.querySelector<HTMLDialogElement>(`dialog[aria-labelledby="${id}-title"]`)!
const typeArea = async (field: HTMLTextAreaElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })) })
/** Opens a checklist cell, ticks the named choices and applies them. */
async function tick(cell: string, names: string[]) {
  await click(button(cell))
  for (const name of names) await click([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes(name)))
  await click(button('Done', document.body))
}

it('shows one Vendors and one Quotes column, with the details beside the sheet', async () => {
  await render('quotations')
  const heads = [...document.querySelectorAll('thead th')].map((cell) => cell.textContent)
  expect(heads).toEqual(['Part', 'Stage', 'Winner', 'Lead time', 'Order now', 'Email', 'Sourcing', 'Vendors', 'Quotes', 'Order qty', 'Label No.', 'Make', 'Category', 'Assembly'])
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

it('puts the result first on Purchase orders and keeps plain values until a row is recorded off-system', async () => {
  await render('orders')
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toEqual(['', 'Part', 'Order status', 'Vendor', 'Unit price ₹', 'Lead time', 'Dispatch by', 'Arrival', 'Order', 'PO no.', 'Placed date', 'Delay days', 'Sourcing', 'Order qty', 'Label No.', 'Make', 'Category', 'Assembly'])
  expect(sheet.querySelector('tbody input:not([type="checkbox"])')).toBeNull()
  await click(button('Open 5069-001-001 details'))
  const panel = document.querySelector('[aria-label="5069-001-001 details"]')!
  expect(panel.textContent).toContain('Order qty2')
  expect(button('Record off-system PO', panel)).toBeTruthy()
})

it('records an off-system PO in its cells, as on Get quotation, and reviews it without sending email', async () => {
  const requests = record()
  await render('orders')
  await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Select PO 5069-001-001"]')!.click())
  await click([...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Record off-system PO (1)')))
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect(document.querySelector('dialog')).toBeNull()
  // The placed day starts today; the rest is asked in the cells, each problem under its cell.
  expect(input(sheet, 'Placed date for 5069-001-001').value).toBe(today())
  expect(sheet.textContent).toContain('Choose the vendor.')
  expect(sheet.textContent).toContain('Enter the unit price.')
  expect(sheet.textContent).toContain('Enter the dispatch days.')
  expect(document.body.textContent).toContain('1 to fix')
  expect(button('Save (1)', document.body).disabled).toBe(true)
  await click(button('Vendor for 5069-001-001'))
  await click([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('Apex')))
  await type(input(sheet, 'Unit price for 5069-001-001'), 'abc')
  expect(input(sheet, 'Unit price for 5069-001-001').value).toBe('')
  await type(input(sheet, 'Unit price for 5069-001-001'), '80')
  await type(input(sheet, 'Dispatch days for 5069-001-001'), '3')
  await type(input(sheet, 'Transit days for 5069-001-001'), '4')
  expect(sheet.textContent).toContain('7 days after the PO')
  // The dates follow from the placed day: dispatch after 3 days, arrival after 4 more.
  expect(sheet.textContent).toContain(daysOn(3))
  expect(sheet.textContent).toContain(daysOn(7))
  expect(sheet.querySelector('[role="alert"]')).toBeNull()
  expect(document.body.textContent).not.toContain('to fix')
  await click(button('Save (1)', document.body))
  const review = dialog('std-offline-po-review')
  expect(review.textContent).toContain('No email is sent')
  expect(review.textContent).toContain('New record')
  expect(review.textContent).toContain('₹80')
  await click(button('Save records', review))
  expect(requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body).toEqual({ rows: [{ id: 'line-1', revision: 3, vendorCode: 'VEN-001', vendorName: 'Apex', placedDate: today(), dispatchDays: 3, transitDays: 4, price: '80', reference: '' }], reason: '' })
  expect(requests.some((request) => request.url.endsWith('/mail/batch'))).toBe(false)
})

it('takes a typed vendor name for this order only when a double-click starts the record', async () => {
  const requests = record()
  await render('orders')
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  const vendorCell = sheet.querySelectorAll('tbody tr')[0].querySelectorAll('td')[3]
  await act(async () => vendorCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  await click(button('Vendor for 5069-001-001'))
  await type(input(document.body, 'Search vendor for 5069-001-001'), 'Local counter supplier')
  await click([...document.querySelectorAll<HTMLButtonElement>('.ui-pop-foot button')].find((item) => item.textContent?.includes('Use “Local counter supplier”')))
  expect(sheet.textContent).toContain('New · this order only')
  await type(input(sheet, 'Unit price for 5069-001-001'), '125.50')
  await type(input(sheet, 'Dispatch days for 5069-001-001'), '7')
  await type(input(sheet, 'PO reference for 5069-001-001'), 'COUNTER-7')
  await click(button('Save (1)', document.body))
  await click(button('Save records', dialog('std-offline-po-review')))
  expect(requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body).toMatchObject({ rows: [{ vendorName: 'Local counter supplier', price: '125.50', placedDate: today(), dispatchDays: 7, reference: 'COUNTER-7' }] })
  expect((requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body as { rows: Record<string, unknown>[] }).rows[0]).not.toHaveProperty('vendorCode')
  expect(requests.some((request) => request.url.endsWith('/external-vendors') || request.url.endsWith('/mail/batch'))).toBe(false)
})

it('names a correction of a received off-system PO "Edit off-system PO", and asks a reason when its arrival moves', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '', dispatchDays: 1, transitDays: 2 }], poSentAt: '2026-11-18T09:00:00Z', poSource: 'manual', manualPoId: 'po-1', poNumber: 'COUNTER-1', dispatchDueAt: '2026-11-19', transitDays: 2, expectedAt: '2026-11-21', receivedQty: 2, receipts: [{ id: 'r1', quantity: 2, receivedAt: '2026-11-20T09:00:00Z', actor: 'Buyer One' }] }] }
  const requests = record()
  await render('orders')
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect(sheet.textContent).not.toContain('Correct record')
  expect(sheet.querySelector('tbody input:not([type="checkbox"])')).toBeNull()
  await click(button('Edit off-system PO', sheet))
  expect(input(sheet, 'Unit price for 5069-001-001').value).toBe('80')
  expect(input(sheet, 'Dispatch days for 5069-001-001').value).toBe('1')
  expect(input(sheet, 'Transit days for 5069-001-001').value).toBe('2')
  await type(input(sheet, 'Transit days for 5069-001-001'), '0')
  expect(sheet.textContent).toContain('2026-11-19')
  await click(button('Save (1)', document.body))
  const review = dialog('std-offline-po-review')
  expect(review.textContent).toContain('Correction')
  expect(review.textContent).toContain('3 days (1 dispatch + 2 transit)')
  expect(review.textContent).toContain('1 day (1 dispatch + 0 transit)')
  expect(review.textContent).toContain('21 Nov')
  await click(button('Save records', review))
  expect(review.textContent).toContain('Write why the arrival date changes.')
  await typeArea(review.querySelector('textarea')!, 'Vendor confirmed the earlier day')
  await click(button('Save records', review))
  expect(requests.find((request) => request.url.endsWith('/off-system/pos/save'))?.body).toMatchObject({ rows: [{ dispatchDays: 1, transitDays: 0, reference: 'COUNTER-1', price: '80' }], reason: 'Vendor confirmed the earlier day' })
})

it('notes an off-system RFQ in the part details and saves it with the sheet\'s one Save', async () => {
  const requests = record()
  await render('quotations')
  await click(button('Open 5069-001-001 details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  expect(button('Save quotations', drawer)).toBeUndefined()
  await click(button('Add off-system RFQ', drawer))
  expect(input(drawer, 'Request date from off-system vendor 1').value).toBe(today())
  expect(drawer.textContent).toContain('Enter the vendor name.')
  expect(document.body.textContent).toContain('1 to fix')
  await type(input(drawer, 'Vendor of new off-system RFQ 1'), 'Walk-in supplier')
  await type(input(drawer, 'Unit price from Walk-in supplier'), '80.5.1')
  expect(drawer.textContent).toContain('Enter the unit price as a number')
  await type(input(drawer, 'Unit price from Walk-in supplier'), '80')
  await type(input(drawer, 'Dispatch days from Walk-in supplier'), '3')
  await type(input(drawer, 'Transit days from Walk-in supplier'), '4')
  expect(drawer.textContent).toContain('Arrives 7 days after the PO')
  expect(drawer.querySelector('[aria-label="Unsaved changes to this part"]')?.textContent).toContain('Walk-in supplier · New off-system RFQ')
  expect(drawer.textContent).toContain('Save at the foot of the sheet')
  await click(button('Save (1)', document.body))
  const review = dialog('std-quote-save')
  expect(review.textContent).toContain('Walk-in supplier · New off-system RFQ')
  await click(button('Save changes', review))
  expect(requests.some((request) => request.url.endsWith('/lines/line-1/quotations'))).toBe(false)
  const saved = requests.find((request) => request.url.endsWith('/sourcing/batch'))
  expect(saved?.method).toBe('PUT')
  expect(saved?.body).toEqual({ rows: [{ id: 'line-1', revision: 3, sourcing: 'RFQ', rfqVendorCodes: [], quotes: [], offSystem: [{ name: 'Walk-in supplier', requestedDate: today(), price: '80', dispatchDays: 3, transitDays: 4 }] }], reason: '' })
  expect(requests.some((request) => request.url.endsWith('/mail/batch'))).toBe(false)
})

it('notes an emailed vendor\'s price in the details, not before its RFQ, and saves it with the sheet', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' }, quotes: [] }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  const requests = record()
  await render('quotations')
  await click(button('Quotes for 5069-001-001: 0 of 2 priced. Open the part\'s details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  expect(input(drawer, 'Unit price from Beacon').disabled).toBe(true)
  expect(drawer.textContent).toContain('Send the RFQ first')
  await type(input(drawer, 'Unit price from Apex'), '120.50')
  expect(document.body.textContent).toContain('1 unsaved')
  // The price noted in the details makes Apex a winner before anything is saved.
  await click(button('Winner for 5069-001-001'))
  expect([...document.querySelectorAll('[role="option"]')].map((option) => option.textContent)).toContain('Apex₹120.50')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await click(button('Save (1)', document.body))
  await click(button('Save changes', dialog('std-quote-save')))
  expect(requests.find((request) => request.url.endsWith('/sourcing/batch'))?.body).toEqual({ rows: [{ id: 'line-1', revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [{ vendorCode: 'VEN-001', price: '120.50', expectedAt: '' }] }], reason: '' })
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

it('shows the sheet\'s unsaved edits in the details, which keep editing the same part', async () => {
  currentView = { ...view, vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  await render('quotations')
  await tick('Vendors for 5069-001-001', ['Beacon'])
  await click(button('Open 5069-001-001 details'))
  const drawer = document.querySelector<HTMLElement>('[data-row-editor]')!
  expect(drawer.textContent).not.toContain('Save or discard this part\'s changes on the sheet first.')
  expect(drawer.querySelector('[aria-label="Unsaved changes to this part"]')?.textContent).toContain('Beacon')
  expect(button('Add off-system RFQ', drawer)).toBeTruthy()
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

it('offers only priced RFQ vendors as winner, then asks for its lead time with the profile transit', async () => {
  const requests = record()
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z', 'VEN-002': '2026-11-18T09:00:00Z' }, quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '' }] }], vendors: [{ ...view.vendors[0], transitDays: 4 }, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  await render('quotations')
  await click(button('Winner for 5069-001-001'))
  const options = [...document.querySelectorAll('[role="option"]')]
  expect(options.map((option) => option.textContent)).toEqual(['No winner yet', 'Apex₹80'])
  await act(async () => (options[1] as HTMLElement).click())
  expect(input(document, 'Dispatch days for 5069-001-001').value).toBe('')
  expect(input(document, 'Transit days for 5069-001-001').disabled).toBe(true)
  expect(document.body.textContent).toContain('Needed before the PO')
  expect(document.body.textContent).toContain('1 unsaved')
  // The vendor said 4 days to dispatch; its profile adds 4 days of transit.
  await type(input(document, 'Dispatch days for 5069-001-001'), '4')
  expect(input(document, 'Transit days for 5069-001-001').value).toBe('4')
  expect(document.body.textContent).toContain('8 days after the PO')
  await type(input(document, 'Transit days for 5069-001-001'), '95')
  expect(document.body.textContent).toContain('Transit days can be at most 90.')
  await type(input(document, 'Transit days for 5069-001-001'), '3')
  await click(button('Save (1)', document.body))
  const review = dialog('std-quote-save')
  expect(review.textContent).toContain('Apex · Lead time')
  expect(review.textContent).toContain('7 days (4 dispatch + 3 transit)')
  await click(button('Save changes', review))
  expect(requests.find((request) => request.url.endsWith('/sourcing/batch'))?.body).toMatchObject({ rows: [{ chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '', dispatchDays: 4, transitDays: 3 }] }] })
})

it('reviews STD PO recipients and parts before sending', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], rfqSentTo: { 'VEN-001': '2026-11-18T09:00:00Z' }, chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '80', expectedAt: '', dispatchDays: 3, transitDays: 4 }] }] }
  const calls: string[] = []
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    calls.push(url)
    if (url.endsWith('/mail/batch')) bodies.push(JSON.parse(String(options?.body)))
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url === '/api/std/mail/status' ? { mode: 'google', redirectTo: 'test@example.com' } : url.endsWith('/mail/batch') ? { results: [{ vendorCode: 'VEN-001', lineIds: ['line-1'], status: 'sent' }], mode: 'simulated' } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('orders')
  expect(document.querySelector('table[aria-label="STD Purchase orders sheet"]')?.textContent).toContain('7 days3 dispatch + 4 transit')
  const rowSend = [...document.querySelectorAll<HTMLButtonElement>('table[aria-label="STD Purchase orders sheet"] tbody button')].find((button) => button.textContent?.includes('Send PO'))!
  await act(async () => rowSend.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  expect(dialog.textContent).toContain('apex@example.com')
  expect(dialog.textContent).toContain('every email goes to test@example.com')
  expect(dialog.textContent).toContain('5069-001-001')
  // Sent today: the vendor dispatches in 3 days, and with our 4 days of transit it arrives in 7.
  expect(dialog.textContent).toContain(`Dispatch by ${dayYearLabel(daysOn(3))} · arrives ${dayYearLabel(daysOn(7))}`)
  expect(dialog.querySelector('input[aria-label="Unit price for 5069-001-001"]')).toBeNull()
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
    { ...line, id: 'line-2', catalogId: 'catalog-2', part: { ...line.part, id: 'catalog-2', partNo: '5069-001-002' }, sourcing: 'Direct', chosenVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '20', expectedAt: '2026-12-10' }] },
  ], vendors: [...view.vendors, { code: 'VEN-002', name: 'Meridian', email: 'meridian@example.com', hardware: true }] }
  await render('orders')
  const send = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Send all pending orders'))!
  await act(async () => send.click())
  const dialog = document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="std-mail-review-title"]')!
  const apex = dialog.querySelector('section[aria-label="Email to Apex"]')!
  const meridian = dialog.querySelector('section[aria-label="Email to Meridian"]')!
  expect(apex.textContent).toContain('Grand total₹23.60')
  expect(meridian.textContent).toContain('Grand total₹47.20')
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

it('asks only optional remarks for each vendor\'s RFQ email', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'] }], vendors: [...view.vendors, { code: 'VEN-002', name: 'Beacon', email: 'beacon@example.com', hardware: true }] }
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/mail/batch')) bodies.push(JSON.parse(String(options?.body)))
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url === '/api/std/mail/status' ? { mode: 'preview' } : url.endsWith('/mail/batch') ? { results: [{ vendorCode: 'VEN-001', status: 'sent' }, { vendorCode: 'VEN-002', status: 'sent' }] } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('quotations')
  await click([...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Send all pending RFQs')))
  const review = dialog('std-mail-review')
  const apex = review.querySelector('section[aria-label="Email to Apex"]')!
  const beacon = review.querySelector('section[aria-label="Email to Beacon"]')!
  // One box per vendor, in place of the RFQ terms.
  expect(apex.querySelectorAll('textarea')).toHaveLength(1)
  expect(review.textContent).not.toContain('Packing and Forwarding')
  expect(apex.textContent).toContain('Remarks in the email')
  expect(apex.textContent).toContain('Optional · 0 / 500')
  const remarks = apex.querySelector<HTMLTextAreaElement>('#std-rfq-VEN-001-remarks')!
  expect(remarks.maxLength).toBe(500)
  await typeArea(remarks, '  Quote per piece in INR  ')
  expect(apex.textContent).toContain('Optional · 26 / 500')
  expect(beacon.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('')
  await click([...review.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Send RFQs')))
  expect(bodies[0]).toMatchObject({ rfqTermsByVendor: { 'VEN-001': { remarks: 'Quote per piece in INR' }, 'VEN-002': {} } })
})

it('prefills a failed RFQ retry with its remarks', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'] }], dispatches: [{ id: 'dispatch-rfq', lineId: 'line-1', lineIds: ['line-1'], kind: 'RFQ', vendorCode: 'VEN-001', status: 'failed', rfqTerms: { remarks: 'Quote within 3 days' } }] }
  await render('quotations')
  const retry = [...document.querySelectorAll<HTMLButtonElement>('section[aria-label="STD vendor email review"] button')].find((item) => item.textContent?.includes('Retry email'))!
  await act(async () => retry.click())
  expect(dialog('std-mail-review').querySelector<HTMLTextAreaElement>('#std-rfq-VEN-001-remarks')?.value).toBe('Quote within 3 days')
})

it('sends no PO without a recorded unit price: the review points to Get quotation', async () => {
  currentView = { ...view, lines: [{ ...line, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '2026-12-10T00:00:00Z' }] }] }
  const requests: { url: string; method?: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    requests.push({ url, method: options?.method, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    const value = url === '/api/std/orders' ? { orders: [view.order] } : url === '/api/std/mail/status' ? { mode: 'preview' } : url.endsWith('/mail/batch') ? { results: [{ vendorCode: 'VEN-001', status: 'sent' }] } : options?.method ? { updated: 1 } : currentView
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
  }))
  await render('orders')
  // The row waits for its price on Get quotation; no Send PO is offered.
  const sheet = document.querySelector('table[aria-label="STD Purchase orders sheet"]')!
  expect(sheet.querySelector('tbody')!.textContent).toContain('Add unit price on Get quotation')
  expect([...sheet.querySelectorAll<HTMLButtonElement>('tbody button')].some((item) => item.textContent?.includes('Send PO'))).toBe(false)
  // A review opened for it anyway (e.g. from a failed email's retry) refuses too, and takes no price.
  await click(button('Send all pending orders (0)'))
  expect(document.querySelector('dialog[aria-labelledby="std-mail-review-title"]')).toBeNull()
  act(() => root.unmount())
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  currentView = { ...currentView, dispatches: [{ id: 'mail-1', lineId: 'line-1', lineIds: ['line-1'], kind: 'ORDER', vendorCode: 'VEN-001', status: 'failed' }] }
  await render('orders')
  await click(button('Retry email'))
  const review = dialog('std-mail-review')
  expect(review.querySelector('input[aria-label="Unit price for 5069-001-001"]')).toBeNull()
  expect(review.textContent).toContain('No price')
  expect(review.textContent).toContain('Every PO needs a unit price. Record it on Get quotation, then send.')
  const send = [...review.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Send POs'))!
  expect(send.disabled).toBe(true)
  await click(send)
  expect(requests.some((request) => request.method)).toBe(false)
})

it('directs a saved winner without a lead time back to quotations', async () => {
  currentOverview = { order: view.order, lines: [{ ...line, receipts: [], canAct: true, chosenVendorCode: 'VEN-001', vendorName: 'Apex', readyForPo: false, needs: 'lead' }] }
  await render('main')
  const sheet = document.querySelector('table[aria-label="Purchase Major main sheet"]')!
  expect(sheet.textContent).toContain('Lead time needed')
  expect(sheet.querySelector('a[href="/purchase/quotations"]')?.textContent).toBe('Add lead time')
})

it('directs a dated winner without its unit price back to quotations', async () => {
  currentOverview = { order: view.order, lines: [{ ...line, receipts: [], canAct: true, chosenVendorCode: 'VEN-001', vendorName: 'Apex', readyForPo: false, needs: 'price' }] }
  await render('main')
  const sheet = document.querySelector('table[aria-label="Purchase Major main sheet"]')!
  expect(sheet.textContent).toContain('Unit price needed')
  expect(sheet.textContent).not.toContain('Ready for PO')
  expect(sheet.querySelector('a[href="/purchase/quotations"]')?.textContent).toBe('Add unit price')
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
  const search = document.querySelector<HTMLInputElement>('input[placeholder="Search model no., part, vendor or Purchase Person"]')!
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
  expect(requests.find((request) => request.url.endsWith('/sourcing/batch'))?.body).toEqual({ rows: [{ id: 'line-1', revision: 3, sourcing: 'RFQ', rfqVendorCodes: ['VEN-001', 'VEN-002'], quotes: [] }], reason: '' })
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

it('sorts receiving by category in one flat list and keeps separate off-system POs with the same reference', async () => {
  const ordered = { ...line, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', poSentAt: '2026-11-18', poSource: 'manual' as const, poNumber: 'COUNTER-1', expectedAt: '2099-12-31' }
  currentView = { ...view, lines: [
    { ...ordered, id: 'line-1', manualPoId: 'first', part: { ...line.part, category: 'ELEC', partNo: '5069-001-001' } },
    { ...ordered, id: 'line-2', manualPoId: 'second', part: { ...line.part, category: 'MECH', partNo: '5069-001-002' } },
  ] }
  await render('receiving')
  const sheet = document.querySelector('table[aria-label="STD Receiving sheet"]')!
  const groups = () => [...sheet.querySelectorAll('tr.ui-group-row')].map((row) => row.querySelector('strong')?.textContent)
  const parts = () => [...sheet.querySelectorAll('tbody tr[data-po]')].map((row) => row.textContent?.match(/5069-001-00\d/)?.[0])
  // Two off-system POs that share a reference stay two groups.
  expect(groups()).toEqual(['COUNTER-1', 'COUNTER-1'])
  await click([...sheet.querySelectorAll('thead button.ui-sort')].find((item) => item.textContent === 'Category'))
  // Sorted, the PO groups give way to one list, and each row names its PO and vendor.
  expect(groups()).toEqual([])
  expect(parts()).toEqual(['5069-001-002', '5069-001-001'])
  expect([...sheet.querySelectorAll('tbody tr[data-po]')].every((row) => row.textContent?.includes('COUNTER-1 ·'))).toBe(true)
  await click([...sheet.querySelectorAll('thead button.ui-sort')].find((item) => item.textContent?.startsWith('Category')))
  expect(parts()).toEqual(['5069-001-001', '5069-001-002'])
  await click([...sheet.querySelectorAll('thead button.ui-sort')].find((item) => item.textContent?.startsWith('Category')))
  expect(groups()).toEqual(['COUNTER-1', 'COUNTER-1'])
})

it('records an arrival in its window, and new due dates in their cells with one reason', async () => {
  currentView = { ...view, lines: [{ ...line, revision: 5, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '2026-11-21' }], poNumber: 'PO-26-00001', poSentAt: '2026-11-18T09:00:00Z', expectedAt: '2026-11-21' }] }
  const requests = record()
  await render('receiving')
  const sheet = document.querySelector('table[aria-label="STD Receiving sheet"]')!
  expect(sheet.textContent).toContain('PO-26-00001')
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toEqual(['Part', 'Status', 'Vendor dispatch', 'Dispatched qty', 'Dispatch', 'Expected date', 'Revised date', 'Delay days', 'Received qty', 'Received date', 'Arrival', 'Order date', 'Order qty', 'Category', 'Assembly'])
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Open1', 'Dispatch overdue0', 'In transit0', 'Delayed1', 'Due in 3 days0', 'Received0', 'All1'])
  expect(sheet.textContent).toContain('0 of 2')
  expect(button('Change due date for 5069-001-001')).toBeUndefined()

  await click(button('Record arrival for 5069-001-001'))
  const arrival = dialog('std-arrival')
  const quantity = input(arrival, 'Receipt quantity for 5069-001-001')
  expect(quantity.value).toBe('2')
  await type(quantity, '3')
  await click(button('Record arrival', arrival))
  expect(arrival.textContent).toContain('Only 2 are still to come.')
  await type(quantity, '1')
  expect(arrival.textContent).toContain('1 of 2 received after this · 1 still to come')
  await click(button('Record arrival', arrival))
  expect(requests.find((request) => request.url.endsWith('/lines/line-1/receipts'))?.body).toEqual({ revision: 5, quantity: 1, receivedAt: today(), reason: '' })

  await type(input(sheet, 'Revised date for 5069-001-001'), '2026-11-26')
  expect(sheet.textContent).toContain('5 days later')
  expect(document.body.textContent).toContain('1 unsaved')
  await click(button('Save (1)', document.body))
  const review = dialog('std-due-review')
  expect(review.textContent).toContain('21 Nov 2026')
  expect(review.textContent).toContain('26 Nov 2026')
  expect(review.textContent).toContain('5 days later')
  await click(button('Save due dates', review))
  expect(review.textContent).toContain('Reason is required.')
  expect(requests.some((request) => request.url.endsWith('/expected/batch'))).toBe(false)
  await typeArea(review.querySelector('textarea')!, 'Vendor short of stock')
  await click(button('Save due dates', review))
  expect(requests.find((request) => request.url.endsWith('/orders/5069/expected/batch'))?.body).toEqual({ rows: [{ id: 'line-1', revision: 5, revisedExpectedAt: '2026-11-26' }], reason: 'Vendor short of stock' })
  expect(requests.some((request) => request.url.endsWith('/lines/line-1/expected'))).toBe(false)
})

it('flags a dispatch day gone by, marks dispatches qty-wise with a reference, and takes one back with a reason', async () => {
  const ordered = { ...line, revision: 6, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '50', expectedAt: '', dispatchDays: 1, transitDays: 2 }], poNumber: 'PO-26-00002', poSentAt: '2026-11-18T09:00:00Z', dispatchDueAt: '2026-11-19', transitDays: 2, expectedAt: '2026-11-21' }
  currentView = { ...view, lines: [ordered] }
  const requests = record()
  await render('receiving')
  const sheet = document.querySelector('table[aria-label="STD Receiving sheet"]')!
  expect(sheet.textContent).toContain('2026-11-19')
  expect(sheet.textContent).toContain('Dispatch overdue')
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toContain('Dispatch overdue1')

  await click(button('Mark dispatched for 5069-001-001'))
  const window = dialog('std-dispatch')
  const quantity = input(window, 'Dispatched quantity for 5069-001-001')
  expect(quantity.value).toBe('2')
  expect(input(window, 'Dispatch date for 5069-001-001').value).toBe(today())
  expect(window.textContent).toContain(`expected here ${dayYearLabel(daysOn(2))}`)
  await type(quantity, '3')
  await type(input(window, 'Dispatch date for 5069-001-001'), '2026-11-17')
  await click(button('Mark dispatched', window))
  expect(window.textContent).toContain('Only 2 more can be marked dispatched.')
  expect(window.textContent).toContain('a dispatch cannot be before it')
  await type(quantity, '1')
  await type(input(window, 'Dispatch date for 5069-001-001'), '2026-11-20')
  await type(input(window, 'Dispatch reference for 5069-001-001'), 'LR 45821')
  expect(window.textContent).toContain('1 of 2 dispatched after this')
  expect(window.textContent).toContain('expected here 22 Nov 2026')
  await click(button('Mark dispatched', window))
  expect(requests.find((request) => request.url.endsWith('/lines/line-1/shipments'))?.body).toEqual({ revision: 6, quantity: 1, dispatchedAt: '2026-11-20', reference: 'LR 45821' })

  // On the road: the sheet says so, and the details list the entry with its expected day.
  act(() => root.unmount())
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  currentView = { ...view, lines: [{ ...ordered, revision: 7, shipments: [{ id: 'ship-1', quantity: 1, dispatchedAt: '2026-11-20', reference: 'LR 45821', actor: 'Buyer One', at: '2026-11-20T10:00:00Z' }] }] }
  await render('receiving')
  expect(document.querySelector('table[aria-label="STD Receiving sheet"]')!.textContent).toContain('In transit')
  await click(button('Open 5069-001-001 details'))
  const panel = document.querySelector('[aria-label="5069-001-001 details"]')!
  expect(panel.textContent).toContain('Dispatched 20 Nov · expected 22 Nov · LR 45821 · Buyer One')
  await click(button('Remove dispatch of 1 on 20 Nov', panel))
  const remove = dialog('std-unmark-dispatch')
  await click(button('Remove entry', remove))
  expect(remove.textContent).toContain('Reason is required.')
  await typeArea(remove.querySelector('textarea')!, 'Noted on the wrong part')
  await click(button('Remove entry', remove))
  const removal = requests.find((request) => request.url.endsWith('/lines/line-1/shipments/ship-1'))
  expect(removal?.method).toBe('DELETE')
  expect(removal?.body).toEqual({ revision: 7, reason: 'Noted on the wrong part' })
})

it('names every part by its Model no. on every sheet, in Model no. order, keeping the Excel columns', async () => {
  currentView = { ...view, lines: [
    { ...line, part: { ...line.part, modelNo: 'R-200', shortForm: 'K12' } },
    { ...line, id: 'line-2', catalogId: 'catalog-2', part: { ...line.part, id: 'catalog-2', partNo: '5069-001-002', description: 'Fuse', modelNo: '' } },
    { ...line, id: 'line-3', catalogId: 'catalog-3', part: { ...line.part, id: 'catalog-3', partNo: '5069-001-003', description: 'Relay base', modelNo: 'R-100' } },
  ] }
  await render('quotations')
  const firsts = () => [...document.querySelectorAll('tbody td.ui-part-col button')].map((item) => item.textContent)
  // Model no. A–Z, a part without one last and named by its description.
  expect(firsts()).toEqual(['R-100', 'R-200', 'Fuse'])
  expect(document.querySelector('tbody td.ui-part-col small')?.textContent).toBe('Relay base · 5069-001-003')
  expect(button('Part column: choose what shows first', document.body)).toBeUndefined()
  // The Part heading sorts by Model no.: a second press turns the order round.
  const head = [...document.querySelectorAll('thead button.ui-sort')].find((item) => item.textContent?.startsWith('Part'))!
  await click(head); await click(head)
  expect(firsts()).toEqual(['R-200', 'R-100', 'Fuse'])
  const cell = document.querySelector('tbody td.ui-part-col')!
  expect(cell.querySelector('[data-export-part="Description"]')?.textContent).toBe('Main relay')
  expect(cell.querySelector('[data-export-part="Part no."]')?.textContent).toBe('5069-001-001')
  expect(cell.querySelector('[data-export-part="Model no."]')?.textContent).toBe('R-200')
  expect(document.querySelector('thead th.ui-part-col')?.getAttribute('data-export-columns')).toBe('Part no.|Model no.|Description')
  act(() => root.unmount())
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  await render('orders')
  expect(firsts()).toEqual(['R-100', 'R-200', 'Fuse'])
  await click(button('Open 5069-001-001 details'))
  expect(document.querySelector('[aria-label="5069-001-001 details"] h2')?.textContent).toBe('R-200')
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
