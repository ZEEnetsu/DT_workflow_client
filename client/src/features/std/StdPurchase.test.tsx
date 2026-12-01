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
const view: StdView = { order: { code: '5069', name: 'Press', status: 'Active', machineCount: 1 }, lines: [line], vendors: [{ code: 'VEN-001', name: 'Apex', email: 'apex@example.com' }], dispatches: [], events: [] }
let root: Root
let currentView: StdView
let currentOverview: StdMajorOverview

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  currentView = view
  currentOverview = { order: view.order, lines: [{ ...line, receipts: [], canAct: true }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/std/orders' ? { orders: [view.order] } : url.endsWith('/major-overview') ? currentOverview : currentView), { headers: { 'Content-Type': 'application/json' } })))
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

async function render(page: PurchasePage) {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdPurchase page={page} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

it('shows a separate quotation sheet with five vendor slots and no STD drawer', async () => {
  await render('quotations')
  const sheet = document.querySelector('section[aria-label="STD Get quotation sheet"]')!
  expect(sheet).toBeTruthy()
  expect(sheet.querySelectorAll('thead th').length).toBe(14)
  expect(sheet.querySelectorAll('thead th[class*="sticky"]').length).toBe(2)
  expect(sheet.textContent).toContain('Main relay')
  expect(document.querySelector('[data-row-editor]')).toBeNull()
  expect([...document.querySelectorAll('nav[aria-label="STD Purchase sheets"] a')].map((link) => link.textContent)).toEqual(['Main sheet', 'Get quotation', 'Purchase orders', 'Receiving'])
})

it('shows all routes in the Major main sheet while Minor and unassigned rows stay view only', async () => {
  currentOverview = { order: view.order, lines: [
    { ...line, canAct: true, chosenVendorCode: 'VEN-001', vendorName: 'Apex', poSentAt: '2026-11-20T00:00:00Z', expectedAt: '2026-11-24', receivedQty: 1, receipts: [{ quantity: 1, receivedAt: '2026-11-23T00:00:00Z' }] },
    { ...line, id: 'line-2', part: { ...line.part, partNo: '5069-001-002', description: 'Minor switch' }, purchaseRoute: 'minor', assigneeName: 'Minor Buyer', canAct: false, chosenVendorCode: undefined, receivedQty: 2, receipts: [{ quantity: 2, receivedAt: '2026-11-25T00:00:00Z' }] },
    { ...line, id: 'line-3', part: { ...line.part, partNo: '5069-001-003', description: 'Unrouted fuse' }, approvedAt: undefined, assigneeId: undefined, assigneeName: undefined, receipts: [], canAct: false },
  ] }
  await render('main')
  const sheet = document.querySelector('section[aria-label="Purchase Major main sheet"]')!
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
  const search = sheet.querySelector<HTMLInputElement>('input[placeholder="Search part, vendor or Purchase Person"]')!
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Minor switch'); search.dispatchEvent(new Event('input', { bubbles: true })) })
  expect(sheet.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(sheet.textContent).not.toContain('Unrouted fuse')
})

it('lets part numbers scroll away while keeping long descriptions inside pinned cells', async () => {
  const description = 'IV3 CAMERA COMMUNICATION CABLE [SAMPLE: VERIFY TYPE]'
  currentView = { ...view, lines: [{ ...line, part: { ...line.part, description } }] }
  await render('quotations')
  const cells = document.querySelectorAll('section[aria-label="STD Get quotation sheet"] tbody tr td')
  expect(cells[0].className.split(' ')).not.toContain('sticky')
  expect(cells[1].className).toContain('left-0')
  expect(cells[2].className).toContain('left-[180px]')
  const clipped = cells[2].querySelector(`[aria-label="${description}"]`)
  expect(clipped?.querySelector('[class*="text-ellipsis"]')?.textContent).toBe(description)
  expect(clipped?.querySelector('[data-export="skip"]')?.textContent).toBe(description)
  expect(cells[1].querySelector('[class*="max-[900px]:block"]')?.textContent).toContain(description)
})

it('keeps unsaved quotation cells when returning to the sheet', async () => {
  await render('quotations')
  const vendor = document.querySelector<HTMLSelectElement>('select[aria-label="Vendor 1 for 5069-001-001"]')!
  await act(async () => { vendor.value = 'VEN-001'; vendor.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(document.body.textContent).toContain('Save (1)')
  act(() => root.unmount())
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  await render('quotations')
  expect(document.querySelector<HTMLSelectElement>('select[aria-label="Vendor 1 for 5069-001-001"]')?.value).toBe('VEN-001')
})

it('shows direct ordering and delay on the PO sheet', async () => {
  await render('orders')
  const sheet = document.querySelector('section[aria-label="STD Purchase orders sheet"]')!
  expect(sheet.textContent).toContain('Direct order')
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toContain('Delay days')
  expect(document.querySelector('[data-row-editor]')).toBeNull()
})

it('shows receiving and revised date controls without a drawer', async () => {
  currentView = { ...view, lines: [{ ...line, revision: 5, sourcing: 'Direct', chosenVendorCode: 'VEN-001', quotes: [{ vendorCode: 'VEN-001', price: '', expectedAt: '2026-11-21' }], poNumber: 'PO-26-00001', poSentAt: '2026-11-18T09:00:00Z', expectedAt: '2026-11-21' }] }
  await render('receiving')
  const sheet = document.querySelector('section[aria-label="STD Receiving sheet"]')!
  expect(sheet.textContent).toContain('PO-26-00001')
  expect(sheet.querySelector('input[aria-label="Receipt quantity for 5069-001-001"]')).toBeTruthy()
  expect(sheet.querySelector('input[aria-label="Revised due date for 5069-001-001"]')).toBeTruthy()
  expect([...sheet.querySelectorAll('thead th')].map((head) => head.textContent)).toContain('Delay days')
  expect(document.querySelector('[data-row-editor]')).toBeNull()
})

it('keeps a delayed multi-part PO in one receiving group', async () => {
  const ordered = { ...line, sourcing: 'Direct' as const, chosenVendorCode: 'VEN-001', poSentAt: '2026-11-18T09:00:00Z' }
  currentView = { ...view, lines: [
    { ...ordered, id: 'line-1', poNumber: 'PO-26-00002', expectedAt: '2026-11-17', part: { ...line.part, partNo: '5069-001-001' } },
    { ...ordered, id: 'line-2', poNumber: 'PO-26-00001', expectedAt: '2099-12-31', part: { ...line.part, partNo: '5069-001-002' } },
    { ...ordered, id: 'line-3', poNumber: 'PO-26-00002', expectedAt: '2099-12-31', part: { ...line.part, partNo: '5069-001-003' } },
  ] }
  await render('receiving')
  const groups = [...document.querySelectorAll('section[aria-label="STD Receiving sheet"] tr[data-late]')]
  expect(groups.map((group) => group.textContent)).toEqual([expect.stringContaining('PO-26-00002'), expect.stringContaining('PO-26-00001')])
})
