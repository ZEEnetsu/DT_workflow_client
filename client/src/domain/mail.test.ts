import { describe, expect, it } from 'vitest'
import { emailFacts, emailPartIds, pricedOrder } from './mail'

// A purchase order as older records stored it: only the text that was sent.
const legacyOrder = `PURCHASE ORDER PO-000001-26
PO date: 13 October 2026 · Machine: 5070 · Deliver by: 22 October 2026 · Order total: ₹500

Vendor: abc
Issued by: Denso Tech · Rahul Mehta, Production Planning & Control

Dear abc,
Please supply the items below in accordance with the linked drawings and the terms of this order.

1. 5070-001-001 · Drive motor mount
   Assembly: Main frame · Machine: 5070
   Material: IS 2062 E250 · Hardening: — · Surface treatment: —
   Quantity: 1
   Unit price: ₹100 · Amount: ₹100
   Required delivery: 22 October 2026
   - Drawing (PDF): [File link withheld]

2. 5070-004-001 · Guard panel
   Assembly: Safety enclosure · Machine: 5070
   Material: CRCA · Hardening: — · Surface treatment: Powder coat RAL 7035
   Quantity: 2
   Unit price: ₹1,200.50 · Amount: ₹2,401
   Required delivery: 22 October 2026
   - Drawing (PDF): [File link withheld]

Total quantity: 3
Order total: ₹500

Regards,
Rahul Mehta`

describe('email history compatibility', () => {
  it('reads legacy part IDs and grouped part IDs without duplicate message records', () => {
    expect(emailPartIds({ partId: 'old-part' })).toEqual(['old-part'])
    expect(emailPartIds({ partIds: ['one', 'two'] })).toEqual(['one', 'two'])
    expect(emailPartIds({})).toEqual([])
  })
})

describe('email facts', () => {
  it('reads the lines, total and vendor back from an older purchase order text', () => {
    expect(emailFacts({ body: legacyOrder })).toEqual({
      machineCode: '5070', orderTotal: 500, deliverBy: '2026-10-22', vendorName: 'abc',
      lines: [
        { partNo: '5070-001-001', partName: 'Drive motor mount', assemblyName: 'Main frame', quantity: 1, price: '100', expectedDate: '2026-10-22' },
        { partNo: '5070-004-001', partName: 'Guard panel', assemblyName: 'Safety enclosure', quantity: 2, price: '1200.5', expectedDate: '2026-10-22' },
      ],
    })
  })

  it('reads an RFQ without prices, prefers stored data, and gives nothing for an unknown layout', () => {
    const rfq = 'REQUEST FOR QUOTATION Machine 5069\nDate: 1 October 2026 · Machine: 5069 · Items: 1 · Total quantity: 4\n\nVendor: Apex\n\n1. 5069-001-001 · Base plate\n   Assembly: Base · Machine: 5069\n   Quantity: 4\n   - Drawing (PDF): https://x\n'
    expect(emailFacts({ body: rfq }).lines).toEqual([{ partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Base', quantity: 4 }])
    const stored = { partNo: '5069-001-002', partName: 'Stored', quantity: 3, price: '9' }
    expect(emailFacts({ body: rfq, lines: [stored], orderTotal: 27, vendorName: 'Apex Precision Works' })).toMatchObject({ lines: [stored], orderTotal: 27, vendorName: 'Apex Precision Works', machineCode: '5069' })
    expect(emailFacts({ body: 'Please quote for part 5069-001-001.' })).toEqual({ lines: [], machineCode: undefined, orderTotal: undefined, deliverBy: undefined, vendorName: undefined })
  })
})

describe('quantities-only purchase orders', () => {
  it('shows prices only when every line of the order had one', () => {
    expect(pricedOrder(emailFacts({ body: legacyOrder }))).toBe(true)
    // A PO sent without prices: its text has no unit prices and no order total.
    const quantitiesOnly = legacyOrder.replace(/ · Order total: ₹500/, ' · Total quantity: 3').replace(/\n {3}Unit price: [^\n]+/g, '').replace(/\nOrder total: ₹500/, '')
    const facts = emailFacts({ body: quantitiesOnly })
    expect(facts.orderTotal).toBeUndefined()
    expect(facts.lines.map((line) => [line.partNo, line.quantity, line.price])).toEqual([['5070-001-001', 1, undefined], ['5070-004-001', 2, undefined]])
    expect(pricedOrder(facts)).toBe(false)
    expect(pricedOrder({ lines: [{ partNo: 'a', partName: 'A', quantity: 1, price: '5' }, { partNo: 'b', partName: 'B', quantity: 1 }] })).toBe(false)
    expect(pricedOrder({ lines: [] })).toBe(false)
  })
})
