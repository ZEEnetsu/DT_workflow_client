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

  it('edits every detail without asking for a reason and sends the revision', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ vendors: [vendor], history: [] }))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors/VEN-008']}><TestDetail /></MemoryRouter>))
    await flush()
    const form = host.querySelector<HTMLFormElement>('form[aria-label="Vendor details editor"]')!
    const inputs = form.querySelectorAll('input')
    await inputValue(inputs[0], 'Precision Works Pvt Ltd')
    await inputValue(host.querySelector('input[type=email]')!, 'corrected@vendor.example')
    expect(host.textContent).not.toContain('Reason')
    const updated = { ...vendor, revision: 2, name: 'Precision Works Pvt Ltd', email: 'corrected@vendor.example' }
    fetcher.mockResolvedValueOnce(response(updated)).mockResolvedValueOnce(response({ vendors: [updated], history: [] }))
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const patch = fetcher.mock.calls.find((call) => call[1]?.method === 'PATCH')!
    const body = JSON.parse(patch[1].body)
    expect(body).toMatchObject({ revision: 1, name: 'Precision Works Pvt Ltd', email: 'corrected@vendor.example', phone: '', city: '', address: '', gstNumber: '' })
    expect(body).not.toHaveProperty('reason')
  })

  it('confirms deletion and shows why a vendor in use cannot be deleted', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ vendors: [vendor], history: [] }))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors/VEN-008']}><TestDetail /></MemoryRouter>))
    await flush()
    const button = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.includes(label))!
    await act(async () => button('Delete vendor').click())
    const dialog = host.querySelector('dialog[aria-labelledby="delete-vendor-title"]')!
    expect(dialog.textContent).toContain('Its details, emails and history are kept')
    fetcher.mockResolvedValueOnce(response({ error: 'Used on 1 open part: 5069-001-001. Remove it from those parts or finish their orders first.' }, 409))
    await act(async () => button('Delete vendor', dialog).click())
    await flush()
    expect(dialog.querySelector('[role=alert]')?.textContent).toContain('Used on 1 open part: 5069-001-001')
    const request = fetcher.mock.calls.find((call) => call[1]?.method === 'DELETE')!
    expect(request[0]).toBe('/api/vendors/VEN-008')
    expect(JSON.parse(request[1].body)).toEqual({ revision: 1 })
  })
})

// Route params must be supplied by Routes, not just by MemoryRouter's initial location.
function TestDetail() { return <Routes><Route path="/director/vendors/:code" element={<DirectorVendorsPage />} /></Routes> }
