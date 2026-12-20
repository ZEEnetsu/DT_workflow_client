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
    part(1, { rfqSentAt: '2026-10-01T09:00:00Z', quote: { price: '900', expectedDate: '2026-11-01' }, winner: true, winnerChosenAt: '2026-10-03T00:00:00Z', poNumber: 'PO-26-00004', orderSentAt: '2026-10-04T00:00:00Z', deliveryStage: 'Received', dueDate: '2026-11-01', receivedDate: '2026-10-09' }),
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
    // KPIs: 3 asked, 2 quoted (67%), 1 won of 2 decided (50%), 1 PO, ₹1,800 ordered, 1 of 1 received.
    expect([kpi('Parts asked'), kpi('Quotes returned'), kpi('Won'), kpi('Purchase orders'), kpi('Order value')]).toEqual(['3', '2', '1', '1', '₹1,800'])
    expect(host.textContent).toContain('1 / 1Received0 on order · 0 delayed')
    expect(host.textContent).toContain('67% response')
    expect(host.textContent).toContain('50% win rate')
    // Contact, ratings and machines are all visible.
    expect(host.textContent).toContain('Gurmeet Singh')
    expect(host.querySelector('a[href="tel:+919811122233"]')?.textContent).toBe('+91 98111 22233')
    expect(host.querySelector('figure [aria-label="Quality: 9 out of 10"]')).not.toBeNull()
    const tile = (name: string) => [...host.querySelectorAll('dt')].find((item) => item.textContent === name)?.nextElementSibling?.textContent
    expect([tile('VMC'), tile('CNC'), tile('Sheet metal')]).toEqual(['5', '1', '—'])
    // Each part's stage; another vendor's win reads as "Not selected".
    const rows = [...host.querySelectorAll('li')].filter((item) => item.querySelector('ol[aria-label="Progress with this vendor"]'))
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['5069-001-001', '5069-001-002', '5069-001-003'])
    expect(rows.map((row) => row.textContent?.match(/Received|Not selected|Asked/)?.[0])).toEqual(['Received', 'Not selected', 'Asked'])
    // A received order shows the day it was received in place of its due day.
    expect(rows[0].querySelector('small')?.textContent).toBe('received 09 Oct 2026')
    expect(rows[0].querySelector('[title="Received 09 Oct 2026"]')).not.toBeNull()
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
      part(1, { key: 'p1:PO-26-00009', quantity: 1, sourcing: 'Direct', quote: { price: '950', expectedDate: '2026-11-10' }, winner: true, poNumber: 'PO-26-00009', orderSentAt: '2026-10-12T00:00:00Z', deliveryStage: 'Delayed', dueDate: '2026-10-15', revisedDate: '2026-10-15' }),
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
    // The re-order is past its revised due day: Delayed on its row and in the receiving mix, the agreed day struck through.
    expect(rows[0].textContent).toContain('Delayed')
    expect(rows[0].querySelector('small')?.textContent).toBe('10 Nov 2026 by 15 Oct 2026')
    expect(rows[0].querySelector('small s')?.textContent).toBe('10 Nov 2026')
    expect(rows[0].querySelector('[title="Delayed · due 15 Oct 2026 (revised)"]')).not.toBeNull()
    expect(host.textContent).toContain('1 / 2Received0 on order · 1 delayed')
    expect(rows[1].querySelector('[title="Archived 11 Oct 2026"]')?.textContent).toBe('Archived · Quality reject')
    // Both orders count: two purchase orders, ₹950 + 2 × ₹900.
    expect([kpi('Purchase orders'), kpi('Order value')]).toEqual(['2', '₹2,750'])
    // One row per order, so React never sees a repeated key.
    expect(errors.mock.calls.flat().join(' ')).not.toContain('same key')
    errors.mockRestore()
  })

  it('does not stall a direct order sent without a price: value counts priced lines, mail shows quantities only', async () => {
    const unpriced: VendorProfileData = { ...profile,
      parts: [profile.parts[0], part(4, { sourcing: 'Direct', quote: { price: '', expectedDate: '2026-11-20' }, winner: true, winnerChosenAt: '2026-10-06T00:00:00Z', poNumber: 'PO-26-00011', orderSentAt: '2026-10-07T00:00:00Z', deliveryStage: 'Ordered' })],
      emails: [{ id: 'm2', partIds: ['p4'], vendorCode: 'VEN-003', kind: 'ORDER', poNumber: 'PO-26-00011', subject: 'Purchase order PO-26-00011 · Model 5070 #1 · 1 part', body: 'Quantities only', attachmentNames: [], actor: 'Rahul Mehta', at: '2026-10-07T00:00:00Z', mode: 'preview',
        lines: [{ partNo: '5069-001-004', partName: 'Plate 4', quantity: 2, expectedDate: '2026-11-20' }] }],
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(unpriced), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    await render('ppc')
    // Only the priced line adds to the order value, and the card says how many were priced.
    expect(kpi('Order value')).toBe('₹1,800')
    expect(host.textContent).toContain('1 of 2 priced')
    const row = [...host.querySelectorAll('li')].find((item) => item.querySelector('ol[aria-label="Progress with this vendor"]') && item.textContent?.includes('5069-001-004'))!
    expect(row.textContent).toContain('price not set · by 20 Nov 2026')
    // The price step is settled, so the pipeline moves on to delivery.
    const price = row.querySelector('li[title="Not on PO (quantities only)"]')!
    expect(price.textContent).toContain('Price')
    expect(price.getAttribute('data-state')).toBe('done')
    // The purchase order in the mail history has no price columns.
    await act(async () => tab('Mail history')!.click())
    await act(async () => (host.querySelector('button[aria-expanded]') as HTMLButtonElement).click())
    const table = host.querySelector('table')!
    expect([...table.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['#', 'Part', 'Assembly', 'Qty', 'Delivery'])
    expect(host.textContent).toContain('Quantities only')
    expect(table.textContent).not.toContain('₹')
  })

  it('shows an order the Director cancelled as Cancelled, outside the order and delivery counts', async () => {
    // PO-26-00007 to this vendor was cancelled on 12 Oct; p2's order, where another vendor won, was cancelled too.
    const cancelled: VendorProfileData = { ...profile,
      parts: [profile.parts[0],
        part(5, { key: 'p5:PO-26-00007', rfqSentAt: '2026-10-02T09:00:00Z', quote: { price: '700', expectedDate: '2026-10-10' }, winner: true, winnerChosenAt: '2026-10-03T00:00:00Z', poNumber: 'PO-26-00007', orderSentAt: '2026-10-04T00:00:00Z', deliveryStage: 'Delayed', dueDate: '2026-10-10', archived: true, archivedAt: '2026-10-12T00:00:00Z', archiveReason: 'Cancelled', cancelled: true }),
        part(2, { key: 'p2:2026-10-12T00:00:00Z', rfqSentAt: '2026-10-01T09:00:00Z', quote: { price: '400', expectedDate: '' }, otherWinner: true, archived: true, archivedAt: '2026-10-12T00:00:00Z', archiveReason: 'Cancelled' })],
      emails: [
        { id: 'm3', partIds: ['p5'], vendorCode: 'VEN-003', kind: 'CANCEL', poNumber: 'PO-26-00007', subject: 'Order cancelled · PO-26-00007', body: 'Stop all work', attachmentNames: [], actor: 'Director', at: '2026-10-12T00:00:00Z', mode: 'preview' },
        { id: 'm4', partIds: ['p6'], vendorCode: 'VEN-003', kind: 'WITHDRAW', subject: 'Quotation request withdrawn', body: 'Please do not quote', attachmentNames: [], actor: 'Director', at: '2026-10-11T00:00:00Z', mode: 'preview' },
      ],
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(cancelled), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    await render('ppc')
    // Only PO-26-00004 counts: one purchase order, ₹1,800, 1 of 1 received and nothing delayed.
    expect([kpi('Won'), kpi('Purchase orders'), kpi('Order value')]).toEqual(['2', '1', '₹1,800'])
    expect(host.textContent).toContain('1 / 1Received0 on order · 0 delayed')
    const rows = [...host.querySelectorAll('li')].filter((item) => item.querySelector('ol[aria-label="Progress with this vendor"]'))
    const row = rows.find((item) => item.textContent?.includes('5069-001-005'))!
    expect(row.textContent).toMatch(/^5069-001-005CancelledArchived/)
    expect(row.querySelector('small')?.textContent).toBe('cancelled 12 Oct 2026')
    expect(row.querySelector('li[title="Cancelled by the Director 12 Oct 2026"]')?.getAttribute('data-state')).toBe('failed')
    // The other vendor's order that was cancelled reads as not selected, archived.
    expect(rows.find((item) => item.textContent?.includes('5069-001-002'))!.textContent).toMatch(/^5069-001-002Not selectedArchived/)
    // The stage filter finds it, and Recent activity names the cancellation and the withdrawn RFQ.
    await act(async () => { const select = host.querySelector<HTMLSelectElement>('select[aria-label="Filter by stage"]')!; select.value = 'Cancelled'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(host.querySelectorAll('ol[aria-label="Progress with this vendor"]')).toHaveLength(1)
    const activity = [...host.querySelectorAll('section[aria-label="Recent activity"] li')].map((item) => item.querySelector('span.min-w-0')?.textContent)
    expect(activity.slice(0, 2)).toEqual(['Order PO-26-00007 cancelled', 'Quotation request withdrawn'])
  })
})
