// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DirectorVendorsPage, VendorCreateDialog } from './Vendors'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

// Saved before vendor types existed, so it has none of the register attributes.
const vendor = { code: 'VEN-008', revision: 1, name: 'Precision Works', email: 'sales@vendor.example', phone: '', gstNumber: '', city: '', address: '' }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })

/** The control inside the field whose label starts with `label`. */
const field = <T extends HTMLElement = HTMLInputElement>(label: string, scope: ParentNode = host) => {
  const found = [...scope.querySelectorAll('label')].find((item) => item.textContent?.trim().startsWith(label))
  if (!found) throw new Error(`No field labelled ${label}`)
  return found.querySelector('input, select, textarea') as T
}
const type = async (control: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')!.set!.call(control, value); control.dispatchEvent(new Event('input', { bubbles: true })) }) }
const choose = async (control: HTMLSelectElement, value: string) => { await act(async () => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })) }) }
const submit = async (form: HTMLFormElement = host.querySelector('form')!) => { await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) }
/** Answers the profile page and the directory list from one current vendor record. */
const routed = (state: { current: typeof vendor & Record<string, unknown> }) => vi.fn(async (url: string, _init?: RequestInit) => url.endsWith('/profile')
  ? response({ vendor: state.current, parts: [], emails: [], history: [] })
  : response({ vendors: [state.current], history: [] }))

describe('Director vendors', () => {
  it('gives Purchase Major a directory and limits profile editing to Purchase-added vendors', async () => {
    const state = { current: { ...vendor, categories: ['Hardware'], canEdit: false, createdByRole: 'director' } as typeof vendor & Record<string, unknown> }
    const fetcher = routed(state)
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/purchase/vendors']}><Routes><Route path="/purchase/vendors" element={<DirectorVendorsPage mode="purchase" />} /><Route path="/purchase/vendors/:code" element={<DirectorVendorsPage mode="purchase" />} /></Routes></MemoryRouter>))
    await flush()
    expect(host.textContent).toContain('Vendor directory')
    expect(host.querySelector<HTMLAnchorElement>('a[aria-label="Open vendor Precision Works"]')?.getAttribute('href')).toBe('/purchase/vendors/VEN-008')
    await act(async () => host.querySelector<HTMLAnchorElement>('a[aria-label="Open vendor Precision Works"]')!.click())
    await flush()
    expect(host.textContent).toContain('Company and contact')
    expect(host.textContent).toContain('Work and ratings')
    expect(host.textContent).not.toContain('Parts & quotes')
    expect(host.textContent).not.toContain('Mail history')
    expect(host.textContent).not.toContain('Edit vendor details')
    state.current = { ...state.current, canEdit: true, createdByRole: 'purchase' }
    await act(async () => root.unmount())
    root = createRoot(host)
    await act(async () => root.render(<MemoryRouter initialEntries={['/purchase/vendors/VEN-008']}><Routes><Route path="/purchase/vendors/:code" element={<DirectorVendorsPage mode="purchase" />} /></Routes></MemoryRouter>))
    await flush()
    await act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Edit vendor details'))!.click())
    expect(host.querySelector('form[aria-label="Vendor details editor"]')).not.toBeNull()
    expect(host.textContent).not.toContain('Delete vendor')
    // Purchase Major's vendors stay Hardware.
    expect(field('Hardware')).toMatchObject({ checked: true, disabled: true })
  })

  it('lists only Hardware vendors for Purchase Major, and adds new ones as Hardware', async () => {
    const listed = [{ ...vendor, categories: ['Hardware'] }, { ...vendor, code: 'VEN-009', name: 'Job Shop', email: 'job@vendor.example', categories: ['Job work'] }]
    vi.stubGlobal('fetch', vi.fn(async () => response({ vendors: listed, history: [] })))
    await act(async () => root.render(<MemoryRouter initialEntries={['/purchase/vendors']}><Routes><Route path="/purchase/vendors" element={<DirectorVendorsPage mode="purchase" />} /></Routes></MemoryRouter>))
    await flush()
    expect(host.textContent).toContain('Hardware vendors')
    expect(host.querySelector('a[aria-label="Open vendor Precision Works"]')).not.toBeNull()
    expect(host.querySelector('a[aria-label="Open vendor Job Shop"]')).toBeNull()
    await act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Add vendor'))!.click())
    expect(field('Hardware')).toMatchObject({ checked: true, disabled: true })
    expect(field('Job work')).toMatchObject({ checked: false, disabled: false })
    expect(host.textContent).toContain('Purchase adds Hardware vendors.')
  })

  it('collects the register attributes, requires a vendor type, and reports failures without losing input', async () => {
    const created = { ...vendor, revision: 1, categories: ['Job work', 'Hardware'] }
    const fetcher = vi.fn().mockResolvedValueOnce(response({ error: 'Could not create vendor' }, 500)).mockResolvedValueOnce(response(created))
    vi.stubGlobal('fetch', fetcher)
    const onCreated = vi.fn(), close = vi.fn()
    await act(async () => root.render(<VendorCreateDialog onCreated={onCreated} onClose={close} />))
    expect(host.querySelector('dialog')?.getAttribute('aria-labelledby')).toBe('new-vendor-title')
    expect(host.textContent).toMatch(/Company and contact.*Work.*Rating and notes/)
    await type(field('Company name'), vendor.name)
    await type(field('Contact person'), '  Balwinder  ')
    await type(field('Email for RFQs and orders'), vendor.email)
    await type(field('Phone'), '+91 98765 43210')
    await type(field('Alternate phone'), '9464952090')

    // A vendor type is required before anything is sent.
    await submit()
    expect(host.querySelector('.ui-msg')?.textContent).toBe('Choose at least one vendor type.')
    expect(fetcher).not.toHaveBeenCalled()

    await act(async () => field('Job work').click())
    await act(async () => field('Hardware').click())
    await type(field('VMC'), '2')
    await type(field('Lathe'), '0')
    await type(field('Area of work', host), 'Turning and milling')
    await type(field('Preference rank'), '1')
    await choose(field<HTMLSelectElement>('Quality rating'), '8')
    await type(field('Transit days to our plant'), '4')
    await submit()
    expect(host.querySelector('.ui-msg')?.textContent).toContain('Could not create vendor')
    expect(field('Company name').value).toBe(vendor.name)
    await submit()
    expect(onCreated).toHaveBeenCalledWith(created)
    expect(fetcher.mock.calls[1][0]).toBe('/api/vendors')
    const payload = JSON.parse(fetcher.mock.calls[1][1].body)
    expect(payload).toEqual({
      name: vendor.name, email: vendor.email, phone: '+91 98765 43210', gstNumber: '', city: '', address: '',
      categories: ['Job work', 'Hardware'], contactPerson: 'Balwinder', alternatePhone: '9464952090', preferenceRank: 1,
      machines: { VMC: 2 }, qualityRating: 8, deliveryRating: null, areaOfWork: 'Turning and milling', remarks: '', transitDays: 4,
    })
    expect(host.textContent).not.toContain('Reason')
    await act(async () => host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(close).toHaveBeenCalled()
  })

  it('shows the server message beside each field before sending, and refuses an email another vendor uses', async () => {
    const fetcher = vi.fn(async () => response({ ...vendor, code: 'VEN-009' }))
    vi.stubGlobal('fetch', fetcher)
    const others = [{ ...vendor, code: 'VEN-001', name: 'Apex Precision Works', email: 'quotes@apexprecision.example' }, { ...vendor, code: 'VEN-002', name: 'Old Works', email: 'old@works.example', deletedAt: '2026-10-01' }]
    await act(async () => root.render(<VendorCreateDialog vendors={others} onCreated={vi.fn()} onClose={vi.fn()} />))
    // The message a field points to with aria-describedby.
    const hint = (label: string) => document.getElementById(field(label).getAttribute('aria-describedby') ?? '')?.textContent
    await type(field('Company name'), 'P')
    await type(field('Email for RFQs and orders'), ' QUOTES@ApexPrecision.example ')
    await type(field('Phone'), '98765')
    await type(field('GST'), '27AAPFU0939F1ZX')
    await act(async () => field('Job work').click())
    // Nothing shows until the Director tries to save; then each field says what to fix.
    expect(field('Company name').getAttribute('aria-invalid')).toBeNull()
    await submit()
    expect(fetcher).not.toHaveBeenCalled()
    expect(host.querySelector('.ui-msg')?.textContent).toBe('Correct the highlighted fields.')
    expect(hint('Company name')).toBe('Company name needs at least 2 characters.')
    expect(hint('Email for RFQs and orders')).toBe('This email is already used by Apex Precision Works (VEN-001). Each vendor needs its own email.')
    expect(hint('Phone')).toBe('Enter a valid phone number (7 to 15 digits).')
    expect(hint('GST')).toBe('This GST number fails its check character. Check it for typing mistakes.')
    await flush()
    expect(document.activeElement).toBe(field('Company name'))
    // Messages follow the typing; a deleted vendor's email is free again.
    await type(field('Company name'), 'Precision Works')
    expect(field('Company name').getAttribute('aria-invalid')).toBeNull()
    await type(field('Email for RFQs and orders'), '')
    expect(hint('Email for RFQs and orders')).toBe('Email is required.')
    await type(field('Email for RFQs and orders'), 'old@works.example')
    await type(field('Phone'), '+91 98765 43210')
    await type(field('GST'), '27AAPFU0939F1ZV')
    expect(host.querySelector('.ui-msg')).toBeNull()
    await submit()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('edits every detail without asking for a reason, asks an older vendor for a type, and sends the revision', async () => {
    const state = { current: { ...vendor } as typeof vendor & Record<string, unknown> }
    const fetcher = routed(state)
    vi.stubGlobal('fetch', fetcher)
    // The edit form lives in the vendor profile's Edit tab.
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors/VEN-008?tab=edit']}><TestDetail /></MemoryRouter>))
    await flush()
    const form = host.querySelector<HTMLFormElement>('form[aria-label="Vendor details editor"]')!
    await type(field('Company name', form), 'Precision Works Pvt Ltd')
    await type(field('Email for RFQs and orders', form), 'corrected@vendor.example')
    expect(host.textContent).not.toContain('Reason')
    await submit(form)
    expect(form.querySelector('[role=alert]')?.textContent).toBe('Choose at least one vendor type.')
    await act(async () => field('Other job work', form).click())
    await choose(field<HTMLSelectElement>('On-time delivery rating', form), '7')
    const updated = { ...vendor, revision: 2, name: 'Precision Works Pvt Ltd', email: 'corrected@vendor.example', categories: ['Other job work'], deliveryRating: 7 }
    fetcher.mockResolvedValueOnce(response(updated))
    state.current = updated
    await submit(form)
    await flush()
    // Saved: the profile reloads with the new details and says so.
    expect(said()).toContain('Precision Works Pvt Ltd saved')
    expect(host.querySelector('h1')?.textContent).toBe('Precision Works Pvt Ltd')
    const patch = fetcher.mock.calls.find((call) => call[1]?.method === 'PATCH')!
    const body = JSON.parse(String(patch[1]!.body))
    expect(body).toMatchObject({ revision: 1, name: 'Precision Works Pvt Ltd', email: 'corrected@vendor.example', phone: '', city: '', address: '', gstNumber: '', categories: ['Other job work'], deliveryRating: 7, qualityRating: null, machines: {} })
    expect(body).not.toHaveProperty('reason')
  })

  it('lists types, contacts and ranks, sorted by preference, and filters by type', async () => {
    const vendors = [
      { ...vendor, code: 'VEN-001', name: 'Unranked Works', categories: ['Raw material'] },
      { ...vendor, code: 'VEN-002', name: 'Alfa Auto', categories: ['Job work'], contactPerson: 'Balwinder', preferenceRank: 1 },
      { ...vendor, code: 'VEN-003', name: 'Saini Plating', categories: ['Other job work'], preferenceRank: 2, areaOfWork: 'Zinc plating' },
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ vendors, history: [] })))
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors']}><DirectorVendorsPage /></MemoryRouter>))
    await flush()
    const names = () => [...host.querySelectorAll('tbody tr td:nth-child(2)')].map((cell) => cell.textContent)
    expect(names()).toEqual(['Alfa Auto', 'Saini Plating', 'Unranked Works'])
    expect(host.querySelector('tbody tr')!.textContent).toContain('Balwinder')
    // A heading sorts its column: up, down (vendors without a rank stay last), then back to the preference order.
    const head = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('thead button.ui-sort')].find((item) => item.textContent === label)!
    await act(async () => head('Vendor code').click())
    expect(names()).toEqual(['Unranked Works', 'Alfa Auto', 'Saini Plating'])
    await act(async () => head('Rank').click())
    await act(async () => head('Rank').click())
    expect(names()).toEqual(['Saini Plating', 'Alfa Auto', 'Unranked Works'])
    await act(async () => head('Rank').click())
    expect(names()).toEqual(['Alfa Auto', 'Saini Plating', 'Unranked Works'])
    // Filters: OR within a field, AND across fields, shown as removable chips.
    const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim().startsWith(label))!
    await act(async () => button('Filter').click())
    const panel = () => document.querySelector('[role="dialog"][aria-label="Filters"]')!
    const type_ = panel().querySelector('section[aria-label="Type"]')!
    await act(async () => button('Other job work', type_).click())
    expect(names()).toEqual(['Saini Plating'])
    await act(async () => button('Job work', type_).click())
    expect(names()).toEqual(['Alfa Auto', 'Saini Plating'])
    await act(async () => button('Ranked', panel().querySelector('section[aria-label="Rank"]')!).click())
    expect(names()).toEqual(['Alfa Auto', 'Saini Plating'])
    expect(host.querySelector('[aria-label="Active filters"]')!.textContent).toContain('Type: Other job work')
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Remove Type: Other job work"]')!.click())
    expect(names()).toEqual(['Alfa Auto'])
    await act(async () => button('Clear all', host).click())
    expect(names()).toEqual(['Alfa Auto', 'Saini Plating', 'Unranked Works'])
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(document.querySelector('[role="dialog"][aria-label="Filters"]')).toBeNull()
    await type(host.querySelector<HTMLInputElement>('input[placeholder^="Search"]')!, 'zinc')
    expect(names()).toEqual(['Saini Plating'])
  })

  it('confirms deletion and shows why a vendor in use cannot be deleted', async () => {
    const fetcher = routed({ current: { ...vendor } })
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter initialEntries={['/director/vendors/VEN-008?tab=edit']}><TestDetail /></MemoryRouter>))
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
    expect(JSON.parse(String(request[1]!.body))).toEqual({ revision: 1 })
  })
})

// Route params must be supplied by Routes, not just by MemoryRouter's initial location.
function TestDetail() { return <Routes><Route path="/director/vendors/:code" element={<DirectorVendorsPage />} /></Routes> }
