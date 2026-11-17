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
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><StdOrderProvider><StdSheet data={data} head accounts={[{ id: 'buyer-1', name: 'Buyer One', loginId: 'buyer1' }]} selectedId={null} onOpen={() => {}} onUpload={() => {}} busy={false} onAction={async (action) => { await action(); return true }} /></StdOrderProvider></AuthProvider></MemoryRouter>))
  await act(async () => { await Promise.resolve() })
  expect([...document.querySelectorAll('thead th')].slice(0, 6).map((item) => item.textContent)).toEqual(['Part no.', 'Model no.', 'Assembly name', 'MECH/ELEC/PNEU', 'Description', 'Make'])
  const cell = document.querySelectorAll('tbody tr')[1].querySelectorAll('td')[14]
  await act(async () => cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  const option = [...document.querySelectorAll('[role="option"]')].find((item) => item.textContent?.includes('Buyer One'))!
  await act(async () => option.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(document.querySelector('tbody')?.textContent).toContain('Buyer One')
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Save (1)'))!.click())
  await act(async () => [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save changes')!.click())
  const saved = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/lines/batch'))!
  expect(JSON.parse(saved[1].body)).toMatchObject({ rows: [{ id: 'line-1', revision: 2, changes: { purchaseUserId: 'buyer-1' } }] })
})
