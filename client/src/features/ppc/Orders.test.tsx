// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderPage } from './Orders'
import { DemoProvider } from '../../state/store'
import { AuthProvider } from '../../state/auth'
import { createSeedState } from '../../data/demo'
import type { AppState } from '../../domain/types'

// Seed: mfg-03 has vendors but no RFQ, mfg-04 has RFQs out without a winner, mfg-05 has a winning quotation.
const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'quotations:write', 'orders:send'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })

const row = (partNo: string) => [...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(partNo))!
const button = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim().startsWith(label) || item.getAttribute('aria-label') === label)
const setValue = async (control: HTMLInputElement | HTMLSelectElement, value: string) => {
  await act(async () => {
    if (control instanceof HTMLSelectElement) { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) }
    else { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true })) }
  })
}

async function render(change: (state: AppState) => AppState = (state) => state) {
  const seed = change(createSeedState())
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/mail/status') return response({ mode: 'preview', redirectTo: null })
    if (url === '/api/parts/batch') return response({ parts: JSON.parse(String(init!.body)).parts, events: [] })
    if (url === '/api/mail/order/batch') return response({ requestId: 'r', mode: 'preview', results: [], skippedPartIds: [], skippedParts: [] })
    return response(seed)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={seed} initialReady><OrderPage /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}

describe('Order page', () => {
  it('lists every vendor part with how it is ordered and what can be done next', async () => {
    await render()
    expect(host.textContent).toContain('Purchase orders')
    // A chosen quotation is sent as before; parts without one can be ordered directly.
    expect(row('5069-003-002').textContent).toContain('Ready to order')
    expect(button('Send order for 5069-003-002', row('5069-003-002'))).toBeDefined()
    expect(row('5069-003-002').querySelector('input[type=checkbox]')).toBeNull()
    expect(row('5069-002-002').textContent).toContain('Quotation in progress')
    expect(row('5069-002-002').textContent).toContain('Not ordered')
    expect(button('Direct order for 5069-002-002', row('5069-002-002'))).toBeDefined()
    expect(row('5069-003-001').querySelector('input[type=checkbox]')).not.toBeNull()
    expect(button('Direct order')!.disabled).toBe(true)
  })

  it('orders ticked parts directly from one vendor: saves them as direct orders, then sends one PO batch for just those parts', async () => {
    const fetcher = await render()
    for (const partNo of ['5069-003-001', '5069-002-002']) await act(async () => row(partNo).querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
    expect(button('Direct order (2)')!.disabled).toBe(false)
    await act(async () => button('Direct order (2)')!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    expect(dialog.textContent).toContain('Direct order · 2 parts')
    await setValue(dialog.querySelector('select')!, 'VEN-006')
    // The chosen vendor's details open on top, and closing them keeps the order dialog.
    await act(async () => button('View details', dialog)!.click())
    const vendorDetails = host.querySelector('dialog[aria-labelledby="vendor-details-VEN-006"]')!
    expect(vendorDetails.textContent).toContain('Sheet metal')
    await act(async () => vendorDetails.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(host.querySelector('dialog[aria-labelledby="vendor-details-VEN-006"]')).toBeNull()
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).not.toBeNull()
    await setValue(dialog.querySelector('input[type=date]')!, '2026-11-20')
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')

    // A missing price is reported in the dialog and nothing is saved.
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(dialog.querySelector('[role=alert]')?.textContent).toBe('Enter the unit price for 5069-002-002.')
    expect(fetcher.mock.calls.some(([url]) => url === '/api/parts/batch')).toBe(false)

    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-002-002"]')!, '980')
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush(); await flush()
    const save = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/parts/batch')![1]!.body))
    expect(save.sheet).toBe('Quotation')
    expect(save.parts.map((part: { id: string; ppc: { vendor: unknown } }) => [part.id, part.ppc.vendor])).toEqual([
      ['mfg-03', expect.objectContaining({ sourcing: 'Direct', selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '450', expectedDate: '2026-11-20' }] })],
      // RFQ history stays on record when ordering directly afterwards.
      ['mfg-04', expect.objectContaining({ sourcing: 'Direct', selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', rfqSentTo: expect.objectContaining({ 'VEN-003': expect.any(String) }) })],
    ])
    const batch = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/mail/order/batch')![1]!.body))
    expect(batch).toMatchObject({ machineCode: '5069', onlyPartIds: ['mfg-03', 'mfg-04'] })
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).toBeNull()
  })

  it('shows the quantity per machine and for the whole batch of machines', async () => {
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.partNo === '5069-003-002' ? { ...part, units: 3 } : part) }))
    const heads = [...host.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(heads.slice(heads.indexOf('Qty'), heads.indexOf('Qty') + 2)).toEqual(['Qty', 'Batch qty'])
    expect([...row('5069-003-002').querySelectorAll('td')].slice(4, 6).map((cell) => cell.textContent)).toEqual(['8', '24'])
  })

  it('orders only the replaced pieces on a re-order, marked with its quantity', async () => {
    // 5069-003-001 needs 2; Quality rejected 1, so its new order cycle covers 1 piece.
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.id === 'mfg-03' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, orderQty: 1, reorder: { lotIds: ['l1'], startedAt: '2026-10-14T06:30:00.000Z', startedBy: 'Rahul Mehta' } } } } : part) }))
    const reorder = row('5069-003-001')
    // Qty and Batch qty stay the part's own; the badge carries the pieces this cycle buys.
    expect([...reorder.querySelectorAll('td')].slice(4, 6).map((cell) => cell.textContent)).toEqual(['2', '2'])
    expect(reorder.querySelector('[title="Replaces 1 of 2 required"]')?.textContent).toBe('Re-order · 1 pc')
    // Other parts order their full quantity, without the badge.
    expect([...row('5069-003-002').querySelectorAll('td')].slice(4, 6).map((cell) => cell.textContent)).toEqual(['8', '8'])
    expect(row('5069-003-002').textContent).not.toContain('Re-order')

    // The direct order prices the replaced piece only.
    await act(async () => button('Direct order for 5069-003-001', reorder)!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    expect(dialog.textContent).toContain('Re-order · 1 pc')
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')
    expect(dialog.querySelector('tbody tr')!.querySelectorAll('td')[2].textContent).toBe('1')
    expect(dialog.querySelector('tfoot')!.textContent).toContain('₹450')
  })
})
