// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { ArchivedOrder, Part, VendorFlow } from '../../domain/types'
import { quoteColumns } from './quoteColumns'

const state = createSeedState()
const columns = quoteColumns(state.vendors)
const column = (key: string) => columns.find((item) => item.key === key)!
const withFlow = (flow: Partial<VendorFlow>): Part => ({ ...state.parts.find((part) => part.id === 'mfg-03')!, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), ...flow } } })
const direct = (flow: Partial<VendorFlow> = {}) => withFlow({ sourcing: 'Direct', selectedVendorCodes: ['VEN-002'], winningVendorCode: 'VEN-002', ...flow })
const sent = { orderSentAt: '2026-10-05T00:00:00.000Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered', poNumber: 'PO-26-00001' } as const
// The saved row before any pending edit: nothing chosen yet.
const unsaved = withFlow({ selectedVendorCodes: ['VEN-001', 'VEN-002'] })
const asked = { rfqSentAt: '2026-10-01T00:00:00.000Z', rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00.000Z', 'VEN-002': '2026-10-01T00:00:00.000Z' } }
const quoted = withFlow({ selectedVendorCodes: ['VEN-001', 'VEN-002'], ...asked, quotes: [{ vendorCode: 'VEN-001', price: '500', expectedDate: '2026-11-20' }, { vendorCode: 'VEN-002', price: '480', expectedDate: '' }] })

describe('quotation sheet: direct orders without a price', () => {
  it('takes the delivery date for a chosen vendor before any price, and keeps it when the vendor changes', () => {
    const due = column('winner.date')
    const chosen = direct()
    expect(due.applies!(chosen)).toBe(true)
    expect(due.lockReason!(chosen, unsaved)).toBeNull()
    const dated = due.set(chosen, '2026-11-20')
    expect(dated.ppc.vendor).toMatchObject({ winningVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] })
    expect(typeof due.field === 'function' && due.field(dated)).toBe('Quote VEN-002 delivery')
    // A later price keeps the date, and a new date keeps the price.
    const priced = column('price.0').set(dated, '450')
    expect(due.set(priced, '2026-11-25').ppc.vendor!.quotes).toEqual([{ vendorCode: 'VEN-002', price: '450', expectedDate: '2026-11-25' }])
    const moved = column('vendor.0').set(dated, 'VEN-006')
    expect(moved.ppc.vendor).toMatchObject({ selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '', expectedDate: '2026-11-20' }] })
    // Without a vendor there is nothing to date.
    expect(due.applies!(direct({ selectedVendorCodes: [], winningVendorCode: undefined }))).toBe(false)
    expect(renderToStaticMarkup(<>{column('winner').display!(direct({ selectedVendorCodes: [], winningVendorCode: undefined }))}</>)).toContain('Choose the vendor')
    expect(column('winner').lockReason!(chosen, unsaved)).toContain('enter the delivery date')
  })

  it('keeps a direct order\'s price open after its PO went out; an RFQ order stays final', () => {
    const ordered = direct({ ...sent, quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] })
    expect(column('price.0').lockReason!(ordered, ordered)).toBeNull()
    expect(column('winner.date').lockReason!(ordered, ordered)).toMatch(/final/)
    expect(column('vendor.0').lockReason!(ordered, ordered)).toMatch(/final/)
    const rfq = withFlow({ ...sent, selectedVendorCodes: ['VEN-002'], rfqSentAt: '2026-10-01T00:00:00.000Z', rfqSentTo: { 'VEN-002': '2026-10-01T00:00:00.000Z' }, quotes: [{ vendorCode: 'VEN-002', price: '500', expectedDate: '2026-11-20' }], winningVendorCode: 'VEN-002' })
    expect(column('price.0').lockReason!(rfq, rfq)).toMatch(/final/)
  })

  it('starts a switch to Direct without a vendor, so choosing one is a separate step', () => {
    const switched = column('sourcing').set(quoted, 'Direct')
    expect(switched.ppc.vendor).toMatchObject({ sourcing: 'Direct', selectedVendorCodes: [], quotes: [], rfqSentTo: asked.rfqSentTo })
    expect(switched.ppc.vendor!.winningVendorCode).toBeUndefined()
  })
})

describe('quotation sheet: a chosen vendor is locked', () => {
  const lock = 'Chosen vendor — only the Director can cancel.'

  it('locks sourcing, vendors and the winner once the winner is saved; its price and date stay open until the PO', () => {
    const won = { ...quoted, ppc: { ...quoted.ppc, vendor: { ...quoted.ppc.vendor!, winningVendorCode: 'VEN-001' } } }
    for (const key of ['sourcing', 'vendor.0', 'vendor.2', 'winner']) expect(column(key).lockReason!(won, won), key).toBe(key === 'vendor.0' ? 'RFQ sent to this vendor on 01 Oct 2026.' : lock)
    expect(column('price.0').lockReason!(won, won)).toBeNull()
    expect(column('winner.date').lockReason!(won, won)).toBeNull()
    // A winner picked in this session but not saved can still be changed.
    expect(column('winner').lockReason!(won, quoted)).toBeNull()
    expect(column('sourcing').lockReason!(won, quoted)).toBeNull()
  })

  it('locks a saved direct order\'s vendor', () => {
    const chosen = direct({ quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '' }] })
    expect(column('vendor.0').lockReason!(chosen, chosen)).toBe(lock)
    expect(column('sourcing').lockReason!(chosen, chosen)).toBe(lock)
    expect(column('price.0').lockReason!(chosen, chosen)).toBeNull()
    expect(column('winner.date').lockReason!(chosen, chosen)).toBeNull()
  })

  it('tags a vendor the Director cancelled on this part before, among the options and in the cell', () => {
    const cancelled: ArchivedOrder = { flow: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], winningVendorCode: 'VEN-001' }, archivedAt: '2026-10-08T00:00:00.000Z', archivedBy: 'Director', reason: 'Cancelled', cancellation: { id: 'c1', kind: 'Winner', vendorCode: 'VEN-001', reason: 'Wrong vendor', by: 'Director', byId: 'd' } }
    const part = { ...unsaved, ppc: { ...unsaved.ppc, vendorHistory: [cancelled] } }
    const option = (code: string) => renderToStaticMarkup(<>{column('vendor.1').renderOption!(code, part)}</>)
    expect(option('VEN-001')).toContain('Cancelled earlier')
    expect(option('VEN-003')).not.toContain('Cancelled earlier')
    expect(renderToStaticMarkup(<>{column('vendor.0').display!(part)}</>)).toContain('Cancelled earlier')
    // Only the cancelled vendor: others on that archived order are not tagged.
    expect(renderToStaticMarkup(<>{column('vendor.1').display!(part)}</>)).not.toContain('Cancelled earlier')
  })
})
