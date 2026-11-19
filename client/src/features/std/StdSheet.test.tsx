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
  part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Relay', modelNo: 'R1', make: 'Maker' },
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

it('puts part number first and saves a double-click Purchase assignment in one batch', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[{ id: 'buyer-1', name: 'Buyer One', loginId: 'buyer1' }]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => { await Promise.resolve() })
  expect([...document.querySelectorAll('thead th')].slice(0, 7).map((item) => item.textContent)).toEqual(['Part no.', 'Model no.', 'Description', 'Assembly name', 'Category', 'Make', 'RESPONSIBLE PERSON'])
  expect(document.querySelector('tbody tr:nth-child(2) td:nth-child(5) .bg-accent-soft')?.textContent).toBe('ELEC')
  const cell = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[6]
  await act(async () => cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const option = [...document.querySelectorAll('[role="option"]')].find((item) => item.textContent?.includes('Buyer One'))!
  await act(async () => option.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(document.querySelector('tbody')?.textContent).toContain('Buyer One')
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Save (1)'))!.click())
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save changes')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ rows: [{ id: 'line-1', revision: 2, changes: { purchaseUserId: 'buyer-1' } }] })
})

it('blocks and dims edit and delete after a purchase order is sent', async () => {
  const sent: StdView = { ...data, lines: [{ ...data.lines[0], poSentAt: '2026-11-18T10:00:00Z', poNumber: 'PO-26-00001' }] }
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={sent} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const edit = document.querySelector<HTMLButtonElement>('button[aria-label^="Edit 5069-001-001"]')!
  const remove = document.querySelector<HTMLButtonElement>('button[aria-label^="Delete 5069-001-001"]')!
  expect(edit.disabled).toBe(true)
  expect(remove.disabled).toBe(true)
  expect(edit.className).toContain('disabled:opacity-35')
  expect(edit.parentElement?.title).toContain('PO sent')
  expect(remove.parentElement?.title).toContain('PO sent')
})

it('saves a stock-only sheet correction without requiring a reason', async () => {
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} accounts={[]} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const stock = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[8]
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

it('uses a distinct theme chip for each STD category', async () => {
  const lines = (['ELEC', 'PNEU', 'MECH'] as const).map((category, index) => ({ ...data.lines[0], id: `line-${index}`, part: { ...data.lines[0].part, id: `catalog-${index}`, partNo: `5069-001-00${index + 1}`, category } }))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const chips = [...document.querySelectorAll('tbody td:nth-child(5) .inline-flex')]
  expect(chips.map((chip) => [chip.textContent, chip.className])).toEqual([
    ['ELEC', expect.stringContaining('bg-accent-soft')],
    ['PNEU', expect.stringContaining('bg-purple-soft')],
    ['MECH', expect.stringContaining('bg-warning-soft')],
  ])
})

it('leaves middle-click auto-scroll available and Escape clears cell selection without losing drafts', async () => {
  const lines = [data.lines[0], { ...data.lines[0], id: 'line-2', part: { ...data.lines[0].part, id: 'catalog-2', partNo: '5069-001-002' } }]
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={{ ...data, lines }} accounts={[]} onUpload={() => {}} busy={false} onAction={async () => true} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  const cells = [...document.querySelectorAll('tbody tr')].filter((row) => row.querySelectorAll('td').length > 1).map((row) => row.querySelectorAll('td')[8])
  const middle = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1 })
  await act(async () => cells[0].dispatchEvent(middle))
  expect(middle.defaultPrevented).toBe(false)
  expect(document.querySelector('section[aria-label="STD main sheet"]')?.textContent).not.toContain('cells selected')

  await act(async () => cells[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const input = cells[0].querySelector<HTMLInputElement>('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await act(async () => cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })))
  expect(document.querySelector('section[aria-label="STD main sheet"]')?.textContent).toContain('1 cell selected')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(document.querySelector('section[aria-label="STD main sheet"]')?.textContent).not.toContain('cell selected')
  await act(async () => cells[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })))
  await act(async () => cells[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ctrlKey: true })))
  expect(document.querySelector('section[aria-label="STD main sheet"]')?.textContent).toContain('2 cells selected')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(document.querySelector('section[aria-label="STD main sheet"]')?.textContent).not.toContain('cells selected')
  expect([...document.querySelectorAll('button')].some((item) => item.textContent?.includes('Save (1)'))).toBe(true)
})
