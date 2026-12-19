import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow, demoUsers } from '../data/demo'
import { cancellable, cancelledEarlier, CHOSEN_VENDOR_LOCK, commitPart, commitParts, directOrderFlow, orderBlocker, orderReadOnly, partStatus, recordOrderEmail, recordRfqEmails, requiresReason, routeLockReason, sheetHistory, tidyDirect, unpricedGroups, unsentVendors, validatePart } from './model'
import type { AppState, ArchivedOrder, MailResponse, Part } from './types'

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

// Delivery days may not be in the past when they are entered: the days in these tests are judged from a fixed today.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-09-29T06:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

describe('Designer to PPC handoff', () => {
  it('tracks DXF independently, requires a reason for same-name replacement and protects it from PPC edits', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-01')
    const dxf = { id: 'first-dxf', name: 'plate.DXF', type: 'DXF' as const, attachedAt: '2026-09-29T10:00:00.000Z' }
    const attached = commitPart(state, { ...current, dxf }, demoUsers.designer, '')
    expect(attached.audit[0].changes).toContainEqual({ field: 'DXF file', before: '—', after: 'plate.DXF' })
    const saved = part(attached, current.id)
    expect(() => commitPart(attached, { ...saved, dxf: { ...dxf, id: 'replacement' } }, demoUsers.designer, '')).toThrow(/reason/i)
    expect(() => commitPart(attached, { ...saved, dxf: { ...dxf, id: 'replacement' } }, demoUsers.ppc, 'New outline')).toThrow(/Designer fields/i)
    const planning = { ...saved, ppc: { route: 'In-house' as const, material: defaultMaterialFlow() }, dxf: { ...dxf, driveFileId: 'drive-dxf' } }
    expect(part(commitPart(attached, planning, demoUsers.ppc, 'Reset material planning'), current.id).dxf?.driveFileId).toBe('drive-dxf')
  })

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
  it('allows material receipt without a machinist and blocks PPC assignment', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-06')
    const attempted = { ...current, ppc: { route: 'In-house' as const, material: { ...defaultMaterialFlow(), assignedMachinist: 'Sanjay Kumar' } } }
    expect(() => commitPart(state, attempted, demoUsers.ppc, 'Assign work')).toThrow(/assignment is currently unavailable/)
    const received = { ...attempted, ppc: { ...attempted.ppc, material: { ...attempted.ppc.material, status: 'Received' as const } } }
    expect(() => commitPart(state, received, demoUsers.ppc, 'Assign work')).toThrow(/assignment is currently unavailable/)
    const materialReceived = { ...received, ppc: { ...received.ppc, material: { ...received.ppc.material, assignedMachinist: '' } } }
    expect(part(commitPart(state, materialReceived, demoUsers.ppc, 'Material received'), current.id).ppc.material?.status).toBe('Received')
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
  it('keeps RFQ history PDF-only and records both CAD links and Drive copies on purchase orders', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-03')
    const withCad = { ...state, parts: state.parts.map((item) => item.id === current.id ? {
      ...item, step: { id: 'step', name: 'plate.stp', type: 'STEP' as const, attachedAt: '' }, dxf: { id: 'dxf', name: 'plate.dxf', type: 'DXF' as const, attachedAt: '' },
    } : item) }
    const quoting = recordRfqEmails(withCad, current.id, demoUsers.ppc, mailReply(['VEN-001'], '2026-09-29T11:00:00.000Z'))
    expect(quoting.emails[0].attachmentNames).toEqual([current.drawing!.name])
    expect(quoting.emails[0].links).toHaveLength(1)
    const ready = commitPart(quoting, { ...part(quoting, current.id), ppc: { route: 'Vendor', vendor: directOrderFlow(part(quoting, current.id).ppc.vendor!, 'VEN-001', '1000', '2026-10-09') } }, demoUsers.ppc, '')
    const response = mailReply(['VEN-001'], '2026-09-30T11:00:00.000Z')
    response.links.step = { fileId: 'drive-step', url: 'https://drive.test/step' }
    response.links.dxf = { fileId: 'drive-dxf', url: 'https://drive.test/dxf' }
    const ordered = recordOrderEmail(ready, current.id, demoUsers.ppc, response)
    expect(ordered.emails[0].attachmentNames).toEqual([current.drawing!.name, 'plate.stp', 'plate.dxf'])
    expect(ordered.emails[0].links).toContainEqual({ label: 'CAD drawing (DXF)', url: 'https://drive.test/dxf' })
    expect(part(ordered, current.id).dxf?.driveFileId).toBe('drive-dxf')
    expect(part(ordered, current.id).step?.driveFileId).toBe('drive-step')
  })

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
    // The chosen winner stays, even with a reason: only the Director can cancel it. Its date can still be completed.
    const chosenPart = part(priced, 'mfg-03')
    const changedWinner = { ...chosenPart, ppc: { route: 'Vendor' as const, vendor: { ...chosenPart.ppc.vendor!, winningVendorCode: 'VEN-002' } } }
    expect(() => commitPart(priced, changedWinner, demoUsers.ppc, 'Meridian is cheaper')).toThrow(/only the Director can cancel/)
    expect(() => commitPart(priced, { ...chosenPart, ppc: { route: 'In-house', material: defaultMaterialFlow() } }, demoUsers.ppc, 'Make it in-house')).toThrow(/only the Director can cancel/)
    const dated = commitPart(priced, { ...chosenPart, ppc: { route: 'Vendor' as const, vendor: { ...chosenPart.ppc.vendor!, quotes: [{ ...quotes[0], expectedDate: '2026-10-09' }, quotes[1]] } } }, demoUsers.ppc, '')
    // Sent at 01:30 on 1 Oct in India (still 30 Sep in UTC): the order date is the India day.
    const ordered = recordOrderEmail(dated, 'mfg-03', demoUsers.ppc, mailReply(['VEN-001'], '2026-09-30T20:00:00.000Z'))
    const flow = part(ordered, 'mfg-03').ppc.vendor!
    expect(flow).toMatchObject({ orderSentAt: '2026-09-30T20:00:00.000Z', orderDate: '2026-10-01', deliveryStatus: 'Ordered' })
    expect(ordered.emails[0]).toMatchObject({ kind: 'ORDER', vendorCode: 'VEN-001' })
    const afterOrder = { ...part(ordered, 'mfg-03'), ppc: { route: 'Vendor' as const, vendor: { ...flow, winningVendorCode: 'VEN-002' } } }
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

  it('allows forward jumps but asks for a reason to go back', () => {
    expect(requiresReason({ field: 'Raw material status', before: 'Ordered', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Raw material status', before: 'Needed', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Raw material status', before: 'Received', after: 'Ordered' })).toBe(true)
    expect(requiresReason({ field: 'Status', before: 'Ordered', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Status', before: 'Not ordered', after: 'Received' })).toBe(false)
    expect(requiresReason({ field: 'Status', before: 'Received', after: 'Ordered' })).toBe(true)
    // A revised due date is free the first time; changing or clearing it is a correction.
    expect(requiresReason({ field: 'Revised date', before: '—', after: '2026-11-10' })).toBe(false)
    expect(requiresReason({ field: 'Revised date', before: '2026-11-10', after: '2026-11-12' })).toBe(true)
    expect(requiresReason({ field: 'Revised date', before: '2026-11-10', after: '—' })).toBe(true)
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

  it('makes the one chosen vendor the winner, priced or not, and never sends RFQs', () => {
    expect(tidyDirect(directFlow()).winningVendorCode).toBe('VEN-002')
    expect(tidyDirect(directFlow({ selectedVendorCodes: [], winningVendorCode: 'VEN-002' })).winningVendorCode).toBeUndefined()
    const priced = tidyDirect(directFlow({ quotes: [{ vendorCode: 'VEN-002', price: '520', expectedDate: '2026-11-20' }] }))
    expect(priced.winningVendorCode).toBe('VEN-002')
    expect(unsentVendors(priced)).toEqual([])
    // The RFQ flow is untouched by the direct rule.
    const rfq = { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], quotes: [{ vendorCode: 'VEN-001', price: '9', expectedDate: '' }] }
    expect(tidyDirect(rfq)).toBe(rfq)
    expect(unsentVendors(rfq)).toEqual(['VEN-001'])
  })

  it('saves a vendor without an RFQ, then is ready to order once the date is in, with or without a price', () => {
    const state = createSeedState()
    const draft = part(state, 'mfg-03')
    const direct = { ...draft, ppc: { route: 'Vendor' as const, vendor: directFlow() } }
    const saved = part(commitPart(state, direct, demoUsers.ppc, ''), 'mfg-03')
    expect(saved.ppc.vendor).toMatchObject({ sourcing: 'Direct', winningVendorCode: 'VEN-002' })
    expect(partStatus(saved)).toBe('Ready to order')
    expect(orderBlocker(saved)).toBe('Add the delivery date on Get quotation.')
    const dated = { ...saved, ppc: { route: 'Vendor' as const, vendor: { ...saved.ppc.vendor!, quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] } } }
    expect(orderBlocker(dated)).toBeNull()
    expect(partStatus({ ...draft, ppc: { route: 'Vendor', vendor: directFlow({ selectedVendorCodes: [] }) } })).toBe('Direct order')
    expect(orderBlocker({ ...draft, ppc: { route: 'Vendor', vendor: directFlow({ selectedVendorCodes: [] }) } })).toBe('Choose the vendor first.')
    // An RFQ winner still needs its quoted price.
    const rfq = part(state, 'mfg-05')
    expect(orderBlocker({ ...rfq, ppc: { route: 'Vendor', vendor: { ...rfq.ppc.vendor!, quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-10-02' }] } } })).toBe('The winning vendor needs a price.')
  })

  it('names each purchase order that would go without prices, its priced lines included', () => {
    const state = createSeedState()
    const order = (id: string, vendor: string, price: string) => ({ ...part(state, id), ppc: { route: 'Vendor' as const, vendor: directOrderFlow(part(state, id).ppc.vendor!, vendor, price, '2026-11-20') } })
    const groups = unpricedGroups([order('mfg-03', 'VEN-002', '450'), order('mfg-04', 'VEN-002', ''), order('mfg-05', 'VEN-006', '90')])
    expect(groups.map((group) => [group.vendorCode, group.parts.map((item) => item.id), group.unpriced.map((item) => item.id)])).toEqual([['VEN-002', ['mfg-03', 'mfg-04'], ['mfg-04']]])
    expect(unpricedGroups([order('mfg-03', 'VEN-002', '450'), part(state, 'mfg-05')])).toEqual([])
  })

  it("lets PPC fill in a sent direct order's price later; changing it needs a reason, and nothing else may change", () => {
    const state = createSeedState()
    const sentFlow = { ...directFlow({ winningVendorCode: 'VEN-002', quotes: [{ vendorCode: 'VEN-002', price: '', expectedDate: '2026-11-20' }] }), orderSentAt: '2026-10-05T00:00:00.000Z', orderDate: '2026-10-05', deliveryStatus: 'Ordered' as const, poNumber: 'PO-26-00001' }
    const sent = { ...state, parts: state.parts.map((item) => item.id === 'mfg-03' ? { ...item, ppc: { route: 'Vendor' as const, vendor: sentFlow } } : item) }
    const withPrice = (price: string, expectedDate = '2026-11-20') => ({ ...part(sent, 'mfg-03'), ppc: { route: 'Vendor' as const, vendor: { ...sentFlow, quotes: [{ vendorCode: 'VEN-002', price, expectedDate }] } } })
    const filled = commitPart(sent, withPrice('450'), demoUsers.ppc, '')
    expect(part(filled, 'mfg-03').ppc.vendor).toMatchObject({ poNumber: 'PO-26-00001', quotes: [{ price: '450' }] })
    expect(() => commitPart(filled, { ...withPrice('500'), revision: part(filled, 'mfg-03').revision }, demoUsers.ppc, '')).toThrow(/Enter a reason/)
    expect(() => commitPart(sent, withPrice('450', '2026-12-01'), demoUsers.ppc, 'Vendor asked')).toThrow(/final/)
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

describe('chosen vendor lock and cancellations', () => {
  const lot = { id: 'l1', round: 1, source: 'Delivery' as const, qty: 1, deliveredAt: '2026-10-05T00:00:00.000Z', deliveredBy: 'Rahul Mehta' }
  const archive = (reason: ArchivedOrder['reason'], vendorCode = 'VEN-001'): ArchivedOrder => ({
    flow: { ...defaultVendorFlow(), selectedVendorCodes: [vendorCode, 'VEN-002'], winningVendorCode: vendorCode }, archivedAt: '2026-10-08T00:00:00.000Z', archivedBy: 'Director', reason,
    ...(reason === 'Cancelled' ? { cancellation: { id: 'c1', kind: 'PO' as const, vendorCode, reason: 'Vendor cannot hold the date', by: 'Director', byId: 'd' } } : {}),
  })

  it('says why the saved route is locked: Quality, a re-order or a chosen vendor; a cancelled order frees it', () => {
    const state = createSeedState()
    const fresh = part(state, 'mfg-03')
    expect(routeLockReason(fresh)).toBeNull()
    expect(routeLockReason(part(state, 'mfg-05'))).toBe(CHOSEN_VENDOR_LOCK)
    expect(routeLockReason({ ...fresh, quality: { revision: 1, lots: [lot], reworks: [], issues: [] } })).toMatch(/Quality has inspection records/)
    expect(routeLockReason({ ...fresh, quality: { revision: 1, lots: [{ ...lot, voidedAt: '2026-10-06T00:00:00.000Z' }], reworks: [], issues: [] } })).toBeNull()
    expect(routeLockReason({ ...fresh, ppc: { ...fresh.ppc, vendorHistory: [archive('Quality reject')] } })).toMatch(/was re-ordered/)
    const cancelled = { ...fresh, ppc: { ...fresh.ppc, vendorHistory: [archive('Cancelled')] } }
    expect(routeLockReason(cancelled)).toBeNull()
    // A drawing revision made the pieces obsolete and closed the order, so PPC routes the part again.
    const revised = { ...fresh, quality: { revision: 2, lots: [{ ...lot, supersededAt: '2026-10-09T00:00:00.000Z', supersededByRev: 1 }], reworks: [], issues: [] }, ppc: { ...fresh.ppc, vendorHistory: [{ ...archive('Drawing revision'), closedByRev: 1 }] } }
    expect(routeLockReason(revised)).toBeNull()
    // After a cancel PPC may start over in-house.
    const withCancel = { ...state, parts: state.parts.map((item) => item.id === 'mfg-03' ? cancelled : item) }
    expect(part(commitPart(withCancel, { ...cancelled, ppc: { route: 'In-house', material: defaultMaterialFlow() } }, demoUsers.ppc, 'Machine it in-house'), 'mfg-03').ppc.route).toBe('In-house')
  })

  it('tags only the vendor the Director cancelled, and lets PPC ask to cancel a chosen vendor or open PO', () => {
    const state = createSeedState()
    const cancelled = { ...part(state, 'mfg-03'), ppc: { ...part(state, 'mfg-03').ppc, vendorHistory: [archive('Cancelled'), archive('Quality reject', 'VEN-006')] } }
    expect([cancelledEarlier(cancelled, 'VEN-001'), cancelledEarlier(cancelled, 'VEN-002'), cancelledEarlier(cancelled, 'VEN-006'), cancelledEarlier(cancelled, '')]).toEqual([true, false, false, false])
    const chosen = part(state, 'mfg-05')
    expect([cancellable(part(state, 'mfg-03')), cancellable(chosen)]).toEqual([false, true])
    expect(cancellable({ ...chosen, ppc: { route: 'Vendor', vendor: { ...chosen.ppc.vendor!, orderSentAt: '2026-10-01T00:00:00.000Z', deliveryStatus: 'Ordered' } } })).toBe(true)
    expect(cancellable({ ...chosen, ppc: { route: 'Vendor', vendor: { ...chosen.ppc.vendor!, orderSentAt: '2026-10-01T00:00:00.000Z', deliveryStatus: 'Received' } } })).toBe(false)
  })

  it("keeps a saved direct order's vendor: no swap and no switch back to RFQ", () => {
    const state = createSeedState()
    const saved = commitPart(state, { ...part(state, 'mfg-03'), ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), sourcing: 'Direct', selectedVendorCodes: ['VEN-002'] } } }, demoUsers.ppc, '')
    const current = part(saved, 'mfg-03')
    expect(() => commitPart(saved, { ...current, ppc: { route: 'Vendor', vendor: directOrderFlow(current.ppc.vendor!, 'VEN-006', '', '2026-11-20') } }, demoUsers.ppc, 'Cheaper')).toThrow(/only the Director can cancel/)
    expect(() => commitPart(saved, { ...current, ppc: { route: 'Vendor', vendor: { ...current.ppc.vendor!, sourcing: undefined } } }, demoUsers.ppc, 'Quote instead')).toThrow(/only the Director can cancel/)
    expect(part(commitPart(saved, { ...current, ppc: { route: 'Vendor', vendor: directOrderFlow(current.ppc.vendor!, 'VEN-002', '450', '2026-11-20') } }, demoUsers.ppc, ''), 'mfg-03').ppc.vendor).toMatchObject({ winningVendorCode: 'VEN-002', quotes: [{ price: '450' }] })
  })
})

describe('PPC cells follow the input standard', () => {
  const issues = (state: AppState, candidate: Part) => validatePart(state, candidate).map((issue) => [issue.field, issue.message])

  it('marks a new or changed price or delivery day, and leaves values stored earlier alone', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-04')
    const quoted = (price: string, expectedDate: string): Part => ({ ...current, ppc: { route: 'Vendor', vendor: { ...current.ppc.vendor!, quotes: [{ vendorCode: 'VEN-003', price, expectedDate }, current.ppc.vendor!.quotes[1]] } } })
    expect(issues(state, quoted('abc', '2026-10-08'))).toEqual([['Quote VEN-003 price', 'Enter the unit price as a number with up to two decimals, like 1250.50.']])
    expect(issues(state, quoted('0', '2026-10-08'))).toEqual([['Quote VEN-003 price', 'Unit price must be more than zero.']])
    expect(issues(state, quoted('9700.555', '2026-10-08'))).toEqual([['Quote VEN-003 price', 'Enter the unit price as a number with up to two decimals, like 1250.50.']])
    expect(issues(state, quoted('9700', '2026-09-28'))).toEqual([['Quote VEN-003 delivery', 'Delivery date cannot be in the past.']])
    expect(issues(state, quoted('9700', '2026-02-30'))).toEqual([['Quote VEN-003 delivery', 'Delivery date must be a real date.']])
    expect(issues(state, quoted('9700', '2030-01-01'))).toEqual([['Quote VEN-003 delivery', 'Delivery date is more than three years ahead.']])
    expect(issues(state, quoted('9650.50', '2026-10-12'))).toEqual([])
    // A past day and a zero price stored earlier do not block another change on the row.
    const legacy = { ...state, parts: state.parts.map((item) => item.id === current.id ? quoted('0', '2025-01-01') : item) }
    const stored = part(legacy, 'mfg-04')
    expect(issues(legacy, { ...stored, ppc: { route: 'Vendor', vendor: { ...stored.ppc.vendor!, selectedVendorCodes: [...stored.ppc.vendor!.selectedVendorCodes, 'VEN-001'] } } })).toEqual([])
  })

  it('takes a revised day from today, not before the order date', () => {
    const seed = createSeedState()
    const winner = part(seed, 'mfg-05')
    const sent: Part = { ...winner, ppc: { route: 'Vendor', vendor: { ...winner.ppc.vendor!, orderSentAt: '2026-09-29T05:00:00.000Z', orderDate: '2026-09-30', poNumber: 'PO-26-00001', deliveryStatus: 'Ordered' } } }
    const state = { ...seed, parts: seed.parts.map((item) => item.id === sent.id ? sent : item) }
    const revised = (revisedDate: string): Part => ({ ...sent, ppc: { route: 'Vendor', vendor: { ...sent.ppc.vendor!, revisedDate } } })
    expect(issues(state, revised('2026-09-28'))).toEqual([['Revised date', 'Revised date cannot be in the past.']])
    expect(issues(state, revised('2026-09-29'))).toEqual([['Revised date', 'Revised date cannot be before the order date (2026-09-30).']])
    expect(issues(state, revised('2026-10-20'))).toEqual([])
  })

  it('checks raw material as typed: supplier, price, real days, expected not before ordered', () => {
    const seed = createSeedState()
    const inHouse: Part = { ...part(seed, 'mfg-04'), ppc: { route: 'In-house', material: defaultMaterialFlow() } }
    const state = { ...seed, parts: seed.parts.map((item) => item.id === inHouse.id ? inHouse : item) }
    const planned = (change: Partial<ReturnType<typeof defaultMaterialFlow>>): Part => ({ ...inHouse, ppc: { route: 'In-house', material: { ...defaultMaterialFlow(), ...change } } })
    expect(issues(state, planned({ supplier: 'Steel‮ Co' }))).toEqual([['Raw material supplier', 'Material supplier contains hidden characters. Retype it.']])
    expect(issues(state, planned({ price: '-5' }))).toEqual([['Raw material price', 'Enter the material price as a number with up to two decimals, like 1250.50.']])
    expect(issues(state, planned({ orderDate: '2026-13-01' }))).toEqual([['Raw material order date', 'Material order date must be a real date.']])
    expect(issues(state, planned({ orderDate: '2026-10-05', expectedDate: '2026-10-02' }))).toEqual([['Raw material expected date', 'Material expected date cannot be before the order date.']])
    expect(issues(state, planned({ supplier: 'Steel Co', price: '1200', orderDate: '2026-09-20', expectedDate: '2026-10-02' }))).toEqual([])
  })

  it('makes a completed order read-only', () => {
    const machines = [{ code: '5069', status: 'Active' as const }, { code: '5071', status: 'Completed' as const }]
    expect(orderReadOnly(machines, '5071')).toBe('Order completed: its parts are read-only.')
    expect(orderReadOnly(machines, '5069')).toBeNull()
  })
})
