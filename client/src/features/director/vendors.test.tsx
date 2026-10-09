// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DirectorVendorsPage, VendorCreateDialog } from './Vendors'

const vendor = { code: 'VEN-008', revision: 1, name: 'Precision Works', email: 'sales@vendor.example', phone: '', gstNumber: '', city: '', address: '' }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })
const inputValue = async (input: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }) }

describe('Director vendors', () => {
  it('opens an accessible creation form, posts fields, and reports failures without losing input', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ error: 'Could not create vendor' }, 500)).mockResolvedValueOnce(response(vendor))
    vi.stubGlobal('fetch', fetcher)
    const created = vi.fn(), close = vi.fn()
    await act(async () => root.render(<VendorCreateDialog onCreated={created} onClose={close} />))
    expect(host.querySelector('dialog')?.getAttribute('aria-labelledby')).toBe('new-vendor-title')
    const inputs = host.querySelectorAll('input')
    await inputValue(inputs[0], vendor.name); await inputValue(inputs[1], vendor.email); await inputValue(inputs[2], '+91 98765 43210')
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Could not create vendor')
    expect(inputs[0].value).toBe(vendor.name)
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(created).toHaveBeenCalledWith(vendor)
    expect(fetcher.mock.calls[1][0]).toBe('/api/vendors')
    const payload = JSON.parse(fetcher.mock.calls[1][1].body)
    expect(payload.name).toBe(vendor.name)
    expect(payload).not.toHaveProperty('code')
    expect(host.textContent).not.toContain('Reason')
    await act(async () => host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(close).toHaveBeenCalled()
  })

  it('shows a contact reason only for overwrites and sends revision on a blank-phone fill', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ vendors: [vendor], history: [] }))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors/VEN-008']}><TestDetail /></MemoryRouter>))
    await flush()
    const inputs = host.querySelectorAll('input')
    expect(host.textContent).not.toContain('Reason for contact corrections')
    await inputValue(inputs[1], '+91 98765 43210')
    expect(host.textContent).not.toContain('Reason for contact corrections')
    const updated = { ...vendor, revision: 2, phone: '+91 98765 43210' }
    fetcher.mockResolvedValueOnce(response(updated)).mockResolvedValueOnce(response({ vendors: [updated], history: [] }))
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const patch = fetcher.mock.calls.find((call) => call[1]?.method === 'PATCH')!
    expect(JSON.parse(patch[1].body)).toMatchObject({ revision: 1, reason: '', phone: '+91 98765 43210' })
    await inputValue(host.querySelector('input[type=email]')!, 'corrected@vendor.example')
    expect(host.textContent).toContain('Reason for contact corrections')
    expect(host.querySelector<HTMLButtonElement>('form button:last-child')!.disabled).toBe(true)
  })
})

// Route params must be supplied by Routes, not just by MemoryRouter's initial location.
function TestDetail() { return <Routes><Route path="/director/vendors/:code" element={<DirectorVendorsPage />} /></Routes> }
