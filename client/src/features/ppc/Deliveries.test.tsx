// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { AppState, DeliveryStatus } from '../../domain/types'
import { AuthProvider } from '../../state/auth'
import { DemoProvider } from '../../state/store'
import { DeliveriesPage } from './Deliveries'
import { MachiningPage } from './Machining'
import { PpcPage } from './Ppc'

const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'machinists:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
// 5069-004 is delivered and 5069-005 in transit, both on PO-26-00011 from Meridian Toolcraft.
function seed(): AppState {
  const state = createSeedState()
  const sent = (deliveryStatus: DeliveryStatus, expectedDate: string) => ({ route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], quotes: [{ vendorCode: 'VEN-002', price: '5200', expectedDate }], winningVendorCode: 'VEN-002', orderSentAt: '2026-10-01T05:00:00.000Z', poNumber: 'PO-26-00011', orderDate: '2026-10-01', deliveryStatus } })
  return { ...state, parts: state.parts.map((part) => part.id === 'mfg-05' ? { ...part, ppc: sent('In transit', '2099-01-20') } : part.id === 'mfg-04' ? { ...part, ppc: sent('Delivered', '2026-10-05') } : part) }
}

let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  // jsdom has no CSS.escape; the sheet engine uses it to find cells.
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { ...globalThis.CSS, escape: (value: string) => value.replace(/["\\]/g, '\\$&') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

async function render(page: ReactNode, path = '/ppc/deliveries') {
  const state = seed()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/mail/status' ? response({ mode: 'preview', redirectTo: null }) : response(state)))
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><DemoProvider initialState={state} initialReady>{page}</DemoProvider></AuthProvider></MemoryRouter>))
}
const fire = (target: Element, type: string) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: type === 'dblclick' ? 2 : 1 }))
async function choose(cell: string, option: string) {
  const target = host.querySelector(`[data-cell="${cell}"]`)!
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) await act(async () => fire(target, type))
  const item = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) => entry.textContent?.trim() === option)
  expect(item, `${option} in ${cell}`).toBeDefined()
  await act(async () => item!.click())
}
const footers = () => [...document.querySelectorAll('[aria-label="Unsaved sheet changes"]')].map((footer) => footer.textContent ?? '')
const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith(label))!

describe('Deliveries', () => {
  it('records a delivery on the shared PPC sheet: Production planning holds the same pending change', async () => {
    await render(<><DeliveriesPage /><PpcPage /></>)
    // Open shows the part still on its way; the PO heading counts both parts.
    expect(tab('Open').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('1 of 2 delivered')
    expect(host.querySelector('[data-part-row="mfg-04"]')).toBeNull()
    await choose('mfg-05::vendor.deliveryStatus', 'Delivered')
    // A forward step needs no reason, and both pages show the one pending cell.
    expect(footers()).toHaveLength(2)
    for (const footer of footers()) expect(footer).toContain('1 cell edited')
    expect(footers()[0]).toContain('initial entry or workflow progress')
  })

  it('asks for a reason to move a delivered part back', async () => {
    await render(<DeliveriesPage />)
    await act(async () => tab('Delivered').click())
    await choose('mfg-04::vendor.deliveryStatus', 'In transit')
    expect(footers()[0]).toContain('reason required')
    expect(document.querySelector('input[aria-label="Reason for changes"]')).not.toBeNull()
  })
})

describe('In-house machining', () => {
  it('sorts in-house parts into material queues and marks late material', async () => {
    await render(<MachiningPage />, '/ppc/machining?part=mfg-01')
    const count = (label: string) => tab(label).querySelector('span')?.textContent
    expect([count('To order'), count('Awaiting material'), count('Late material'), count('Ready to assign'), count('Assigned'), count('All')]).toEqual(['1', '1', '1', '0', '1', '3'])
    expect(host.querySelector('[data-part-row="mfg-01"]')?.getAttribute('data-selected')).toBe('true')
    expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toContain('Material late')
    expect(host.querySelector('[data-part-row="mfg-01"]')?.textContent).toMatch(/\dd late/)
    await act(async () => tab('Late material').click())
    expect([...host.querySelectorAll('[data-part-row]')].map((row) => row.getAttribute('data-part-row'))).toEqual(['mfg-01'])
  })
})
