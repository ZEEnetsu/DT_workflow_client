import { describe, expect, it } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow, demoUsers } from '../data/demo'
import { commitPart, commitParts, directOrderFlow, orderBlocker, partStatus, recordOrderEmail, recordRfqEmails, requiresReason, sheetHistory, tidyDirect, unsentVendors } from './model'
import type { AppState, MailResponse, Part } from './types'

const part = (state: AppState, id: string) => state.parts.find((item) => item.id === id)!

// A mail-server reply where the listed vendors were reached (and `failed` ones were not).
function mailReply(codes: string[], at: string, failed: string[] = []): MailResponse {
  return {
    mode: 'preview',
    links: { drawing: { fileId: 'drive-pdf', url: 'https://drive.test/drive-pdf' } },
    results: [...codes, ...failed].map((vendorCode) => ({
      vendorCode, to: `${vendorCode.toLowerCase()}@vendor.test`, ok: !failed.includes(vendorCode), sentAt: at,
      subject: `Request for quotation · ${vendorCode}`, text: 'Please quote.', messageId: failed.includes(vendorCode) ? undefined : `msg-${vendorCode}`,
      error: failed.includes(vendorCode) ? 'Mailbox unavailable' : undefined,
    })),
  }
}

describe('Designer to PPC handoff', () => {
  it('keeps a part out of PPC until its PDF is attached, then records a later Designer correction', () => {
    const initial = createSeedState()
    const before = part(initial, 'mfg-08')
    expect(before.drawing).toBeUndefined()
    const withPdf: Part = { ...before, drawing: { id: 'local-pdf', name: 'motor-plate.pdf', type: 'PDF', attachedAt: '2026-09-29T10:00:00.000Z' } }
    const attached = commitPart(initial, withPdf, demoUsers.designer, 'Drawing issued for production')
    expect(part(attached, 'mfg-08').drawing?.name).toBe('motor-plate.pdf')
    const corrected = commitPart(attached, { ...part(attached, 'mfg-08'), quantity: 3 }, demoUsers.designer, 'BOM count corrected')
    expect(corrected.audit[0].changes).toContainEqual({ field: 'Required quantity', before: '1', after: '3' })
    expect(corrected.audit[0].actor).toBe('Priya Nair')
    expect(corrected.audit[0].reason).toBe('BOM count corrected')
  })

  it('rejects a save without a reason and prevents PPC from changing Designer fields', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-01')
    expect(() => commitPart(state, { ...current, partName: 'New name' }, demoUsers.designer, '')).toThrow(/reason/i)
    expect(() => commitPart(state, { ...current, quantity: 99 }, demoUsers.ppc, 'Changing requirement')).toThrow(/Designer fields/i)
  })
})

describe('route-specific work', () => {
  it('allows assignment only after raw material is Received', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-06')
    const attempted = { ...current, ppc: { route: 'In-house' as const, material: { ...defaultMaterialFlow(), assignedMachinist: 'Sanjay Kumar' } } }
    expect(() => commitPart(state, attempted, demoUsers.ppc, 'Assign work')).toThrow(/Received/)
    const received = { ...attempted, ppc: { ...attempted.ppc, material: { ...attempted.ppc.material, status: 'Received' as const } } }
    expect(part(commitPart(state, received, demoUsers.ppc, 'Material received'), current.id).ppc.material?.assignedMachinist).toBe('Sanjay Kumar')
  })

  it('resets dependent route data while preserving the previous email and audit history', () => {
    const state = createSeedState()
    const before = part(state, 'mfg-04')
    expect(before.ppc.vendor?.rfqSentAt).toBeTruthy()
    const changed = commitPart(state, { ...before, ppc: { route: 'In-house', material: defaultMaterialFlow() } }, demoUsers.ppc, 'Vendor route cancelled')
    expect(part(changed, before.id).ppc.vendor).toBeUndefined()
    expect(part(changed, before.id).ppc.material?.status).toBe('Needed')
    expect(changed.emails.filter((email) => email.partId === before.id)).toHaveLength(2)
    expect(changed.audit[0].changes.find((change) => change.field === 'Route')).toEqual({ field: 'Route', before: 'Vendor', after: 'In-house' })
  })
})

describe('vendor RFQ and order flow', () => {
  it('limits RFQs to five vendors and records one email per vendor the server reached', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-03')
    const overLimit = { ...current, ppc: { ...current.ppc, vendor: { ...current.ppc.vendor!, selectedVendorCodes: ['VEN-001', 'VEN-002', 'VEN-003', 'VEN-004', 'VEN-005', 'VEN-006'] } } }
    expect(() => commitPart(state, overLimit, demoUsers.ppc, 'Select vendors')).toThrow(/five vendors/i)
    const sent = recordRfqEmails(state, current.id, demoUsers.ppc, mailReply(['VEN-001'], '2026-09-29T11:00:00.000Z', ['VEN-002']))
    const flow = part(sent, current.id).ppc.vendor!
    expect(flow.rfqSentTo).toEqual({ 'VEN-001': '2026-09-29T11:00:00.000Z' })
    // The vendor whose email failed stays unsent so it can be retried.
    expect(unsentVendors(flow)).toEqual(['VEN-002'])
    const messages = sent.emails.filter((email) => email.partId === current.id)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ vendorCode: 'VEN-001', to: 'ven-001@vendor.test', messageId: 'msg-VEN-001', mode: 'preview' })
    expect(messages[0].links?.[0].url).toBe('https://drive.test/drive-pdf')
    expect(part(sent, current.id).drawing?.driveFileId).toBe('drive-pdf')
    expect(sent.audit[0].reason).toBe('RFQ emailed to 1 vendor')
  })

  it('locks each vendor once its RFQ is sent but lets PPC add and email more vendors', () => {
    const state = recordRfqEmails(createSeedState(), 'mfg-03', demoUsers.ppc, mailReply(['VEN-001', 'VEN-002'], '2026-09-29T11:00:00.000Z'))
    const current = part(state, 'mfg-03')
    const withVendor = (codes: string[]) => ({ ...current, ppc: { route: 'Vendor' as const, vendor: { ...current.ppc.vendor!, selectedVendorCodes: codes } } })
    expect(() => commitPart(state, withVendor(['VEN-002', 'VEN-004']), demoUsers.ppc, 'Swap Apex')).toThrow(/VEN-001 already received the RFQ/)
    const added = commitPart(state, withVendor(['VEN-001', 'VEN-002', 'VEN-004']), demoUsers.ppc, '')
    expect(unsentVendors(part(added, 'mfg-03').ppc.vendor!)).toEqual(['VEN-004'])
    const second = recordRfqEmails(added, 'mfg-03', demoUsers.ppc, mailReply(['VEN-004'], '2026-09-30T09:00:00.000Z'))
    expect(Object.keys(part(second, 'mfg-03').ppc.vendor!.rfqSentTo!)).toEqual(['VEN-001', 'VEN-002', 'VEN-004'])
    expect(part(second, 'mfg-03').ppc.vendor!.rfqSentAt).toBe('2026-09-29T11:00:00.000Z')
  })

  it('needs a priced winner and delivery date to order, and the order makes the winner final', () => {
    const state = recordRfqEmails(createSeedState(), 'mfg-03', demoUsers.ppc, mailReply(['VEN-001', 'VEN-002'], '2026-09-29T11:00:00.000Z'))
    const current = part(state, 'mfg-03')
    const withVendor = (patch: object) => ({ ...current, ppc: { route: 'Vendor' as const, vendor: { ...current.ppc.vendor!, ...patch } } })
    expect(() => commitPart(state, withVendor({ winningVendorCode: 'VEN-001' }), demoUsers.ppc, '')).toThrow(/needs a recorded price/)
    const quotes = [{ vendorCode: 'VEN-001', price: '12500', expectedDate: '' }, { vendorCode: 'VEN-002', price: '11800', expectedDate: '2026-10-08' }]
    const priced = commitPart(state, withVendor({ quotes, winningVendorCode: 'VEN-001' }), demoUsers.ppc, '')
    expect(() => recordOrderEmail(priced, 'mfg-03', demoUsers.ppc, mailReply(['VEN-001'], '2026-09-30T12:00:00.000Z'))).toThrow(/delivery date/i)
    // Before the order, the winner can change with a reason.
    const changedWinner = { ...part(priced, 'mfg-03'), ppc: { route: 'Vendor' as const, vendor: { ...part(priced, 'mfg-03').ppc.vendor!, winningVendorCode: 'VEN-002' } } }
    expect(() => commitPart(priced, changedWinner, demoUsers.ppc, '')).toThrow(/reason/i)
    const switched = commitPart(priced, changedWinner, demoUsers.ppc, 'Meridian is cheaper')
    const ordered = recordOrderEmail(switched, 'mfg-03', demoUsers.ppc, mailReply(['VEN-002'], '2026-09-30T12:00:00.000Z'))
    const flow = part(ordered, 'mfg-03').ppc.vendor!
    expect(flow).toMatchObject({ orderSentAt: '2026-09-30T12:00:00.000Z', orderDate: '2026-09-30', deliveryStatus: 'Ordered' })
    expect(ordered.emails[0]).toMatchObject({ kind: 'ORDER', vendorCode: 'VEN-002' })
    const afterOrder = { ...part(ordered, 'mfg-03'), ppc: { route: 'Vendor' as const, vendor: { ...flow, winningVendorCode: 'VEN-001' } } }
    expect(() => commitPart(ordered, afterOrder, demoUsers.ppc, 'Change of mind')).toThrow(/winning quotation is final/)
  })

  it('cannot record an RFQ for an undrawn part', () => {
    const state = createSeedState()
    const undrawn = part(state, 'mfg-08')
    const vendorPart = { ...undrawn, ppc: { route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'] } } }
    const modified = { ...state, parts: state.parts.map((item) => item.id === undrawn.id ? vendorPart : item) }
    expect(() => recordRfqEmails(modified, undrawn.id, demoUsers.ppc, mailReply(['VEN-001'], '2026-09-29T11:00:00.000Z'))).toThrow(/not ready/i)
  })
})

describe('reason only when overwriting', () => {
  it('requires a reason for same-name file replacements and literal saved dashes', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-01')
    expect(() => commitPart(state, { ...current, drawing: { ...current.drawing!, id: 'replacement' } }, demoUsers.designer, '')).toThrow(/reason/)
    expect(() => commitPart(state, { ...current, hardening: '50 HRC' }, demoUsers.designer, '')).toThrow(/reason/)
  })

  it('uses saved values when a first entry is revised before saving, then protects the saved entry', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-08')
    current.hardening = ''
    const first = { ...current, hardening: '40 HRC' }
    const saved = commitPart(state, { ...first, hardening: '50 HRC' }, demoUsers.designer, '')
    expect(saved.audit[0].reason).toBe('')
    expect(() => commitPart(saved, { ...part(saved, current.id), hardening: '60 HRC' }, demoUsers.designer, '')).toThrow(/reason/)
  })
  it('saves first-time entries without a reason and records them as initial entries', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-08')
    current.hardening = ''
    const filled = commitPart(state, { ...current, hardening: '45–50 HRC', drawing: { id: 'local-pdf', name: 'plate.pdf', type: 'PDF', attachedAt: '2026-09-30T10:00:00.000Z' } }, demoUsers.designer, '')
    expect(part(filled, 'mfg-08').hardening).toBe('45–50 HRC')
    expect(filled.audit[0].reason).toBe('')
    expect(() => commitPart(filled, { ...part(filled, 'mfg-08'), drawing: { id: 'other', name: 'plate-rev-b.pdf', type: 'PDF', attachedAt: '2026-09-30T11:00:00.000Z' } }, demoUsers.designer, '')).toThrow(/reason/i)
  })

  it('allows forward jumps and delays but asks for a reason to go back', () => {
    expect(requiresReason({ field: 'Raw material status', before: 'Ordered', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Raw material status', before: 'Needed', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Raw material status', before: 'Received', after: 'Ordered' })).toBe(true)
    expect(requiresReason({ field: 'Delivery status', before: 'Ordered', after: 'In transit' })).toBe(false)
    expect(requiresReason({ field: 'Delivery status', before: 'Delayed', after: 'Delivered' })).toBe(false)
    expect(requiresReason({ field: 'Delivery status', before: 'Ordered', after: 'Delayed' })).toBe(false)
    expect(requiresReason({ field: 'Delivery status', before: 'Ordered', after: 'Delivered' })).toBe(false)
    expect(requiresReason({ field: 'Route', before: 'Unassigned', after: 'Vendor' })).toBe(false)
    expect(requiresReason({ field: 'Route', before: 'Vendor', after: 'In-house' })).toBe(true)
    expect(requiresReason({ field: 'RFQ vendors', before: 'VEN-001', after: 'VEN-001, VEN-002' })).toBe(false)
    expect(requiresReason({ field: 'RFQ vendors', before: 'VEN-001, VEN-002', after: 'VEN-002' })).toBe(true)

    const state = createSeedState()
    const ordered = part(state, 'mfg-01')
    const received = commitPart(state, { ...ordered, ppc: { route: 'In-house', material: { ...ordered.ppc.material!, status: 'Received' } } }, demoUsers.ppc, '')
    expect(part(received, 'mfg-01').ppc.material?.status).toBe('Received')
  })

  it('keeps details entered for a new route in the same save', () => {
    const state = createSeedState()
    const unrouted = part(state, 'mfg-07')
    const routed = commitPart(state, { ...unrouted, ppc: { route: 'In-house', material: { ...defaultMaterialFlow(), supplier: 'Shree Steel Traders' } } }, demoUsers.ppc, '')
    expect(part(routed, 'mfg-07').ppc.material?.supplier).toBe('Shree Steel Traders')
  })
})

describe('bulk sheet saves', () => {
  it('saves several rows as one batch that sheet history groups together', () => {
    const state = createSeedState()
    const first = part(state, 'mfg-08')
    first.hardening = ''
    const second = part(state, 'mfg-12')
    const edits = [{ ...first, hardening: '40 HRC' }, { ...second, partName: 'Inspection cover plate' }]
    expect(() => commitParts(state, edits, demoUsers.designer, '')).toThrow(/reason before changing Part name/i)
    const saved = commitParts(state, edits, demoUsers.designer, 'BOM review')
    expect(saved.audit[0].batchId).toBeTruthy()
    expect(saved.audit[0].batchId).toBe(saved.audit[1].batchId)
    const [latest] = sheetHistory(saved, '5069', 'Designer')
    expect(latest.reason).toBe('BOM review')
    expect(latest.events.map((event) => event.partId).sort()).toEqual(['mfg-08', 'mfg-12'])
    expect(sheetHistory(saved, '5069', 'PPC')).toHaveLength(0)
  })

  it('accepts a per-cell note in place of the batch reason', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-12')
    const saved = commitParts(state, [{ ...current, partName: 'Inspection cover plate' }], demoUsers.designer, '', { notes: { 'mfg-12': { 'Part name': 'Name matches drawing' } } })
    expect(saved.audit[0].changes[0]).toMatchObject({ field: 'Part name', note: 'Name matches drawing' })
  })

  it('rejects the whole batch when one row is invalid', () => {
    const state = createSeedState()
    const edits = [{ ...part(state, 'mfg-08'), hardening: '40 HRC' }, { ...part(state, 'mfg-12'), partNo: '5069-1-3' }]
    expect(() => commitParts(state, edits, demoUsers.designer, 'Review')).toThrow(/5069-001-003: Use part number format/)
  })
})

describe('quotation sheet vendor slots', () => {
  it('compacts vendor gaps and drops quotes for vendors that are no longer chosen', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-03')
    const withGap = { ...current, ppc: { route: 'Vendor' as const, vendor: { ...current.ppc.vendor!, selectedVendorCodes: ['', 'VEN-002', 'VEN-004'] } } }
    const saved = commitPart(state, withGap, demoUsers.ppc, 'Apex cannot machine EN24')
    expect(part(saved, 'mfg-03').ppc.vendor?.selectedVendorCodes).toEqual(['VEN-002', 'VEN-004'])
    expect(saved.audit[0].changes).toContainEqual({ field: 'RFQ vendors', before: 'VEN-001, VEN-002', after: 'VEN-002, VEN-004' })
  })

  it('records prices only after the RFQ is sent, and the first price needs no reason', () => {
    const state = createSeedState()
    const draft = part(state, 'mfg-03')
    const early = { ...draft, ppc: { route: 'Vendor' as const, vendor: { ...draft.ppc.vendor!, quotes: [{ vendorCode: 'VEN-001', price: '9000', expectedDate: '' }] } } }
    expect(() => commitPart(state, early, demoUsers.ppc, 'Phone quote')).toThrow(/after this vendor has received the RFQ/i)
    const sent = recordRfqEmails(state, 'mfg-03', demoUsers.ppc, mailReply(['VEN-001', 'VEN-002'], '2026-09-30T10:00:00.000Z'))
    const quoted = commitPart(sent, { ...part(sent, 'mfg-03'), ppc: { route: 'Vendor', vendor: { ...part(sent, 'mfg-03').ppc.vendor!, quotes: [{ vendorCode: 'VEN-001', price: '9000', expectedDate: '' }] } } }, demoUsers.ppc, '')
    expect(quoted.audit[0].changes).toContainEqual({ field: 'Quote VEN-001 price', before: '—', after: '₹9000' })
  })

  it('asks one reason for a bulk overwrite across many rows', () => {
    const state = createSeedState()
    const rows = ['mfg-01', 'mfg-08', 'mfg-12'].map((id) => ({ ...part(state, id), priority: 'High' as const }))
    expect(() => commitParts(state, rows, demoUsers.designer, '')).toThrow(/reason/i)
    const saved = commitParts(state, rows, demoUsers.designer, 'Customer moved the delivery date')
    const [batch] = sheetHistory(saved, '5069', 'Designer')
    expect(batch.events).toHaveLength(3)
    expect(new Set(batch.events.map((event) => event.reason))).toEqual(new Set(['Customer moved the delivery date']))
  })
})

describe('direct orders', () => {
  const directFlow = (extra = {}) => ({ ...defaultVendorFlow(), sourcing: 'Direct' as const, selectedVendorCodes: ['VEN-002'], ...extra })

  it('makes the one vendor the winner once its price is agreed, and never sends RFQs', () => {
    expect(tidyDirect(directFlow()).winningVendorCode).toBeUndefined()
    const priced = tidyDirect(directFlow({ quotes: [{ vendorCode: 'VEN-002', price: '520', expectedDate: '2026-11-20' }] }))
    expect(priced.winningVendorCode).toBe('VEN-002')
    expect(unsentVendors(priced)).toEqual([])
    // The RFQ flow is untouched by the direct rule.
    const rfq = { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '9', expectedDate: '' }] }
    expect(tidyDirect(rfq)).toBe(rfq)
    expect(unsentVendors(rfq)).toEqual(['VEN-001'])
  })

  it('saves a price without an RFQ, then is ready to order once the date is in', () => {
    const state = createSeedState()
    const draft = part(state, 'mfg-03')
    const direct = { ...draft, ppc: { route: 'Vendor' as const, vendor: directFlow({ quotes: [{ vendorCode: 'VEN-002', price: '520', expectedDate: '' }] }) } }
    const saved = part(commitPart(state, direct, demoUsers.ppc, ''), 'mfg-03')
    expect(saved.ppc.vendor).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'VEN-002' })
    expect(partStatus(saved)).toBe('Ready to order')
    expect(orderBlocker(saved)).toBe('Add the delivery date on Get quotation.')
    const dated = { ...saved, ppc: { route: 'Vendor' as const, vendor: { ...saved.ppc.vendor!, quotes: [{ vendorCode: 'VEN-002', price: '520', expectedDate: '2026-11-20' }] } } }
    expect(orderBlocker(dated)).toBeNull()
    expect(partStatus({ ...draft, ppc: { route: 'Vendor', vendor: directFlow() } })).toBe('Direct order')
    expect(orderBlocker({ ...draft, ppc: { route: 'Vendor', vendor: directFlow() } })).toBe('Choose the vendor and unit price first.')
  })

  it('orders directly after RFQs without a reason, keeping their record', () => {
    const state = createSeedState()
    const quoting = part(state, 'mfg-04')
    const flow = directOrderFlow(quoting.ppc.vendor!, 'VEN-006', '9100', '2026-11-20')
    expect(flow).toMatchObject({ sourcing: 'Direct', selectedVendorCodes: ['VEN-006'], winningVendorCode: 'VEN-006', rfqSentTo: quoting.ppc.vendor!.rfqSentTo })
    const saved = commitPart(state, { ...quoting, ppc: { route: 'Vendor', vendor: flow } }, demoUsers.ppc, '')
    expect(partStatus(part(saved, 'mfg-04'))).toBe('Ready to order')
    expect(saved.audit[0].changes.map((change) => change.field)).toEqual(expect.arrayContaining(['Sourcing', 'RFQ vendors', 'Quote VEN-003 price', 'Quote VEN-006 price']))
    // Ordering from a vendor who quoted, at a newly agreed price, needs no reason either; their quote stays in the history.
    const fromQuoter = commitPart(state, { ...quoting, ppc: { route: 'Vendor', vendor: directOrderFlow(quoting.ppc.vendor!, 'VEN-003', '9300', '2026-11-20') } }, demoUsers.ppc, '')
    expect(part(fromQuoter, 'mfg-04').ppc.vendor).toMatchObject({ winningVendorCode: 'VEN-003', quotes: [{ vendorCode: 'VEN-003', price: '9300' }] })
    expect(fromQuoter.audit[0].changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'Quote VEN-003 price', before: '₹9700', after: '₹9300' })]))
  })

  it('takes one vendor only', () => {
    const state = createSeedState()
    const draft = part(state, 'mfg-03')
    expect(() => commitPart(state, { ...draft, ppc: { route: 'Vendor', vendor: directFlow({ selectedVendorCodes: ['VEN-001', 'VEN-002'] }) } }, demoUsers.ppc, '')).toThrow(/one vendor/)
  })
})
