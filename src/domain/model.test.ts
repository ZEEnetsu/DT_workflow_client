import { describe, expect, it } from 'vitest'
import { createSeedState, defaultMaterialFlow, defaultVendorFlow, demoUsers } from '../data/demo'
import { commitPart, sendOrder, sendRfq } from './model'
import type { AppState, Part } from './types'

const part = (state: AppState, id: string) => state.parts.find((item) => item.id === id)!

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
  it('limits RFQs to five vendors and records one message for each selected recipient', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-03')
    const overLimit = { ...current, ppc: { ...current.ppc, vendor: { ...current.ppc.vendor!, selectedVendorCodes: ['VEN-001', 'VEN-002', 'VEN-003', 'VEN-004', 'VEN-005', 'VEN-006'] } } }
    expect(() => commitPart(state, overLimit, demoUsers.ppc, 'Select vendors')).toThrow(/five vendors/i)
    const sent = sendRfq(state, current.id, demoUsers.ppc, '2026-09-29T11:00:00.000Z')
    const messages = sent.emails.filter((email) => email.partId === current.id)
    expect(messages).toHaveLength(2)
    expect(messages.map((email) => email.vendorCode)).toEqual(['VEN-001', 'VEN-002'])
    expect(messages[0].subject).toContain(current.partNo)
    expect(messages[0].attachmentNames).toContain(current.drawing?.name)
    expect(() => sendRfq(sent, current.id, demoUsers.ppc)).toThrow(/already been sent/i)
  })

  it('requires a completed winning quote before recording an order email', () => {
    const state = createSeedState()
    const current = part(state, 'mfg-03')
    const sent = sendRfq(state, current.id, demoUsers.ppc, '2026-09-29T11:00:00.000Z')
    expect(() => sendOrder(sent, current.id, demoUsers.ppc)).toThrow(/winning vendor, price, and expected delivery/i)
    const withWinner = commitPart(sent, {
      ...part(sent, current.id),
      ppc: { route: 'Vendor', vendor: {
        ...part(sent, current.id).ppc.vendor!,
        quotes: [{ vendorCode: 'VEN-001', price: '12500', expectedDate: '2026-10-08' }],
        winningVendorCode: 'VEN-001',
      } },
    }, demoUsers.ppc, 'Apex quote selected')
    const ordered = sendOrder(withWinner, current.id, demoUsers.ppc, '2026-09-29T12:00:00.000Z')
    expect(part(ordered, current.id).ppc.vendor?.orderDate).toBe('2026-09-29')
    expect(part(ordered, current.id).ppc.vendor?.deliveryStatus).toBe('Ordered')
    expect(ordered.emails.find((email) => email.kind === 'ORDER' && email.partId === current.id)?.vendorCode).toBe('VEN-001')
  })

  it('cannot request quotations for an undrawn part', () => {
    const state = createSeedState()
    const undrawn = part(state, 'mfg-08')
    const vendorPart = { ...undrawn, ppc: { route: 'Vendor' as const, vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'] } } }
    const modified = { ...state, parts: state.parts.map((item) => item.id === undrawn.id ? vendorPart : item) }
    expect(() => sendRfq(modified, undrawn.id, demoUsers.ppc)).toThrow(/not ready/i)
  })
})
