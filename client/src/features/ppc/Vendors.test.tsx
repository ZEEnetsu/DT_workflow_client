// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VendorListPage } from './Vendors'
import { QuotationPage } from './Quotations'
import { DemoProvider } from '../../state/store'
import { AuthProvider } from '../../state/auth'
import { createSeedState } from '../../data/demo'

const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'quotations:write', 'orders:send', 'vendors:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })

async function render(page: React.ReactNode) {
  const seed = createSeedState()
  // Northstar records three machines; the other six stay blank.
  seed.vendors = seed.vendors.map((vendor) => vendor.code === 'VEN-003' ? { ...vendor, alternatePhone: '+91 98111 22233', remarks: 'Night shift available' } : vendor)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/mail/status' ? response({ mode: 'preview', redirectTo: null }) : response(seed)))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={seed} initialReady>{page}</DemoProvider></AuthProvider></MemoryRouter>))
}
const details = () => host.querySelector<HTMLDialogElement>('dialog[aria-labelledby="vendor-details-VEN-003-title"]')
const machine = (label: string) => [...details()!.querySelectorAll('dt')].find((dt) => dt.textContent === label)?.nextElementSibling?.textContent
const fire = (target: Element, type: string) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: type === 'dblclick' ? 2 : 1 }))

describe('vendor details for PPC', () => {
  it('opens a vendor from its row with contact details and every machine', async () => {
    await render(<VendorListPage />)
    const row = [...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('VEN-003'))!
    await act(async () => fire(row.querySelector('td:nth-child(3)')!, 'click'))
    const dialog = details()!
    expect(dialog.textContent).toContain('Northstar Machining')
    expect(dialog.textContent).toContain('Gurmeet')
    expect(dialog.textContent).toContain('+91 98111 22233')
    expect(dialog.querySelector('a[href="mailto:rfq@northstarmachining.example"]')).not.toBeNull()
    expect(dialog.textContent).toContain('Night shift available')
    expect([machine('VMC'), machine('CNC'), machine('Lathe')]).toEqual(['5', '1', '1'])
    for (const blank of ['Milling', 'Big lathe', 'Surface grinder', 'Cup grinder', 'Cylindrical grinder', 'Sheet metal']) expect(machine(blank)).toBe('—')
    await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close vendor details"]')!.click())
    expect(details()).toBeNull()
    // The arrow opens the full page, not the popup.
    await act(async () => fire(row.querySelector('a[aria-label="Open vendor Northstar Machining"]')!, 'click'))
    expect(details()).toBeNull()
  })

  it('opens the details from a quotation sheet vendor cell without selecting or editing the cell', async () => {
    await render(<QuotationPage />)
    const cell = host.querySelector('[data-cell="mfg-04::vendor.0"]')!
    const info = cell.querySelector('button[aria-label="View details of Northstar Machining"]')!
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) await act(async () => fire(info, type))
    expect(details()).not.toBeNull()
    expect(cell.getAttribute('aria-selected')).not.toBe('true')
    expect(host.querySelector('[role=listbox]')).toBeNull()
    // Clicking inside the popup does not reach the sheet either.
    await act(async () => fire(details()!.querySelector('h2')!, 'mousedown'))
    expect(cell.getAttribute('aria-selected')).not.toBe('true')
  })
})
