// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderPage } from './Orders'
import { QuotationPage } from './Quotations'
import { DemoProvider, useDemo } from '../../state/store'
import { todayIst } from '../../domain/input-rules'
import { AuthProvider } from '../../state/auth'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { AppState } from '../../domain/types'

// Seed: mfg-03 has vendors but no RFQ, mfg-04 has RFQs out without a winner, mfg-05 has a winning quotation.
const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'quotations:write', 'orders:send'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
/** Days from today, India time: a delivery date may not be in the past. */
const inDays = (days: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const DELIVERY = inDays(30)
/** The combined send's reply: every listed part on one sent PO, or one failed email. */
const sentBatch = (body: { onlyPartIds?: string[] }, ok = true) => ({ requestId: 'r', mode: 'preview', skippedPartIds: [], skippedParts: [], results: [{ dispatchId: 'd1', vendorCode: 'VEN-006', partIds: body.onlyPartIds ?? [], poNumber: 'PO-26-00001', to: 'quotes@sierrafab.example', ok, status: ok ? 'sent' : 'failed', sentAt: ok ? '2026-10-22T05:00:00.000Z' : '', subject: 'Purchase order PO-26-00001', text: '', ...(ok ? {} : { error: "The mail service refused this email. Check the vendor's email address, then try again." }) }] })
/** The store's message after an action, as the app shell shows it. */
function Toast() { const { notice } = useDemo(); return <output aria-label="Notice" data-kind={notice?.kind}>{notice?.text}</output> }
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
const setValue = async (control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    if (control instanceof HTMLSelectElement) { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) }
    else { Object.getOwnPropertyDescriptor(control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true })) }
  })
}
const fillTerms = async (dialog: Element) => {
  for (const section of dialog.querySelectorAll('section[aria-label^="Terms for"]')) {
    await setValue(section.querySelector('textarea')!, 'Make to the attached drawing and confirm the delivery date.')
    for (const quantity of section.querySelectorAll<HTMLInputElement>('input[type="number"]')) await setValue(quantity, '1')
    for (const unit of section.querySelectorAll<HTMLSelectElement>('select')) if (unit.querySelector('option[value="kg"]')) await setValue(unit, 'kg')
  }
}
const sendReviewed = async () => {
  const dialog = host.querySelector('dialog[aria-labelledby="vendor-send-title"]')!
  await fillTerms(dialog)
  await act(async () => button('Review email', dialog)!.click())
  await act(async () => button('Send PO', dialog)!.click())
  await flush()
}

async function render(change: (state: AppState) => AppState = (state) => state, options: { page?: 'orders' | 'quotations'; url?: string; mail?: (body: { onlyPartIds?: string[] }, call: number) => unknown } = {}) {
  const seed = change(createSeedState())
  let mailCalls = 0
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/mail/status') return response({ mode: 'preview', redirectTo: null })
    if (url === '/api/parts/batch') return response({ parts: JSON.parse(String(init!.body)).parts, events: [] })
    if (url === '/api/mail/order/batch' || url === '/api/mail/order') { const body = JSON.parse(String(init!.body)); return response(options.mail ? options.mail(body, ++mailCalls) : sentBatch(url === '/api/mail/order' ? { onlyPartIds: [body.partId] } : body)) }
    return response(seed)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={[options.url ?? '/']}><AuthProvider initialProfile={profile}><DemoProvider initialState={seed} initialReady>{options.page === 'quotations' ? <QuotationPage /> : <OrderPage />}<Toast /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}
const submit = async (dialog: Element) => { await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }

describe('Order page', () => {
  it('opens part details over the order sheet without navigating away', async () => {
    await render()
    const open = button('Open 5069-003-002 details', row('5069-003-002'))!
    await act(async () => open.click())
    expect(document.querySelector('[role="dialog"][aria-label="PPC row 5069-003-002"]')).not.toBeNull()
    expect(host.textContent).toContain('Purchase orders')
    expect(row('5069-003-002')).not.toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close part details"]')!.click())
    expect(document.querySelector('[role="dialog"][aria-label="PPC row 5069-003-002"]')).toBeNull()
  })

  it('validates vendor terms beside fields and requires review before sending', async () => {
    const fetcher = await render()
    await act(async () => button('Send order for 5069-003-002', row('5069-003-002'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="vendor-send-title"]')!
    await act(async () => button('Review email', dialog)!.click())
    expect(dialog.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true')
    expect(dialog.textContent).not.toContain('Supplied quantity')
    expect(fetcher.mock.calls.some(([url]) => url === '/api/mail/order')).toBe(false)
    await fillTerms(dialog)
    await setValue(dialog.querySelector('textarea')!, Array(251).fill('word').join(' '))
    await act(async () => button('Review email', dialog)!.click())
    expect(dialog.textContent).toContain('Enter 1 to 250 words')
    expect(dialog.querySelector('h2')?.textContent).toBe('Prepare purchase order')
    await setValue(dialog.querySelector('textarea')!, 'Please confirm the delivery date.')
    await act(async () => button('Review email', dialog)!.click())
    expect(dialog.querySelector('h2')?.textContent).toBe('Review purchase order')
    expect(dialog.textContent).toContain('To:')
    await act(async () => button('Send PO', dialog)!.click())
    expect(fetcher.mock.calls.some(([url]) => url === '/api/mail/order')).toBe(true)
  })

  it('asks Denso Tech for an explicit expected return, including zero, and hides those fields for vendor material', async () => {
    const fetcher = await render()
    await act(async () => button('Send order for 5069-003-002', row('5069-003-002'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="vendor-send-title"]')!
    const source = dialog.querySelector<HTMLSelectElement>('select')!
    expect([...source.options].map((option) => option.textContent)).toEqual(['Vendor', 'Denso Tech'])
    expect(dialog.textContent).not.toContain('Expected leftover return')
    await setValue(source, 'house')
    expect(dialog.textContent).toContain('Expected leftover return')
    await setValue(dialog.querySelector('textarea')!, 'Make to the attached drawing.')
    await setValue(dialog.querySelector<HTMLInputElement>('input[type="number"]')!, '10')
    await setValue(dialog.querySelectorAll<HTMLSelectElement>('select')[1], 'kg')
    await act(async () => button('Review email', dialog)!.click())
    expect(dialog.textContent).toContain('enter an expected return from 0 to 10 kg')
    expect(fetcher.mock.calls.some(([url]) => url === '/api/mail/order')).toBe(false)
    await setValue([...dialog.querySelectorAll<HTMLInputElement>('input[type="number"]')][1], '0')
    await act(async () => button('Review email', dialog)!.click())
    expect(dialog.querySelector('h2')?.textContent).toBe('Review purchase order')
    await act(async () => button('Back', dialog)!.click())
    await setValue(source, 'vendor')
    expect(dialog.textContent).not.toContain('Expected leftover return')
    await act(async () => button('Review email', dialog)!.click())
    await act(async () => button('Send PO', dialog)!.click())
    const call = fetcher.mock.calls.find(([url]) => url === '/api/mail/order')!
    expect(JSON.parse(String(call[1]!.body)).termsByVendor['VEN-002'].materials['mfg-05']).toEqual({ source: 'vendor' })
  })

  it('identifies a winning quotation without a delivery date and opens its date cell', async () => {
    const missingDate = (state: AppState) => ({ ...state, parts: state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, quotes: part.ppc.vendor!.quotes.map((quote) => ({ ...quote, expectedDate: '' })) } } } : part) })
    await render(missingDate)
    const pending = row('5069-003-002')
    expect(pending.textContent).toContain('Delivery date needed')
    expect(pending.textContent).not.toContain('Ready to order')
    expect(pending.querySelector<HTMLAnchorElement>('a[href="/ppc/quotations?part=mfg-05"]')?.textContent).toBe('Add delivery date')
    expect(button('Send all pending orders')!.disabled).toBe(true)

    await act(async () => root.unmount()); root = createRoot(host)
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    await render(missingDate, { page: 'quotations', url: '/ppc/quotations?part=mfg-05' })
    expect(host.querySelector('[data-cell="mfg-05::winner.date"]')?.getAttribute('aria-selected')).toBe('true')
  })

  it('shows why pending POs cannot be sent before enabling the batch button', async () => {
    await render((state) => ({ ...state, vendors: state.vendors.map((vendor) => vendor.code === 'VEN-002' ? { ...vendor, email: '' } : vendor) }))
    expect(button('Send all pending orders')!.disabled).toBe(true)
    expect(host.textContent).toContain('0 ready of 1 pending')
    expect(host.textContent).toContain('5069-003-002: Meridian Toolcraft has no valid email address')
    expect(button('Send order for 5069-003-002', row('5069-003-002'))!.disabled).toBe(true)
  })

  it('reports a zero-email batch as an error with its server skip reason', async () => {
    const fetcher = await render(undefined, { mail: () => ({ requestId: 'r', mode: 'preview', results: [], skippedPartIds: ['mfg-05'], skippedParts: [{ id: 'mfg-05', partNo: '5069-003-002', reason: 'Correct the winning quotation unit price on Get quotation.' }] }) })
    await act(async () => button('Send all pending orders')!.click())
    await sendReviewed()
    await flush()
    expect(fetcher.mock.calls.some(([url]) => url === '/api/mail/order/batch')).toBe(true)
    expect(host.querySelector('output[aria-label="Notice"]')?.getAttribute('data-kind')).toBe('error')
    expect(host.textContent).toContain('No emails sent. Review the skipped part reasons')
    expect(host.textContent).toContain('5069-003-002: Correct the winning quotation unit price on Get quotation.')
  })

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
    // The batch Direct order appears with the first tick.
    expect(button('Direct order (')).toBeUndefined()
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
    const vendorDetails = host.querySelector('dialog[aria-labelledby="vendor-details-VEN-006-title"]')!
    expect(vendorDetails.textContent).toContain('Sheet metal')
    await act(async () => vendorDetails.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(host.querySelector('dialog[aria-labelledby="vendor-details-VEN-006-title"]')).toBeNull()
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).not.toBeNull()
    await setValue(dialog.querySelector('input[type=date]')!, DELIVERY)
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')
    await fillTerms(dialog)

    // The unit price is optional: a blank one is not an error, and the confirm step names the unpriced part.
    expect(dialog.querySelector('.ui-win-sum')!.textContent).toContain('Order total · 1 of 2 priced')
    const blank = dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-002-002"]')!
    await submit(dialog)
    expect(blank.getAttribute('aria-invalid')).not.toBe('true')
    let confirm = dialog.querySelector('[role="group"][aria-label="Confirm the purchase order"]')!
    expect(confirm.textContent).toContain('1 of 2 parts have no unit price.')
    await act(async () => button('Back', dialog)!.click())

    // Once priced, the note goes; the confirm step says that sending locks the vendor; Back saves nothing.
    await setValue(blank, '980')
    await submit(dialog)
    confirm = dialog.querySelector('[role="group"][aria-label="Confirm the purchase order"]')!
    expect(confirm.textContent).not.toContain('no unit price')
    expect(confirm.textContent).toContain('Sending locks Sierra Industrial Fabrication for these 2 parts; only the Director can cancel.')
    await act(async () => button('Back', dialog)!.click())
    expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')).toBeNull()
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).not.toBeNull()
    expect(fetcher.mock.calls.some(([url]) => url === '/api/parts/batch')).toBe(false)
    await submit(dialog)
    await act(async () => button('Send PO', dialog)!.click())
    await flush(); await flush()
    const save = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/parts/batch')![1]!.body))
    expect(save.sheet).toBe('Quotation')
    expect(save.parts.map((part: { id: string; ppc: { vendor: unknown } }) => [part.id, part.ppc.vendor])).toEqual([
      ['mfg-03', expect.objectContaining({ sourcing: 'Direct', selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '450', expectedDate: DELIVERY }] })],
      // RFQ history stays on record when ordering directly afterwards.
      ['mfg-04', expect.objectContaining({ sourcing: 'Direct', selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', rfqSentTo: expect.objectContaining({ 'VEN-003': expect.any(String) }) })],
    ])
    const batch = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/mail/order/batch')![1]!.body))
    expect(batch).toMatchObject({ machineCode: '5069', onlyPartIds: ['mfg-03', 'mfg-04'] })
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).toBeNull()
  })

  it('follows receiving once sent: Delayed past the due day, a revised day over the struck agreed one, and Received', async () => {
    // All on PO-26-00011 to VEN-002: mfg-03 was due 5 Oct and is not received, mfg-04 was agreed for 8 Oct and
    // revised to 2099, and mfg-05 was received.
    const sent = (expectedDate: string, extra = {}) => ({ route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-002'], rfqSentTo: { 'VEN-002': '2026-09-24T09:40:00.000Z' }, quotes: [{ vendorCode: 'VEN-002', price: '5200', expectedDate }], winningVendorCode: 'VEN-002', orderSentAt: '2026-10-01T05:00:00.000Z', poNumber: 'PO-26-00011', orderDate: '2026-10-01', deliveryStatus: 'Ordered' as const, ...extra } })
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.id === 'mfg-03' ? { ...part, ppc: sent('2026-10-05') }
      : part.id === 'mfg-04' ? { ...part, ppc: sent('2026-10-08', { revisedDate: '2099-01-20' }) }
      : part.id === 'mfg-05' ? { ...part, ppc: sent('2026-10-02', { deliveryStatus: 'Received', receivedDate: '2026-10-03' }) }
      : part) }))
    const heads = [...host.querySelectorAll('thead th')].map((th) => th.textContent)
    const cell = (partNo: string, head: string) => row(partNo).querySelectorAll('td')[heads.indexOf(head)]
    // Nothing is left to send, so the page opens on All. The Order cell says where each order stands.
    const status = (partNo: string) => cell(partNo, 'Order').querySelector('.ui-status')?.textContent
    expect(status('5069-003-001')).toBe('Delayed')
    expect(cell('5069-003-001', 'Delivery date').textContent).toMatch(/^5 Oct\d+d late$/)
    // Judged against the revised day, not the passed agreed one.
    expect(status('5069-002-002')).toBe('Ordered')
    expect(cell('5069-002-002', 'Delivery date').querySelector('s')?.textContent).toBe('8 Oct')
    expect(cell('5069-002-002', 'Delivery date').textContent).toMatch(/^8 Oct20 Janin \d+d$/)
    expect(status('5069-003-002')).toBe('Received')
    expect(cell('5069-003-002', 'Order').textContent).toContain('Sent 01 Oct 2026 · PO-26-00011')
    expect(cell('5069-003-002', 'Delivery date').textContent).toBe('2 Oct')
    // The tabs count what is still to send and what has gone out.
    expect([...host.querySelectorAll('[role=tab]')].map((tab) => tab.textContent)).toEqual(['To send0', 'Sent3', 'All3'])
    expect(host.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('All3')
  })

  it('places a direct order without a unit price, saying its PO shows no amount', async () => {
    const fetcher = await render()
    await act(async () => button('Direct order for 5069-003-001', row('5069-003-001'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    await setValue(dialog.querySelector('select')!, 'VEN-006')
    await setValue(dialog.querySelector('input[type=date]')!, DELIVERY)
    await fillTerms(dialog)
    await submit(dialog)
    expect(dialog.textContent).not.toContain('Enter the unit price.')
    expect(dialog.textContent).toContain('This part has no unit price.')
    expect(dialog.textContent).toContain('Sending locks Sierra Industrial Fabrication for this part; only the Director can cancel.')
    await act(async () => button('Send PO', dialog)!.click())
    await flush(); await flush()
    const save = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/parts/batch')![1]!.body))
    expect(save.parts[0].ppc.vendor).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '', expectedDate: DELIVERY }] })
    expect(fetcher.mock.calls.some(([url]) => url === '/api/mail/order/batch')).toBe(true)
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).toBeNull()
    // The message after sending says the email was only a preview.
    expect(host.querySelector('output[aria-label="Notice"]')!.textContent).toContain('(preview: saved in server/outbox, not delivered)')
  })

  it('orders part of the quantity directly: the rest stays to order, the review names it, and the PO quantity is saved', async () => {
    const fetcher = await render()
    await act(async () => button('Direct order for 5069-003-001', row('5069-003-001'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    const qty = dialog.querySelector<HTMLInputElement>('input[aria-label="Quantity for 5069-003-001"]')!
    // It starts at everything still to order; a wrong number says so beside the field at once.
    expect(qty.value).toBe('2')
    expect(dialog.textContent).toContain('All 2 still to order')
    await setValue(qty, '0')
    expect(dialog.textContent).toContain('Order a whole number of pieces, 1 to 10,00,000.')
    expect(qty.getAttribute('aria-invalid')).toBe('true')
    await setValue(qty, '1')
    expect(dialog.textContent).toContain('1 stay to order')
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')
    // The amount follows the quantity ordered now.
    expect(dialog.querySelector('.ui-win-sum')!.textContent).toContain('₹450')
    await setValue(dialog.querySelector('select')!, 'VEN-006')
    await setValue(dialog.querySelector('input[type=date]')!, DELIVERY)
    await fillTerms(dialog)
    await submit(dialog)
    const confirm = dialog.querySelector('[role="group"][aria-label="Confirm the purchase order"]')!
    expect(confirm.textContent).toContain('5069-003-001: 1 of 2 pcs, 1 stay to order')
    await act(async () => button('Send PO', dialog)!.click())
    await flush(); await flush()
    const save = JSON.parse(String(fetcher.mock.calls.find(([url]) => url === '/api/parts/batch')![1]!.body))
    expect(save.parts[0].ppc.vendor).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'VEN-006', poQty: 1 })
  })

  it('shows a part ordered in portions: its earlier PO under Sent, the rest Partly ordered under To send', async () => {
    const earlier = { sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '450', expectedDate: DELIVERY }], orderQty: 5, orderSentAt: '2026-10-20T05:00:00.000Z', orderDate: '2026-10-20', deliveryStatus: 'Ordered' as const, poNumber: 'PO-26-00031' }
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.partNo === '5069-003-002' ? { ...part, ppc: { route: 'Vendor', portions: [{ ...part.ppc.vendor!, ...earlier }], vendor: { ...part.ppc.vendor!, winningVendorCode: undefined, orderQty: 3 } } } : part) }))
    const line = row('5069-003-002')
    expect(line.textContent).toContain('Partly ordered')
    const heads = [...host.querySelectorAll('thead th')].map((th) => th.textContent)
    const cell = line.querySelectorAll('td')[heads.indexOf('Order qty')]
    expect(cell.textContent).toContain('3')
    expect(cell.textContent).toContain('5 on PO-26-00031')
    // The same part is on Sent, for its earlier PO.
    const sent = [...host.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent?.startsWith('Sent'))!
    await act(async () => (sent as HTMLElement).click())
    expect(row('5069-003-002')).toBeTruthy()
  })

  it('sends a direct order without an agreed price along with the others, and still offers to add one', async () => {
    // 5069-003-001 is a direct order to the same vendor as 5069-003-002's winning quotation, with no price.
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.id === 'mfg-03' ? { ...part, ppc: { route: 'Vendor', vendor: { ...part.ppc.vendor!, sourcing: 'Direct', selectedVendorCodes: ['VEN-002'], winningVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] } } } : part) }))
    const send = button('Send order for 5069-003-001', row('5069-003-001'))!
    expect(send.disabled).toBe(false)
    const add = [...row('5069-003-001').querySelectorAll('a')].find((link) => link.textContent === 'Add unit price')
    expect(add?.getAttribute('href')).toBe('/ppc/quotations?part=mfg-03')
    expect(button('Send all pending orders')!.textContent).toContain('(2)')
    expect(host.querySelector('dialog[aria-labelledby="unpriced-po-title"]')).toBeNull()
  })

  it('shows the quantity per machine and for the whole batch of machines', async () => {
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.partNo === '5069-003-002' ? { ...part, units: 3 } : part) }))
    const heads = [...host.querySelectorAll('thead th')].map((th) => th.textContent)
    const qty = heads.indexOf('Qty')
    expect(heads.slice(qty, qty + 2)).toEqual(['Qty', 'Batch qty'])
    expect([...row('5069-003-002').querySelectorAll('td')].slice(qty, qty + 2).map((cell) => cell.textContent)).toEqual(['8', '24'])
  })

  it('orders only the replaced pieces on a re-order, marked with its quantity', async () => {
    // 5069-003-001 needs 2; Quality rejected 1, so its new order cycle covers 1 piece.
    await render((state) => ({ ...state, parts: state.parts.map((part) => part.id === 'mfg-03' ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor!, orderQty: 1, reorder: { lotIds: ['l1'], startedAt: '2026-10-14T06:30:00.000Z', startedBy: 'Rahul Mehta' } } } } : part) }))
    const reorder = row('5069-003-001')
    const qty = [...host.querySelectorAll('thead th')].map((th) => th.textContent).indexOf('Qty')
    // Qty and Batch qty stay the part's own; the badge carries the pieces this cycle buys.
    expect([...reorder.querySelectorAll('td')].slice(qty, qty + 2).map((cell) => cell.textContent)).toEqual(['2', '2'])
    expect(reorder.querySelector('[title="Replaces 1 of 2 required"]')?.textContent).toBe('Re-order · 1 pc')
    // Other parts order their full quantity, without the badge.
    expect([...row('5069-003-002').querySelectorAll('td')].slice(qty, qty + 2).map((cell) => cell.textContent)).toEqual(['8', '8'])
    expect(row('5069-003-002').textContent).not.toContain('Re-order')

    // The direct order prices the replaced piece only.
    await act(async () => button('Direct order for 5069-003-001', reorder)!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    expect(dialog.textContent).toContain('Re-order · 1 pc')
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')
    expect(dialog.querySelector<HTMLInputElement>('input[aria-label="Quantity for 5069-003-001"]')!.value).toBe('1')
    expect(dialog.querySelector('.ui-win-sum')!.textContent).toContain('₹450')
  })
  it('shows what to fix next to each field before sending, and clears a message when its field changes', async () => {
    const fetcher = await render((state) => ({ ...state, vendors: state.vendors.map((vendor) => vendor.code === 'VEN-006' ? { ...vendor, email: '' } : vendor) }))
    await act(async () => button('Direct order for 5069-003-001', row('5069-003-001'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    const date = dialog.querySelector<HTMLInputElement>('input[type=date]')!
    // The calendar offers today to three years ahead.
    expect(date.min).toBe(todayIst())
    // The part's first vendor is suggested; without one the dialog asks for it.
    await setValue(dialog.querySelector('select')!, '')
    await submit(dialog)
    expect(dialog.textContent).toContain('Choose a vendor.')
    expect(dialog.textContent).toContain('Choose the delivery date.')
    await setValue(dialog.querySelector('select')!, 'VEN-006')
    expect(dialog.textContent).toContain('Sierra Industrial Fabrication has no valid email address. The Director can add it in the vendor directory.')
    // Choosing another vendor drops the old vendor's message.
    await setValue(dialog.querySelector('select')!, 'VEN-002')
    expect(dialog.textContent).not.toContain('no valid email address')
    await setValue(date, inDays(-1))
    expect(dialog.textContent).toContain('Delivery date cannot be in the past.')
    await setValue(date, DELIVERY)
    expect(dialog.textContent).not.toContain('Delivery date cannot')
    const price = dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!
    for (const [typed, message] of [['abc', 'Enter the unit price as a number with up to two decimals, like 1250.50.'], ['12.345', 'Enter the unit price as a number with up to two decimals, like 1250.50.'], ['0', 'Unit price must be more than zero.']]) {
      await setValue(price, typed)
      expect(dialog.textContent).toContain(message)
      expect(price.getAttribute('aria-invalid')).toBe('true')
    }
    await submit(dialog)
    expect(dialog.querySelector('[aria-label="Confirm the purchase order"]')).toBeNull()
    expect(fetcher.mock.calls.some(([url]) => url === '/api/parts/batch')).toBe(false)
    await setValue(price, '450.50')
    expect(price.getAttribute('aria-invalid')).toBe('false')
    await fillTerms(dialog)
    await submit(dialog)
    expect(dialog.textContent).toContain('Sending locks Meridian Toolcraft for this part; only the Director can cancel.')
  })

  it('keeps the dialog open when the PO email fails: the order is saved, and Retry sends it again', async () => {
    const fetcher = await render(undefined, { mail: (body, call) => sentBatch(body, call > 1) })
    await act(async () => button('Direct order for 5069-003-001', row('5069-003-001'))!.click())
    const dialog = host.querySelector('dialog[aria-labelledby="direct-order-title"]')!
    await setValue(dialog.querySelector('select')!, 'VEN-006')
    await setValue(dialog.querySelector('input[type=date]')!, DELIVERY)
    await setValue(dialog.querySelector<HTMLInputElement>('input[aria-label="Unit price for 5069-003-001"]')!, '450')
    await fillTerms(dialog)
    await submit(dialog)
    await act(async () => button('Send PO', dialog)!.click())
    await flush(); await flush()
    // Saved, not sent: the dialog says so and offers the retry; the fields are final.
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).not.toBeNull()
    const alert = dialog.querySelector('[role="alert"]')!.textContent
    expect(alert).toContain('The direct order to Sierra Industrial Fabrication is saved, but the purchase order was not sent.')
    expect(alert).toContain("The mail service refused this email. Check the vendor's email address, then try again.")
    expect(alert).toContain('Retry sends it again.')
    expect(dialog.querySelector('fieldset')!.disabled).toBe(true)
    await act(async () => button('Retry sending', dialog)!.click())
    await flush(); await flush()
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/mail/order/batch')).toHaveLength(2)
    expect(host.querySelector('dialog[aria-labelledby="direct-order-title"]')).toBeNull()
  })

  it('sends a row through the protected send with a request id, and says when sending is only a preview', async () => {
    const fetcher = await render()
    await act(async () => button('Send order for 5069-003-002', row('5069-003-002'))!.click())
    await sendReviewed()
    await flush(); await flush()
    const call = fetcher.mock.calls.find(([url]) => url === '/api/mail/order')!
    expect(JSON.parse(String(call[1]!.body))).toMatchObject({ partId: 'mfg-05', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), termsByVendor: { 'VEN-002': { instruction: expect.any(String), materials: { 'mfg-05': { source: 'vendor' } } } } })
    expect(host.querySelector('output[aria-label="Notice"]')!.textContent).toBe('Purchase order PO-26-00001 for 5069-003-002 emailed to Meridian Toolcraft (preview: saved in server/outbox, not delivered).')
  })

  it("offers Retry on a row whose purchase order the last send could not deliver", async () => {
    await render(undefined, { mail: (body) => sentBatch({ onlyPartIds: ['mfg-05'], ...body }, false) })
    await act(async () => button('Send all pending orders')!.click())
    await sendReviewed()
    await flush(); await flush()
    expect(button('Send order for 5069-003-002', row('5069-003-002'))!.textContent?.trim()).toBe('Retry')
  })

  it('shows a completed order read-only: no ordering, no sending', async () => {
    const completed = (state: AppState) => ({ ...state, machines: state.machines.map((machine) => machine.code === '5069' ? { ...machine, status: 'Completed' as const } : machine) })
    await render(completed)
    expect(host.textContent).toContain('Order completed: its parts are read-only.')
    expect(button('Direct order')).toBeUndefined()
    expect(button('Send all pending orders')).toBeUndefined()
    expect(host.querySelectorAll('tbody input[type=checkbox]')).toHaveLength(0)
    expect(button('Send order for 5069-003-002', row('5069-003-002'))).toBeUndefined()
    expect(row('5069-003-002').textContent).toContain('Order completed')
    // Get quotation: every cell is locked and no RFQ or PO goes out.
    await act(async () => root.unmount()); root = createRoot(host)
    await render(completed, { page: 'quotations' })
    expect(host.textContent).toContain('Order completed: its parts are read-only.')
    expect(button('Send all pending RFQs')).toBeUndefined()
    expect(host.querySelector('[data-cell="mfg-03::vendors"]')?.getAttribute('title')).toBe('Order completed: its parts are read-only.')
    expect([...host.querySelectorAll('button')].some((item) => /^Send (RFQ|PO)/.test(item.textContent?.trim() ?? ''))).toBe(false)
  })
})
