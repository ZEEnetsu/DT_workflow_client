// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VendorProfile } from './VendorProfile'
import type { VendorProfileData } from '../director/vendors-api'

const vendor = {
  code: 'VEN-003', revision: 2, name: 'Northstar Machining', email: 'rfq@northstar.example', phone: '+91 98765 10003', gstNumber: '06AABCN1234F1Z9', city: 'Faridabad', address: 'Plot 7',
  categories: ['Job work' as const], contactPerson: 'Gurmeet Singh', alternatePhone: '+91 98111 22233', preferenceRank: 2, machines: { VMC: 5, CNC: 1 }, qualityRating: 9, deliveryRating: 8, remarks: 'Night shift available',
}
const part = (n: number, extra: Partial<VendorProfileData['parts'][number]>) => ({ key: `p${n}`, partId: `p${n}`, machineCode: n > 2 ? '5070' : '5069', machineName: n > 2 ? 'Rotary Station' : 'Bolt Press', partNo: `5069-001-00${n}`, partName: `Plate ${n}`, assemblyName: 'Base', quantity: 2, priority: 'Normal' as const, sourcing: 'RFQ' as const, winner: false, otherWinner: false, ...extra })
const profile: VendorProfileData = {
  vendor,
  parts: [
    part(1, { rfqSentAt: '2026-10-01T09:00:00Z', quote: { price: '900', expectedDate: '2026-11-01' }, winner: true, winnerChosenAt: '2026-10-03T00:00:00Z', poNumber: 'PO-26-00004', orderSentAt: '2026-10-04T00:00:00Z', deliveryStatus: 'Delivered' }),
    part(2, { rfqSentAt: '2026-10-01T09:00:00Z', quote: { price: '400', expectedDate: '' }, otherWinner: true }),
    part(3, { rfqSentAt: '2026-10-02T09:00:00Z' }),
  ],
  emails: [{ id: 'm1', partIds: ['p1', 'p2'], vendorCode: 'VEN-003', kind: 'RFQ', subject: 'Request for quotation · Machine 5069 · 2 parts', body: 'Two parts', attachmentNames: [], actor: 'Rahul Mehta', at: '2026-10-01T09:00:00Z', mode: 'preview',
    lines: [{ partNo: '5069-001-001', partName: 'Plate 1', quantity: 2 }, { partNo: '5069-001-002', partName: 'Plate 2', quantity: 2 }] }],
  history: [{ id: 'h1', vendorCode: 'VEN-003', actor: 'Director', role: 'Director', at: '2026-10-02T10:00:00Z', reason: 'Vendor edited', changes: [{ field: 'qualityRating', before: 7, after: 9 }, { field: 'machines', before: 'VMC 4', after: 'VMC 5, CNC 1' }] }],
}

let host: HTMLDivElement, root: Root
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(profile), { status: 200, headers: { 'Content-Type': 'application/json' } })))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })
const render = async (mode: 'ppc' | 'director', path = '/v/VEN-003') => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/v/:code" element={<VendorProfile code="VEN-003" mode={mode} backTo="/v" />} /></Routes></MemoryRouter>))
  await flush()
}
const kpi = (label: string) => [...host.querySelectorAll('strong')].find((item) => item.nextElementSibling?.textContent === label)?.textContent
const tab = (label: string) => [...host.querySelectorAll('[role=tab]')].find((item) => item.textContent?.startsWith(label)) as HTMLButtonElement | undefined

describe('vendor profile', () => {
  it('shows PPC who the vendor is, how it performs and every part with its stage, without editing', async () => {
    await render('ppc')
    expect(host.querySelector('h1')?.textContent).toBe('Northstar Machining')
    expect(host.textContent).toContain('Rank #2')
    // KPIs: 3 asked, 2 quoted (67%), 1 won of 2 decided (50%), 1 PO, ₹1,800 ordered, 1 of 1 delivered.
    expect([kpi('Parts asked'), kpi('Quotes returned'), kpi('Won'), kpi('Purchase orders'), kpi('Order value')]).toEqual(['3', '2', '1', '1', '₹1,800'])
    expect(host.textContent).toContain('67% response')
    expect(host.textContent).toContain('50% win rate')
    // Contact, ratings and machines are all visible.
    expect(host.textContent).toContain('Gurmeet Singh')
    expect(host.querySelector('a[href="tel:+919811122233"]')?.textContent).toBe('+91 98111 22233')
    expect(host.querySelector('figure[aria-label="Quality: 9 out of 10"]')).not.toBeNull()
    const tile = (name: string) => [...host.querySelectorAll('dt')].find((item) => item.textContent === name)?.nextElementSibling?.textContent
    expect([tile('VMC'), tile('CNC'), tile('Sheet metal')]).toEqual(['5', '1', '—'])
    // Each part's stage; another vendor's win reads as "Not selected".
    const rows = [...host.querySelectorAll('li')].filter((item) => item.querySelector('ol[aria-label="Progress with this vendor"]'))
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['5069-001-001', '5069-001-002', '5069-001-003'])
    expect(rows.map((row) => row.textContent?.match(/Delivered|Not selected|Asked/)?.[0])).toEqual(['Delivered', 'Not selected', 'Asked'])
    // Filter to one project.
    await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent === '5070 · #1 · Rotary Station')!.click())
    expect(host.querySelectorAll('ol[aria-label="Progress with this vendor"]')).toHaveLength(1)
    // PPC cannot edit, delete or see the record history.
    expect(host.textContent).not.toContain('Edit details')
    expect(host.querySelector('button[aria-label="Delete Northstar Machining"]')).toBeNull()
    expect(tab('Change history')).toBeUndefined()
    // Mail: one combined RFQ for two parts opens into its lines.
    await act(async () => tab('Mail history')!.click())
    const mail = host.querySelector('button[aria-expanded]')!
    expect(mail.textContent).toContain('2 parts')
    await act(async () => (mail as HTMLButtonElement).click())
    expect(host.querySelector('table')?.textContent).toContain('5069-001-002')
  })

  it('gives the Director editing, deleting and a readable change history', async () => {
    await render('director', '/v/VEN-003?tab=history')
    expect(host.textContent).toContain('Edit details')
    expect(host.querySelector('button[aria-label="Delete Northstar Machining"]')).not.toBeNull()
    expect(tab('Change history')?.getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('Quality rating')
    expect(host.textContent).toContain('9/10')
    expect(host.textContent).toContain('VMC × 5, CNC × 1')
    await act(async () => tab('Edit details')!.click())
    expect(host.querySelector('form[aria-label="Vendor details editor"]')).not.toBeNull()
  })

  it('keeps an order a Quality re-order replaced as its own archived row', async () => {
    // Quality rejected 1 of p1's 2 pieces: PO-26-00004 was archived and PO-26-00009 re-orders the one piece.
    const reordered: VendorProfileData = { ...profile, parts: [
      part(1, { key: 'p1:PO-26-00009', quantity: 1, sourcing: 'Direct', quote: { price: '950', expectedDate: '2026-11-10' }, winner: true, poNumber: 'PO-26-00009', orderSentAt: '2026-10-12T00:00:00Z', deliveryStatus: 'In transit' }),
      part(1, { ...profile.parts[0], key: 'p1:PO-26-00004', archived: true, archivedAt: '2026-10-11T00:00:00Z', archiveReason: 'Quality reject' }),
    ] }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(reordered), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const errors = vi.spyOn(console, 'error')
    await render('ppc')
    const rows = [...host.querySelectorAll('li')].filter((item) => item.querySelector('ol[aria-label="Progress with this vendor"]'))
    expect(rows.map((row) => [row.querySelector('strong')?.textContent, row.getAttribute('data-archived'), row.textContent?.match(/Qty \d+/)?.[0]])).toEqual([
      ['5069-001-001', 'false', 'Qty 1'],
      ['5069-001-001', 'true', 'Qty 2'],
    ])
    expect(rows[0].textContent).not.toContain('Archived')
    expect(rows[1].querySelector('[title="Archived 11 Oct 2026"]')?.textContent).toBe('Archived · Quality reject')
    // Both orders count: two purchase orders, ₹950 + 2 × ₹900.
    expect([kpi('Purchase orders'), kpi('Order value')]).toEqual(['2', '₹2,750'])
    // One row per order, so React never sees a repeated key.
    expect(errors.mock.calls.flat().join(' ')).not.toContain('same key')
    errors.mockRestore()
  })
})
