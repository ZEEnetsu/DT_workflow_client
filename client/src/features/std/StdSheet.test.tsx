// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { StdOrderProvider } from './StdOrderScope'
import { StdSheet } from './StdSheet'
import type { StdView } from './std-api'

const profile: Profile = { user: { id: 'head', loginId: 'electrical', displayName: 'Electrical Head', roles: ['electrical'] }, permissions: ['std:read', 'std:import', 'std:approve', 'std:assign'], workspaces: [{ key: 'electrical', label: 'Electrical Head', path: '/electrical' }], comingSoon: [] }
const data: StdView = { order: { code: '5069', name: 'Press', status: 'Active', machineCount: 2, imported: false }, lines: [{
  id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 3, inStock: 1, orderQty: 5, revision: 2,
  approvedAt: '2026-11-17T10:00:00Z', approvedBy: 'Electrical Head', receivedQty: 0,
  part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker', shortForm: 'RLY', remarks: 'Internal note' },
}], vendors: [], dispatches: [], events: [] }
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.localStorage.clear()
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(String(url) === '/api/std/orders' ? { orders: [data.order] } : { updated: 1 }), { headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

/** The row's ⋮ menu, opened: its actions by name. */
const rowMenu = async (partNo: string) => {
  await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label="Actions for ${partNo}"]`)!.click())
  return (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.startsWith(label))!
}
const page = () => document.body.textContent ?? ''

const enter = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('adds a part with blank Description and zero required quantity', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Add part')!.click())
  const field = (name: string) => [...document.querySelectorAll<HTMLLabelElement>('dialog label')].find((label) => label.textContent?.includes(name))!.querySelector('input')!
  expect([...document.querySelectorAll<HTMLLabelElement>('dialog label')].find((label) => label.textContent?.includes('Description'))?.textContent).toContain('Optional')
  await enter(field('Assembly name'), 'Electrical')
  await enter(field('Model no.'), 'Z0')
  await enter(field('Make'), 'Maker')
  await enter(field('REQ QTY/MC'), '0')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent === 'Add part')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/orders/5069/lines'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ description: '', reqQtyPerMachine: 0 })
})

it('edits Description to blank and required quantity to zero with a reason', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const action = await rowMenu('5069-001-001')
  await act(async () => action('Edit part…').click())
  const field = (name: string) => [...document.querySelectorAll<HTMLLabelElement>('dialog label')].find((label) => label.textContent?.includes(name))!.querySelector('input')!
  await enter(field('Description'), '')
  await enter(field('REQ QTY/MC'), '0')
  await enter(field('Reason for correction'), 'Verified list')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent === 'Save part')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ reason: 'Verified list', rows: [{ changes: { description: '', reqQtyPerMachine: 0 } }] })
})

it('orders the Electrical identity and quantity columns, then saves a double-click Purchase assignment', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[{ id: 'buyer-1', name: 'Buyer One', loginId: 'buyer1', purchaseRoute: 'major' }]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => { await Promise.resolve() })
  expect([...document.querySelectorAll('thead th')].slice(0, 12).map((item) => item.textContent)).toEqual(['Part no.', 'Label No.', 'Description', 'Model no.', 'REQ QTY/MC', 'Make', 'IN STOCK', 'ORDER QTY', 'Assembly name', 'Remarks', 'Category', 'Purchase Person'])
  const cells = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')
  expect(cells[0].textContent).toBe('5069-001-001')
  expect([cells[1].textContent, cells[2].textContent, cells[3].textContent]).toEqual(['RLY', 'Relay', 'R1'])
  expect([cells[4].textContent, cells[5].textContent, cells[6].textContent, cells[7].textContent, cells[8].textContent]).toEqual(['3', 'Maker', '1', '5', 'Electrical'])
  expect(cells[9].textContent).toBe('Internal note')
  expect(cells[10].textContent).toBe('ELEC')
  // Part no. stays pinned while the sheet scrolls sideways.
  expect(cells[0].className).toContain('ui-name-col')
  const cell = cells[11]
  await act(async () => cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const option = [...document.querySelectorAll('[role="option"]')].find((item) => item.textContent?.includes('Buyer One'))!
  await act(async () => option.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(document.querySelector('tbody')?.textContent).toContain('Buyer One')
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Save (1)'))!.click())
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save changes')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ rows: [{ id: 'line-1', revision: 2, changes: { purchaseUserId: 'buyer-1', purchaseRoute: 'major' } }] })
})

it('explains why Purchase assignment is unavailable before quantity approval', async () => {
  const unapproved: StdView = { ...data, lines: [{ ...data.lines[0], approvedAt: undefined, approvedBy: undefined }] }
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={unapproved} accounts={[{ id: 'buyer-1', name: 'Buyer One', loginId: 'buyer1', purchaseRoute: 'major' }]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const cell = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[11]
  expect(cell.title).toContain('Approve the calculated order quantity')
  await act(async () => cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  expect(document.querySelector('[role="option"]')).toBeNull()
})

it('approves one unfilled row from its Approved by cell without a header bulk action', async () => {
  const unapproved: StdView = { ...data, lines: [{ ...data.lines[0], approvedAt: undefined, approvedBy: undefined }] }
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={unapproved} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  expect(document.querySelector('table button[aria-label="Approve 5069-001-001"]')).toBeTruthy()
  expect([...document.querySelectorAll('button')].some((button) => /^Approve \d+$/.test(button.textContent?.trim() ?? ''))).toBe(false)
  await act(async () => (document.querySelector('button[aria-label="Approve 5069-001-001"]') as HTMLButtonElement).click())
  expect(document.querySelector('dialog')?.textContent).toContain('3 required per machine × 2 machines − 1 in stock = 5 to order')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent === 'Approve part')!.click())
  const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/line-1/approve'))!
  expect(JSON.parse(request[1].body)).toEqual({ revision: 2 })
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('approve-batch'))).toBe(false)
})

it('explains when no active Purchase account can be selected', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  expect(document.querySelector('[role="note"]')?.textContent).toContain('No active Purchase account')
  const cell = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[11]
  expect(cell.title).toContain('No active Purchase account')
  await act(async () => cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  expect(document.querySelector('[role="option"]')).toBeNull()
})

it('offers label editing but blocks deletion after a purchase order is sent', async () => {
  const sent: StdView = { ...data, lines: [{ ...data.lines[0], poSentAt: '2026-11-18T10:00:00Z', poNumber: 'PO-26-00001' }] }
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={sent} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const action = await rowMenu('5069-001-001')
  const edit = action('Edit Label No. and Remarks…')
  const remove = action('Delete from this order…')
  expect(edit.disabled).toBe(false)
  expect(remove.disabled).toBe(true)
  expect(remove.textContent).toContain('PO sent')
  const cells = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')
  expect(cells[1].tabIndex).toBe(0)
  expect(cells[9].tabIndex).toBe(0)
  expect(cells[2].tabIndex).toBe(-1)
  await act(async () => edit.click())
  expect(document.querySelector('dialog')?.textContent).toContain('Only Label No. and Remarks can change')
  expect(document.querySelector('dialog input[type="number"]')).toBeNull()
  const remarks = document.querySelector<HTMLTextAreaElement>('dialog textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(remarks, 'Updated note\nwith detail')
    remarks.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((item) => item.textContent === 'Save part')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ reason: '', rows: [{ changes: { remarks: 'Updated note\nwith detail' } }] })
})

it('clears Label No. after PO send without requiring a reason', async () => {
  const sent: StdView = { ...data, lines: [{ ...data.lines[0], poSentAt: '2026-11-18T10:00:00Z', poNumber: 'PO-26-00001' }] }
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={sent} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const short = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[1]
  await act(async () => short.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const input = short.querySelector<HTMLInputElement>('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Save (1)'))!.click())
  expect(document.querySelector('dialog')?.textContent).toContain('Label No.')
  expect(document.querySelector('dialog')?.textContent).toContain('RLY')
  expect(document.querySelector('dialog textarea')).toBeNull()
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save changes')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ reason: '', rows: [{ changes: { shortForm: '' } }] })
})

it('saves a stock-only sheet correction without requiring a reason', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const stock = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[6]
  await act(async () => stock.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const input = stock.querySelector<HTMLInputElement>('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Save (1)'))!.click())
  expect(document.querySelector('dialog')?.textContent).toContain('Reason for stock correction (optional)')
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save changes')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ reason: '', rows: [{ changes: { inStock: 2 } }] })
})

it('names each STD category in plain words: a type is not a warning', async () => {
  const lines = (['ELEC', 'PNEU', 'MECH'] as const).map((category, index) => ({ ...data.lines[0], id: `line-${index}`, part: { ...data.lines[0].part, id: `catalog-${index}`, partNo: `5069-001-00${index + 1}`, category } }))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const cells = [...document.querySelectorAll('tbody td:nth-child(11)')]
  expect(cells.map((cell) => cell.textContent)).toEqual(['ELEC', 'PNEU', 'MECH'])
  expect(cells.some((cell) => cell.querySelector('.ui-status, .ui-mark'))).toBe(false)
})

it('filters unreceived and partially received parts without hiding Pending orders', async () => {
  const part = (id: number, changes: Partial<StdView['lines'][number]>) => ({
    ...data.lines[0], ...changes, id: `line-${id}`,
    part: { ...data.lines[0].part, id: `catalog-${id}`, partNo: `5069-001-00${id}` },
  })
  const lines = [
    part(1, { approvedAt: undefined, poSentAt: undefined, receivedQty: 0 }),
    part(2, { poSentAt: '2026-11-18T10:00:00Z', receivedQty: 2 }),
    part(3, { poSentAt: '2026-11-18T10:00:00Z', receivedQty: 5 }),
    part(4, { orderQty: 0, receivedQty: 0 }),
  ]
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => [...document.querySelectorAll('button')].find((button) => button.textContent?.startsWith('Filter'))!.click())
  const status = document.querySelector('section[aria-label="Status"]')!
  const option = (label: string) => [...status.querySelectorAll('button')].find((button) => button.querySelector('span')?.textContent === label) as HTMLButtonElement
  expect(option('Pending orders')).toBeTruthy()
  expect(option('Not received').textContent).toContain('2')
  await act(async () => option('Not received').click())
  expect([...document.querySelectorAll('tbody tr')].filter((row) => row.querySelectorAll('td').length > 1).map((row) => row.querySelector('td')?.textContent)).toEqual(['5069-001-001', '5069-001-002'])
  expect(page()).toContain('Not received')
})

it('leaves middle-click auto-scroll available and Escape clears cell selection without losing drafts', async () => {
  const lines = [data.lines[0], { ...data.lines[0], id: 'line-2', part: { ...data.lines[0].part, id: 'catalog-2', partNo: '5069-001-002' } }]
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const cells = [...document.querySelectorAll('tbody tr')].filter((row) => row.querySelectorAll('td').length > 1).map((row) => row.querySelectorAll('td')[6])
  const middle = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1 })
  await act(async () => cells[0].dispatchEvent(middle))
  expect(middle.defaultPrevented).toBe(false)
  expect(page()).not.toContain('cells selected')

  await act(async () => cells[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const input = cells[0].querySelector<HTMLInputElement>('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await act(async () => cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })))
  expect(page()).toContain('1 cell selected')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(page()).not.toContain('cell selected')
  await act(async () => cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })))
  await act(async () => cells[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ctrlKey: true })))
  expect(page()).toContain('2 cells selected')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(page()).not.toContain('cells selected')
  expect([...document.querySelectorAll('button')].some((item) => item.textContent?.includes('Save (1)'))).toBe(true)
})

const two = (): StdView => ({ ...data, lines: [
  { ...data.lines[0], approvedAt: undefined, approvedBy: undefined },
  { ...data.lines[0], id: 'line-2', part: { ...data.lines[0].part, id: 'catalog-2', partNo: '5069-001-002' } },
] })
const partRows = () => [...document.querySelectorAll('tbody tr')].filter((row) => row.querySelectorAll('td').length > 1).map((row) => row.querySelector('td b')?.textContent)

it('sorts parts into tabs by what the Electrical Head does next', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={two()} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs.map((tab) => tab.textContent)).toEqual(['All2', 'To approve1', 'To route1', 'With Purchase0', 'Delayed0', 'Done0'])
  expect(partRows()).toEqual(['5069-001-001', '5069-001-002'])
  await act(async () => tabs[1].click())
  expect(partRows()).toEqual(['5069-001-001'])
  await act(async () => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2].click())
  expect(partRows()).toEqual(['5069-001-002'])
})

it('opens part details from the part number and approves from there', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={two()} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Open 5069-001-001 details"]')!.click())
  const details = document.querySelector('[aria-label="5069-001-001 details"]')!
  expect(details.textContent).toContain('Where it stands')
  expect(details.textContent).toContain('Awaiting approval')
  await act(async () => [...details.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Approve…')!.click())
  expect(document.querySelector('dialog')?.textContent).toContain('3 required per machine × 2 machines − 1 in stock = 5 to order')
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent === 'Approve part')!.click())
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/lines/line-1/approve'))).toBe(true)
})

it('uploads the STD list from the ⋯ menu', async () => {
  const onUpload = vi.fn()
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={onUpload} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const input = document.querySelector<HTMLInputElement>('input[aria-label="STD list file"]')!
  const picked = vi.spyOn(input, 'click').mockImplementation(() => {})
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="More for STD sheet"]')!.click())
  expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(expect.arrayContaining(['Upload STD list…', 'Numbered list', 'Sheet history']))
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent === 'Upload STD list…')!.click())
  expect(picked).toHaveBeenCalled()
  const file = new File(['x'], 'STD 5069.xlsx')
  Object.defineProperty(input, 'files', { value: [file] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(onUpload).toHaveBeenCalledWith(file)
})

it('sorts by a heading in one list, and selects an editable column from its heading menu', async () => {
  const lines = [
    { ...data.lines[0], orderQty: 5 },
    // Sorted by the quantity the cell shows: 1 per machine × 2 machines − 1 in stock = 1, before 3 × 2 − 1 = 5.
    { ...data.lines[0], id: 'line-2', reqQtyPerMachine: 1, orderQty: 9, part: { ...data.lines[0].part, id: 'catalog-2', partNo: '5069-001-002', assemblyName: 'Panel' } },
  ]
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const groups = () => [...document.querySelectorAll('tbody tr')].filter((row) => row.querySelectorAll('td').length === 1).length
  const head = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('thead button.ui-sort')].find((item) => item.textContent === label)!
  expect(groups()).toBe(2)
  expect(partRows()).toEqual(['5069-001-001', '5069-001-002'])
  // A press on a heading sorts, and the assembly groups give way to one list.
  await act(async () => head('ORDER QTY').click())
  expect(partRows()).toEqual(['5069-001-002', '5069-001-001'])
  expect(groups()).toBe(0)
  expect(page()).not.toContain('selected')
  // The ▾ beside an editable heading selects the whole column.
  const menu = document.querySelector<HTMLButtonElement>('button[aria-label="IN STOCK: sort or select the column"]')!
  for (const type of ['mousedown', 'mouseup', 'click']) await act(async () => { menu.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })) })
  const select = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === 'Select the whole column')!
  for (const type of ['mousedown', 'mouseup', 'click']) await act(async () => { select.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })) })
  expect(page()).toContain('2 cells selected')
})
