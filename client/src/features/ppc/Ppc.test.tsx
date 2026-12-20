// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { AppState } from '../../domain/types'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { readTable } from '../../shared/sheet/sheet-export'
import { sortRows } from '../../shared/sheet/sort'
import { PpcPage } from './Ppc'

const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

/** Every planned part starts without a route; mfg-03 was due in October 2025 and is still out. */
function seed(): AppState {
  const state = createSeedState()
  return { ...state, parts: state.parts.map((part) => ({ ...part, quality: undefined, ppc: part.id === 'mfg-03'
    ? { route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], winningVendorCode: 'VEN-002', orderSentAt: '2025-09-20T05:00:00.000Z', poNumber: 'PO-25-00011', deliveryStatus: 'Ordered' as const,
      quotes: [{ vendorCode: 'VEN-002', price: '1200', expectedDate: '2025-10-05' }] }, vendorHistory: [{ archivedAt: '2025-09-18T05:00:00.000Z', archivedBy: 'Rahul Mehta', reason: 'Quality reject' as const, flow: { ...defaultVendorFlow(), winningVendorCode: 'VEN-002', poNumber: 'PO-25-00002' } }] }
    : { route: 'Unassigned' as const } })) } as AppState
}

let host: HTMLDivElement, root: Root
const scroll = Element.prototype.scrollIntoView
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { ...globalThis.CSS, escape: (value: string) => value.replace(/["\\]/g, '\\$&') } })
  Element.prototype.scrollIntoView = () => undefined
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  const state = seed()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => response(url.startsWith('/api/notifications') ? { unread: 0, items: [] } : state)))
  await act(async () => root.render(<MemoryRouter initialEntries={['/ppc']}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady><PpcPage /></DemoProvider></AuthProvider></MemoryRouter>))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); Element.prototype.scrollIntoView = scroll })

const fire = async (target: EventTarget, type: string) => act(async () => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1 })) })
const settle = async () => act(async () => { await new Promise((done) => setTimeout(done, 5)) })
const press = async (target: Element) => { for (const type of ['mousedown', 'mouseup', 'click']) await fire(target, type); await settle() }
const routes = () => [...host.querySelectorAll<HTMLElement>('td[data-cell$="::route"]')]
const list = () => document.querySelector('[role="listbox"]')
const choose = async (label: string) => press([...document.querySelectorAll('[role="option"]')].find((item) => item.textContent === label)!)
const tab = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith(label))!
const heading = (label: string) => [...host.querySelectorAll('th')].find((cell) => cell.textContent?.startsWith(label))!
const names = () => [...host.querySelectorAll('.ui-part-text button')].map((item) => item.textContent)

describe('Production planning sheet', () => {
  it('opens the route list with one press, and a second press closes it', async () => {
    const cell = routes().find((item) => item.textContent === 'Choose route')!
    await press(cell)
    expect(list()).not.toBeNull()
    await press(cell)
    expect(list()).toBeNull()
    await press(cell)
    await choose('In-house')
    expect(cell.textContent).toContain('In-house')
    expect(document.querySelector('[aria-label="Unsaved sheet changes"]')?.textContent).toContain('1 unsaved')
  })

  it('opens one list for every cell of a drag and fills them all', async () => {
    const [first, second, third] = routes().filter((item) => item.textContent === 'Choose route')
    await fire(first, 'mousedown')
    for (const cell of [second, third]) await fire(cell, 'mouseover')
    expect(list()).toBeNull()
    await fire(third, 'mouseup')
    await settle()
    expect(list()?.textContent).toContain('Sets 3 selected parts')
    await choose('Vendor')
    expect([first, second, third].map((cell) => cell.textContent)).toEqual(['Vendor', 'Vendor', 'Vendor'])
    // The next press is about one cell again.
    await press(first)
    expect(list()?.textContent).not.toContain('selected parts')
  })

  it('does not open the list of a locked cell', async () => {
    await press(host.querySelector('[data-cell="mfg-03::route"]')!)
    expect(list()).toBeNull()
  })

  it('sorts up, down and back to the assemblies, with the assembly beside the number while sorted', async () => {
    const original = names(), groups = host.querySelectorAll('td[colspan="12"]').length
    expect(groups).toBeGreaterThan(0)
    const numbers = () => [...host.querySelectorAll('tbody tr')].map((row) => Number(row.querySelectorAll('td')[5]?.textContent)).filter((value) => !Number.isNaN(value))
    await press(heading('Per machine').querySelector('button')!)
    expect(heading('Per machine').getAttribute('aria-sort')).toBe('ascending')
    expect(numbers()).toEqual([...numbers()].sort((a, b) => a - b))
    expect(host.querySelectorAll('td[colspan="12"]')).toHaveLength(0)
    expect(host.querySelector('.ui-part-text small [hidden]')).toBeNull()
    await press(heading('Per machine').querySelector('button')!)
    expect(numbers()).toEqual([...numbers()].sort((a, b) => b - a))
    await press(heading('Per machine').querySelector('button')!)
    expect(heading('Per machine').hasAttribute('aria-sort')).toBe(false)
    expect(names()).toEqual(original)
  })

  it('selects a whole column from its heading menu', async () => {
    await press(heading('Route').querySelector('[aria-haspopup="menu"]')!)
    await press([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Select the whole column')!)
    const open = routes().filter((item) => item.textContent === 'Choose route').length
    expect(document.querySelector('[aria-label="Sheet pages"]')?.textContent).toContain(`${open} cells selected`)
  })

  it('folds an assembly, and the Excel file still has all of its parts', async () => {
    const all = names()
    await press(host.querySelector('.ui-group-row button')!)
    expect(names().length).toBeLessThan(all.length)
    let cells = 0
    vi.stubGlobal('fetch', vi.fn(async (_: string, init?: RequestInit) => { cells = JSON.parse(String(init?.body)).rows.filter((row: object) => 'cells' in row).length; return new Response('{}', { status: 500 }) }))
    await press(document.querySelector('button[title^="Download"]')!)
    await settle()
    expect(cells).toBe(all.length)
    expect(names().length).toBeLessThan(all.length)
  })

  it('filters by its tabs and keeps every Excel column of the merged cells', async () => {
    await press(tab('Late'))
    expect(tab('Late').textContent).toBe('Late1')
    expect(names()).toHaveLength(1)
    const sheet = readTable(host.querySelector('table')!)
    expect(sheet.columns).toEqual(['Part no.', 'Preview', 'Part name', 'Assembly', 'Route', 'Priority', 'Current status', 'Quality', 'Next step', 'Per machine', 'Batch qty', 'Delivery due', 'Received on', 'Delay', 'Material', 'Drawing'])
    const row = sheet.rows.find((item) => 'cells' in item) as { cells: unknown[] }
    expect(row.cells.slice(0, 8)).toEqual([expect.stringMatching(/^5069-/), expect.anything(), names()[0], expect.any(String), 'Vendor', expect.any(String), 'Delayed', null].map((value, index) => index === 1 ? row.cells[1] : value))
    expect(row.cells[11]).toBe('5 Oct')
    expect(row.cells[13]).toMatch(/^\d+ days late$/)
  })

  it('opens a part by its name, with its earlier orders in their own tab', async () => {
    await press(host.querySelector('button[aria-label^="Open 5069-003-001 "]') ?? host.querySelector('[data-cell="mfg-03::route"]')!.closest('tr')!.querySelector('.ui-part-text button')!)
    const panel = document.querySelector('[data-row-editor]')!
    expect(panel.textContent).toContain('PO-25-00011')
    await press(tab('Earlier orders'))
    expect(panel.textContent).toContain('PO-25-00002')
    expect(panel.textContent).toContain('Quality reject')
  })

  it('opens the sheet history from the page menu', async () => {
    await press(document.querySelector('[aria-label="More for Production planning"]')!)
    await press([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Sheet history')!)
    expect(document.querySelector('[aria-label="Sheet history"]')).not.toBeNull()
  })
})

describe('sorting rows', () => {
  const rows = ['M10', '', 'M2', '—', 'm2 b'].map((value) => ({ value }))
  it('reads numbers inside words and keeps empty values last both ways', () => {
    expect(sortRows(rows, { value: (row) => row.value }, false).map((row) => row.value)).toEqual(['M2', 'm2 b', 'M10', '', '—'])
    expect(sortRows(rows, { value: (row) => row.value }, true).map((row) => row.value)).toEqual(['M10', 'm2 b', 'M2', '', '—'])
  })
  it('follows a fixed order, with unknown values after it', () => {
    const priorities = ['Normal', 'Urgent', 'Other', 'High'].map((value) => ({ value }))
    expect(sortRows(priorities, { value: (row) => row.value, order: ['Urgent', 'High', 'Normal'] }, false).map((row) => row.value)).toEqual(['Urgent', 'High', 'Normal', 'Other'])
  })
})
