import { describe, expect, it } from 'vitest'
import { createSeedState } from '../data/demo'
import { parseStored, readableChanges } from './history'
import { sheetHistory } from './model'
import { isQuoteField } from '../features/ppc/quoteColumns'
import type { AuditEvent, Change } from './types'

const state = createSeedState()
const part = state.parts.find((item) => item.id === 'mfg-04')!
const event = (changes: Partial<Change>[], extra: Partial<AuditEvent> = {}): AuditEvent =>
  ({ id: 'e', partId: part.id, actor: 'Rahul Mehta', role: 'PPC', at: '2026-10-05T09:00:00.000Z', reason: '', changes: changes as Change[], ...extra })
const rows = (changes: Partial<Change>[]) => readableChanges(event(changes), state).map(({ field, label, before, after, kind }) => ({ field, label, before, after, kind }))

describe('readable history', () => {
  it('splits a stored planning object into the sheet columns that changed, in words', () => {
    const before = { route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], rfqSubject: 's', rfqBody: 'b', quotes: [], orderDate: '', deliveryStatus: 'Not ordered' } }
    // The database hands objects back with its own key order; that alone is not a change.
    const after = { vendor: { quotes: [{ vendorCode: 'VEN-001', price: '9000', expectedDate: '2026-11-20' }], rfqBody: 'b', rfqSubject: 's', selectedVendorCodes: ['VEN-001', 'VEN-003'], winningVendorCode: 'VEN-001', orderDate: '', deliveryStatus: 'Not ordered' }, route: 'Vendor' }
    const split = rows([{ field: 'ppc', before: JSON.stringify(before), after: JSON.stringify(after) }])
    expect(split).toHaveLength(4)
    expect(split).toEqual(expect.arrayContaining([
      { field: 'RFQ vendors', label: 'RFQ vendors', before: 'Apex Precision Works', after: 'Apex Precision Works, Northstar Machining', kind: 'vendors' },
      { field: 'Winning vendor', label: 'Winning vendor', before: '—', after: 'Apex Precision Works', kind: 'vendors' },
      { field: 'Quote VEN-001 price', label: 'Apex Precision Works · quoted price', before: '—', after: '₹9,000', kind: 'money' },
      { field: 'Quote VEN-001 delivery', label: 'Apex Precision Works · quoted delivery', before: '—', after: '20 Nov 2026', kind: 'date' },
    ]))
    // Route changes read as the route, not as an object.
    expect(rows([{ field: 'ppc', before: '{"route":"Unassigned"}', after: '{"route":"In-house","material":{"supplier":"","price":"1200","orderDate":"","expectedDate":"","status":"Needed","assignedMachinist":""}}' }]))
      .toEqual(expect.arrayContaining([
        { field: 'Route', label: 'Route', before: 'Unassigned', after: 'In-house', kind: 'status' },
        { field: 'Raw material price', label: 'Raw material price', before: '—', after: '₹1,200', kind: 'money' },
      ]))
  })

  it('unwraps quoted text, names files and vendors, and keeps already readable entries', () => {
    expect(rows([{ field: 'partName', before: '"Bracket"', after: '"Bracket LH"' }, { field: 'quantity', before: '4', after: '6' }, { field: 'hardening', before: '""', after: '"45 HRC"' }])).toEqual([
      { field: 'Part name', label: 'Part name', before: 'Bracket', after: 'Bracket LH', kind: 'text' },
      { field: 'Required quantity', label: 'Required quantity', before: '4', after: '6', kind: 'text' },
      { field: 'Hardening', label: 'Hardening', before: '—', after: '45 HRC', kind: 'text' },
    ])
    expect(rows([{ field: 'drawing', before: JSON.stringify({ id: 'a', name: 'plate.pdf', type: 'PDF', attachedAt: '' }), after: JSON.stringify({ id: 'b', name: 'plate-rev-b.pdf', type: 'PDF', attachedAt: '' }) }])[0])
      .toMatchObject({ field: 'PDF drawing', before: 'plate.pdf', after: 'plate-rev-b.pdf', kind: 'file' })
    expect(rows([{ field: 'dxf', before: undefined as never, after: JSON.stringify({ id: 'd', name: 'outline.DXF', type: 'DXF', attachedAt: '' }) }])[0])
      .toMatchObject({ field: 'DXF file', before: '—', after: 'outline.DXF', kind: 'file' })
    // Mail events: older ones stored vendor codes (even as an array), newer ones are already words.
    expect(rows([{ field: 'RFQ sent to', before: null as never, after: ['VEN-001', 'VEN-002'] as never }])[0].after).toBe('Apex Precision Works, Meridian Toolcraft')
    expect(rows([{ field: 'Order sent', before: null as never, after: 'PO-26-00004 · Apex Precision Works' }])[0].after).toBe('PO-26-00004 · Apex Precision Works')
    // Rework return days read as dates.
    expect(rows([{ field: 'Rework · 2 pcs · Revised date', before: '2026-11-20', after: '2026-11-25' }, { field: 'Rework · 1 pc · Expected return', before: '', after: '2026-11-20' }])).toEqual([
      { field: 'Rework · 2 pcs · Revised date', label: 'Rework · 2 pcs · Revised date', before: '20 Nov 2026', after: '25 Nov 2026', kind: 'date' },
      { field: 'Rework · 1 pc · Expected return', label: 'Rework · 1 pc · Expected return', before: '—', after: '20 Nov 2026', kind: 'date' },
    ])
    expect(parseStored('5069-001-001')).toBe('5069-001-001')
    expect(parseStored('12 mm plate')).toBe('12 mm plate')
  })

  it('lets the quotation history find quote edits that were stored inside a planning object', () => {
    const changes = readableChanges(event([{ field: 'ppc', before: '{"route":"Vendor","vendor":{"selectedVendorCodes":["VEN-001"],"quotes":[]}}', after: '{"route":"Vendor","vendor":{"selectedVendorCodes":["VEN-001"],"quotes":[{"vendorCode":"VEN-001","price":"10","expectedDate":""}]}}' }]), state)
    expect(changes.filter((change) => isQuoteField(change.field)).map((change) => change.field)).toEqual(['Quote VEN-001 price'])
  })

  it('groups an older Save all without a batch id into one entry', () => {
    const at = (seconds: number) => new Date(Date.parse('2026-10-05T09:00:00.000Z') + seconds * 1000).toISOString()
    const audit = [
      event([{ field: 'partName', before: '"A"', after: '"B"' }], { id: '1', at: at(1) }),
      event([{ field: 'partName', before: '"C"', after: '"D"' }], { id: '2', at: at(0), partId: 'mfg-03' }),
      event([{ field: 'partName', before: '"E"', after: '"F"' }], { id: '3', at: at(-600) }),
    ]
    expect(sheetHistory({ ...state, audit }, '5069', 'PPC').map((batch) => batch.events.map((item) => item.id))).toEqual([['1', '2'], ['3']])
  })

  it('shows each sheet only its own role, plus system entries and parts the Director added on the Designer sheet', () => {
    const audit = (['Designer', 'PPC', 'System', 'Director', 'Quality', 'Assembly'] as const).map((role, index) => event([{ field: 'partName', before: '"A"', after: '"B"' }], { id: role, role, batchId: role, at: `2026-10-05T09:0${index}:00.000Z` }))
    const ids = (sheet: 'Designer' | 'PPC') => sheetHistory({ ...state, audit }, '5069', sheet).map((batch) => batch.id)
    expect(ids('Designer')).toEqual(['Designer', 'System', 'Director'])
    expect(ids('PPC')).toEqual(['PPC'])
  })
})
