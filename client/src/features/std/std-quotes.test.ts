import { describe, expect, it } from 'vitest'
import { draftChanges, draftIssues, draftRow, fromLine, poQtyIssue, poQtyRest, poQtyText, stdPoQty, stdSplitNote } from './std-quotes'
import type { StdLine } from './std-api'

const name = (code: string) => code
const line: StdLine = { id: 'line-1', catalogId: 'catalog-1', orderCode: '5069', reqQtyPerMachine: 5, inStock: 0, orderQty: 5, receivedQty: 0, revision: 2, approvedAt: '2026-12-01T09:00:00Z', sourcing: 'RFQ', rfqVendorCodes: ['VEN-001'], part: { id: 'catalog-1', modelCode: '5069', partNo: '5069-001-001', assemblyName: 'Electrical', category: 'ELEC', description: 'Main relay', modelNo: 'R-100', make: 'Maker' } }

describe('STD partial ordering', () => {
  it('reads an "Order now" quantity: blank is all of the line, fewer leaves the rest, more is spare', () => {
    expect(poQtyIssue('')).toBeUndefined()
    expect(poQtyIssue('3')).toBeUndefined()
    expect(poQtyIssue('0')).toContain('whole number')
    expect(poQtyIssue('2.5')).toContain('whole number')
    expect(poQtyRest(5, '')).toBe('')
    expect(poQtyRest(5, '5')).toBe('')
    expect(poQtyRest(5, '3')).toBe('2 stay to order')
    expect(poQtyRest(5, '7')).toBe('2 spare')
    expect(poQtyText(5, '')).toBe('All 5')
    expect(poQtyText(5, '3')).toBe('3 of 5 · 2 stay to order')
    expect(poQtyText(5, '7')).toBe('7 · 2 spare')
    expect(stdPoQty(line)).toBe(5)
    expect(stdPoQty({ ...line, poQty: 3 })).toBe(3)
  })

  it('saves a changed quantity with the quotation draft, and null to order all of it again', () => {
    const draft = { ...fromLine(line), poQty: '3' }
    expect(draftIssues(line, draft, name).poQty).toBeUndefined()
    expect(draftChanges(line, draft, name)).toContainEqual({ name: 'Order now', before: 'All 5', after: '3 of 5 · 2 stay to order' })
    expect(draftRow(line, draft).poQty).toBe(3)
    const saved = { ...line, poQty: 3 }
    expect(fromLine(saved).poQty).toBe('3')
    expect(draftRow(saved, { ...fromLine(saved), poQty: '' }).poQty).toBeNull()
    expect(draftRow(saved, { ...fromLine(saved), poQty: '5' }).poQty).toBeNull()
    expect('poQty' in draftRow(saved, fromLine(saved))).toBe(false)
    expect(draftIssues(line, { ...fromLine(line), poQty: '0' }, name).poQty).toContain('whole number')
  })

  it('says where the rest of a split part is', () => {
    const sent = { ...line, id: 'line-0', orderQty: 3, poSentAt: '2026-12-20T09:00:00Z', poNumber: 'PO-26-00040' }
    const rest = { ...line, id: 'line-2', orderQty: 2 }
    const other = { ...line, id: 'line-9', catalogId: 'catalog-9', orderQty: 4, poSentAt: '2026-12-20T09:00:00Z', poNumber: 'PO-26-00041' }
    expect(stdSplitNote(line, [line, other])).toBeUndefined()
    expect(stdSplitNote(rest, [sent, rest, other])).toBe('3 on PO-26-00040')
    expect(stdSplitNote(sent, [sent, rest, other])).toBe('2 still to order')
  })
})
