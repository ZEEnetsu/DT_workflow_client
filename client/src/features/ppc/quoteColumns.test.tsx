// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import type { ArchivedOrder, Part, VendorFlow } from '../../domain/types'
import { acceptsChoices } from '../../shared/sheet/useSheet'
import { quoteColumns, quoteSummary } from './quoteColumns'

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
    const moved = column('vendors').set(dated, 'VEN-006')
    expect(moved.ppc.vendor).toMatchObject({ selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', quotes: [{ vendorCode: 'VEN-006', price: '', expectedDate: '2026-11-20' }] })
    // Without a vendor there is nothing to date.
    expect(due.applies!(direct({ selectedVendorCodes: [], winningVendorCode: undefined }))).toBe(false)
    expect(renderToStaticMarkup(<>{column('winner').display!(direct({ selectedVendorCodes: [], winningVendorCode: undefined }))}</>)).toContain('Choose the vendor')
    expect(column('winner').lockReason!(chosen, unsaved)).toContain('enter the delivery date')
  })

  it('locks the vendor and date once a direct order\'s PO went out', () => {
    const ordered = direct({ ...sent, quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] })
    expect(column('winner.date').lockReason!(ordered, ordered)).toMatch(/final/)
    expect(column('vendors').lockReason!(ordered, ordered)).toMatch(/final/)
  })

  it('takes one vendor for a direct order and up to five for an RFQ, keeping those who had the RFQ', () => {
    const vendors = column('vendors')
    expect(vendors.multiple!.max).toBeTypeOf('function')
    expect(acceptsChoices(vendors, direct({ winningVendorCode: undefined }), 'VEN-001')).toBe(true)
    expect(acceptsChoices(vendors, direct({ winningVendorCode: undefined }), 'VEN-001, VEN-003')).toBe(false)
    expect(acceptsChoices(vendors, quoted, 'VEN-001, VEN-002, VEN-003, VEN-004, VEN-005')).toBe(true)
    expect(acceptsChoices(vendors, quoted, 'VEN-001, VEN-002, VEN-003, VEN-004, VEN-005, VEN-006')).toBe(false)
    expect(acceptsChoices(vendors, quoted, 'VEN-001, VEN-003')).toBe(false)
    expect(vendors.multiple!.locked!(quoted, 'VEN-001')).toBe('RFQ sent 01 Oct 2026')
    expect(vendors.get(column('vendors').set(unsaved, 'VEN-003, VEN-001'))).toBe('VEN-003, VEN-001')
    // A vendor taken away leaves no quotation behind.
    expect(vendors.set(quoted, 'VEN-001').ppc.vendor!.quotes.map((quote) => quote.vendorCode)).toEqual(['VEN-001'])
  })

  it('sums up the quotes: priced, the lowest, and every vendor for Excel', () => {
    expect(quoteSummary(quoted, state.vendors)).toMatchObject({ codes: ['VEN-001', 'VEN-002'], priced: ['VEN-001', 'VEN-002'], lowest: 480 })
    const every = quoteSummary(withFlow({ ...quoted.ppc.vendor!, selectedVendorCodes: ['VEN-001', 'VEN-002', 'VEN-003'] }), state.vendors).every
    expect(every.split('; ')).toHaveLength(3)
    expect(every).toContain('20 Nov 2026')
    expect(every).toContain('no price')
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
    for (const key of ['sourcing', 'vendors', 'winner']) expect(column(key).lockReason!(won, won), key).toBe(lock)
    expect(column('winner.date').lockReason!(won, won)).toBeNull()
    // A winner picked in this session but not saved can still be changed.
    expect(column('winner').lockReason!(won, quoted)).toBeNull()
    expect(column('sourcing').lockReason!(won, quoted)).toBeNull()
  })

  it('locks a saved direct order\'s vendor', () => {
    const chosen = direct({ quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '' }] })
    expect(column('vendors').lockReason!(chosen, chosen)).toBe(lock)
    expect(column('sourcing').lockReason!(chosen, chosen)).toBe(lock)
    expect(column('winner.date').lockReason!(chosen, chosen)).toBeNull()
  })

  it('tags a vendor the Director cancelled on this part before, among the options and in the cell', () => {
    const cancelled: ArchivedOrder = { flow: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], winningVendorCode: 'VEN-001' }, archivedAt: '2026-10-08T00:00:00.000Z', archivedBy: 'Director', reason: 'Cancelled', cancellation: { id: 'c1', kind: 'Winner', vendorCode: 'VEN-001', reason: 'Wrong vendor', by: 'Director', byId: 'd' } }
    const part = { ...unsaved, ppc: { ...unsaved.ppc, vendorHistory: [cancelled] } }
    const option = (code: string) => renderToStaticMarkup(<>{column('vendors').renderOption!(code, part)}</>)
    expect(option('VEN-001')).toContain('Cancelled earlier')
    expect(option('VEN-003')).not.toContain('Cancelled earlier')
    // Only the cancelled vendor is named in the cell.
    const cell = renderToStaticMarkup(<>{column('vendors').display!(part)}</>)
    expect(cell).toContain('Cancelled earlier: ')
    expect(cell.match(/Cancelled earlier: ([^<]*)/)![1].split(', ')).toHaveLength(1)
  })
})

describe('quotation sheet: partial ordering', () => {
  it('orders part of the quantity: blank is all, a number leaves the rest to order or adds spare, final once sent', () => {
    const qty = column('poQty')
    const text = (part: Part) => renderToStaticMarkup(<>{qty.display!(part)}</>)
    // mfg-03 needs 2 pieces.
    expect(qty.get(quoted)).toBe('')
    expect(text(quoted)).toContain('All 2')
    const part = qty.set(quoted, '1')
    expect(part.ppc.vendor!.poQty).toBe(1)
    expect(text(part)).toContain('1 stay to order')
    expect(text(qty.set(quoted, '3'))).toContain('1 spare')
    expect(qty.set(part, '').ppc.vendor!.poQty).toBeUndefined()
    const sentPart = direct({ ...sent, quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] })
    expect(qty.lockReason!(sentPart, sentPart)).toMatch(/final/)
  })

  it('shows what earlier purchase orders of the part cover', () => {
    const earlier = { ...defaultVendorFlow(), ...sent, sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], winningVendorCode: 'VEN-002', orderQty: 1 }
    const rest: Part = { ...quoted, ppc: { ...quoted.ppc, portions: [earlier], vendor: { ...quoted.ppc.vendor!, orderQty: 1 } } }
    const html = renderToStaticMarkup(<>{column('poQty').display!(rest)}</>)
    expect(html).toContain('All 1')
    expect(html).toContain('1 on order earlier')
  })
})
