import { describe, expect, it } from 'vitest'
import { digestEmail } from '../../src/modules/notifications/domain/digest-email.js'
import { openReminders } from '../../src/modules/notifications/domain/reminders.js'
import { daysBetween, istDay } from '../../src/modules/notifications/domain/time.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'

// 12 Oct 2026, 10:00 in India.
const NOW = new Date('2026-10-12T04:30:00Z')
const machine = { code: '5069', name: 'Bolt Press', status: 'Active' as const, publishedAt: '2026-10-11T05:00:00Z' }
const drawing = { id: 'pdf', name: 'a.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z' }
const part = (n: number, ppc: PartRecord['ppc'], extra: Partial<PartRecord> = {}): PartRecord => ({
  id: `p${n}`, machineCode: '5069', kind: 'MFG', partNo: `5069-001-00${n}`, partName: 'Plate', assemblyName: 'Base', priority: 'Normal', quantity: 1,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', drawing, ppc, ...extra,
})
const vendor = (flow: Record<string, unknown>) => ({ route: 'Vendor', vendor: { selectedVendorCodes: ['VEN-001'], rfqSubject: '', rfqBody: '', quotes: [], orderDate: '', deliveryStatus: 'Not ordered', ...flow } })
const state = (parts: PartRecord[], extra: Partial<WorkflowState> = {}): WorkflowState => ({
  ...emptyState(), machines: [machine], vendors: [{ code: 'VEN-001', name: 'Apex Precision' }], importedFiles: { '5069': { MFG: 'mfg.xlsx' } }, parts, ...extra,
})
const keys = (value: WorkflowState, now = NOW) => openReminders(value, [], now).map((notice) => notice.dedupeKey)

describe('India calendar days', () => {
  it('counts days in India time, not UTC', () => {
    // 19:00 UTC on 11 Oct is already 12 Oct in India.
    expect(istDay(new Date('2026-10-11T19:00:00Z'))).toBe('2026-10-12')
    expect(daysBetween('2026-10-09', '2026-10-12')).toBe(3)
    expect(daysBetween('2026-10-12', '2026-10-09')).toBe(-3)
  })
})

describe('reminder rules', () => {
  it('reminds PPC about a missing quote from the third day after the RFQ, grouped per vendor', () => {
    const sent = (at: string) => vendor({ rfqSentTo: { 'VEN-001': at } })
    // Sent at 23:00 IST on 9 Oct: that is day 3 on 12 Oct even though fewer than 72 hours passed.
    const parts = [part(1, sent('2026-10-09T17:30:00Z')), part(2, sent('2026-10-08T05:00:00Z')), part(3, sent('2026-10-10T05:00:00Z'))]
    const [reminder] = openReminders(state(parts), [], NOW)
    expect(reminder).toMatchObject({ role: 'ppc', kind: 'reminder', dedupeKey: 'rfq-no-quote:5069:VEN-001', link: '/ppc/quotations', title: 'No quote from Apex Precision yet' })
    expect(reminder.body).toBe('5069 · #1 · Bolt Press: 2 parts (5069-001-001, 5069-001-002). RFQ sent 8 Oct.')
    // A priced quote clears it; a blank price does not.
    const priced = part(1, vendor({ rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'VEN-001', price: '120', expectedDate: '' }] }))
    const blank = part(2, vendor({ rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'VEN-001', price: '', expectedDate: '' }] }))
    expect(keys(state([priced]))).toEqual([])
    expect(keys(state([blank]))).toEqual(['rfq-no-quote:5069:VEN-001'])
    // A direct order placed after RFQs stops waiting for their quotes.
    const directAfterRfq = part(3, vendor({ sourcing: 'Direct', selectedVendorCodes: ['VEN-002'], rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' } }))
    expect(keys(state([directAfterRfq]))).toEqual([])
  })

  it('reminds PPC to send an order two days after the winner was chosen, using the last change for older parts', () => {
    const quotes = [{ vendorCode: 'VEN-001', price: '100', expectedDate: '2026-10-30' }]
    const chosen = (at?: string) => vendor({ rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' }, quotes, winningVendorCode: 'VEN-001', ...(at ? { winnerChosenAt: at } : {}) })
    expect(keys(state([part(1, chosen('2026-10-11T05:00:00Z'))]))).toEqual([])
    expect(keys(state([part(1, chosen('2026-10-10T05:00:00Z'))]))).toEqual(['order-not-sent:5069'])
    expect(keys(state([part(1, chosen())], { audit: [{ partId: 'p1', at: '2026-10-11T05:00:00Z' }, { partId: 'p1', at: '2026-10-01T05:00:00Z' }] }))).toEqual([])
    expect(keys(state([part(1, chosen())], { audit: [{ partId: 'p1', at: '2026-10-09T05:00:00Z' }] }))).toEqual(['order-not-sent:5069'])
  })

  it('flags late vendor deliveries and late raw material the day after they were due', () => {
    const ordered = (expectedDate: string, deliveryStatus = 'Ordered', extra = {}) => vendor({ rfqSentTo: { 'VEN-001': '2026-10-01T00:00:00Z' }, quotes: [{ vendorCode: 'VEN-001', price: '100', expectedDate }], winningVendorCode: 'VEN-001', orderSentAt: '2026-10-02T00:00:00Z', deliveryStatus, ...extra })
    expect(keys(state([part(1, ordered('2026-10-12'))]))).toEqual([])
    expect(keys(state([part(1, ordered('2026-10-11'))]))).toEqual(['delivery-late:5069:VEN-001'])
    expect(keys(state([part(1, ordered('2026-10-01', 'Received'))]))).toEqual([])
    // A revised day the vendor gave replaces the agreed one.
    expect(keys(state([part(1, ordered('2026-10-01', 'Ordered', { revisedDate: '2026-10-12' }))]))).toEqual([])
    const [revised] = openReminders(state([part(1, ordered('2026-10-20', 'Ordered', { revisedDate: '2026-10-11' }))]), [], NOW)
    expect(revised).toMatchObject({ dedupeKey: 'delivery-late:5069:VEN-001', body: '5069 · #1 · Bolt Press: 1 part (5069-001-001) due 11 Oct and not yet received.' })
    // An unreadable revised day falls back to the agreed one, as Receiving judges Delayed.
    expect(keys(state([part(1, ordered('2026-10-11', 'Ordered', { revisedDate: '2026-13-01' }))]))).toEqual(['delivery-late:5069:VEN-001'])
    const material = (status: string, expectedDate: string) => ({ route: 'In-house', material: { supplier: '', price: '', orderDate: '', expectedDate, status, assignedMachinist: '' } })
    expect(keys(state([part(1, material('Ordered', '2026-10-11'))]))).toEqual(['material-late:5069'])
    expect(keys(state([part(1, material('Received', '2026-10-01'))]))).toEqual([])
    // Each opens the PPC page where that work is done: Receiving and In-house machining.
    const links = openReminders(state([part(1, ordered('2026-10-11')), part(2, material('Ordered', '2026-10-11'))]), [], NOW).map((notice) => [notice.type, notice.link])
    expect(links).toEqual(expect.arrayContaining([['delivery-late', '/ppc/receiving'], ['material-late', '/ppc/machining']]))
  })

  it('reminds Designer about lists and drawings from the third day after publishing', () => {
    const published = { ...machine, publishedAt: '2026-10-09T05:00:00Z' }
    expect(keys(state([], { importedFiles: {}, machines: [{ ...machine, publishedAt: '2026-10-10T05:00:00Z' }] }))).toEqual([])
    expect(keys(state([], { importedFiles: {}, machines: [published] }))).toEqual(['import-pending:5069', 'std-import-pending:5069'])
    expect(keys(state([], { importedFiles: {}, machines: [published], stdImportedOrders: ['5069'] }))).toEqual(['import-pending:5069'])
    const reminders = openReminders(state([part(1, { route: 'Unassigned' }, { drawing: undefined }), part(2, { route: 'Unassigned' }, { drawing: undefined })], { machines: [published] }), [], NOW)
    expect(reminders).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'designer', dedupeKey: 'drawing-pending:5069', link: '/designer', body: 'Model 5069 · Bolt Press: 2 MFG parts still need a PDF drawing (published 9 Oct).' }), expect.objectContaining({ role: 'electrical', dedupeKey: 'std-import-pending:5069', link: '/electrical' })]))
  })

  it('warns the Director three days before delivery and escalates once the date passes', () => {
    const due = (expectedDeliveryDate: string) => openReminders(state([], { machines: [{ ...machine, expectedDeliveryDate }] }), [], NOW)
    expect(due('2026-10-16')).toEqual([])
    expect(due('2026-10-15')).toMatchObject([{ role: 'director', type: 'project-due', title: 'Project due in 3 days', link: '/director/projects/5069' }])
    expect(due('2026-10-12')).toMatchObject([{ type: 'project-due', title: 'Project due today' }])
    expect(due('2026-10-10')).toMatchObject([{ type: 'project-overdue', severity: 'danger', dedupeKey: 'project-overdue:5069', body: '5069 · #1 · Bolt Press was due 10 Oct (2 days ago) and is still active.' }])
  })

  it('reminds Quality about delivered lots still uninspected from the next India day', () => {
    const lot = (id: string, deliveredAt: string, extra: Record<string, unknown> = {}) => ({ id, round: 1, source: 'Delivery' as const, qty: 1, deliveredAt, deliveredBy: 'PPC', ...extra })
    const inspected = { counts: { ok: 1, rework: 0, reject: 0 }, findings: {}, at: '2026-10-11T06:00:00Z', by: 'Quality', byId: 'q' }
    const delivered = (n: number, lots: ReturnType<typeof lot>[]) => part(n, vendor({ deliveryStatus: 'Received' }), { quality: { revision: 1, lots, reworks: [], issues: [] } })
    // 23:00 IST on 11 Oct is already a day old on 12 Oct.
    const parts = [delivered(1, [lot('l1', '2026-10-11T17:30:00Z')]), delivered(2, [lot('l2', '2026-10-10T05:00:00Z'), lot('l3', '2026-10-11T05:00:00Z')])]
    expect(openReminders(state(parts), [], NOW)).toMatchObject([{
      role: 'quality', kind: 'reminder', type: 'inspect-overdue', severity: 'warning', link: '/quality', machineCode: '5069', dedupeKey: 'inspect-overdue:5069',
      title: 'Inspection overdue', body: '5069 · #1 · Bolt Press: 2 parts (5069-001-001, 5069-001-002) received 10 Oct and not yet inspected.',
    }])
    // Delivered today, inspected or withdrawn lots do not count; neither do inactive projects.
    expect(keys(state([delivered(1, [lot('l1', '2026-10-12T01:00:00Z')])]))).toEqual([])
    expect(keys(state([delivered(1, [lot('l1', '2026-10-01T00:00:00Z', { verdict: inspected })])]))).toEqual([])
    expect(keys(state([delivered(1, [lot('l1', '2026-10-01T00:00:00Z', { voidedAt: '2026-10-02T00:00:00Z' })])]))).toEqual([])
    expect(keys(state([delivered(1, [lot('l1', '2026-10-01T00:00:00Z')])], { machines: [{ ...machine, status: 'Completed' }] }))).toEqual([])
  })

  it('ignores completed projects and keeps failed mail open until it is resolved', () => {
    const late = part(1, { route: 'In-house', material: { status: 'Ordered', expectedDate: '2026-10-01' } })
    expect(keys(state([late], { machines: [{ ...machine, status: 'Completed', expectedDeliveryDate: '2026-10-01' }] }))).toEqual([])
    const dispatches = [
      { id: 'd1', machineCode: '5069', kind: 'ORDER' as const, vendorName: 'Apex Precision', status: 'uncertain', parts: 2, poNumber: 'PO-26-00004' },
      { id: 'd2', machineCode: '5069', kind: 'RFQ' as const, vendorName: 'Apex Precision', status: 'failed', parts: 1 },
      { id: 'd3', machineCode: '5069', kind: 'RFQ' as const, vendorName: 'Apex Precision', status: 'sent', parts: 1 },
    ]
    expect(openReminders(state([]), dispatches, NOW)).toMatchObject([
      { role: 'ppc', dedupeKey: 'mail:d1', link: '/ppc/orders', title: 'Check the mailbox: Purchase order PO-26-00004 to Apex Precision may not have gone out' },
      { role: 'ppc', dedupeKey: 'mail:d2', link: '/ppc/quotations', title: 'RFQ email to Apex Precision failed', body: '5069 · #1 · 1 part. Retry with Send all pending RFQs.' },
    ])
  })

  it('tells the Director and PPC when a cancellation email did not go out', () => {
    const dispatches = [
      { id: 'c1', machineCode: '5069-2', kind: 'CANCEL' as const, vendorName: 'Apex Precision', status: 'failed', parts: 2, poNumber: 'PO-26-00004' },
      { id: 'c2', machineCode: '5069', kind: 'WITHDRAW' as const, vendorName: 'Apex Precision', status: 'uncertain', parts: 1 },
    ]
    const notices = openReminders(state([]), dispatches, NOW)
    expect(notices.map((notice) => [notice.role, notice.dedupeKey, notice.link])).toEqual([
      ['director', 'mail:c1', '/director/projects/5069-2'], ['ppc', 'mail:c1', '/ppc/receiving'],
      ['director', 'mail:c2', '/director/projects/5069'], ['ppc', 'mail:c2', '/ppc/receiving'],
    ])
    expect(notices[0]).toMatchObject({ severity: 'danger', title: 'Cancellation email for PO-26-00004 to Apex Precision not sent', body: '5069 · #2 · 2 parts. The cancellation took effect; the vendor has not been told yet. Retry under Vendor orders.' })
    expect(notices[1].body).toContain('Retry from the Cancelled tab.')
    expect(notices[2].title).toBe('Check the mailbox: RFQ withdrawal email to Apex Precision may not have gone out')
  })
})

describe('digest email', () => {
  it('lists reminders before updates, escapes text and links into the app', () => {
    const email = digestEmail({ name: 'Priya <Designer>', day: '2026-10-12', publicUrl: 'https://workflow.densotech.in', items: [
      { kind: 'update', severity: 'info', title: 'New project 5069', body: 'Import the lists.', link: '/designer' },
      { kind: 'reminder', severity: 'warning', title: 'Drawings pending', body: '2 MFG parts', link: '/designer' },
    ] })
    expect(email.subject).toBe('Workflow summary · 12 Oct: 1 needs attention, 1 update')
    expect(email.html).toContain('Priya &lt;Designer&gt;')
    expect(email.html.indexOf('Drawings pending')).toBeLessThan(email.html.indexOf('New project 5069'))
    expect(email.html).toContain('href="https://workflow.densotech.in/designer"')
    expect(email.text).toContain('NEEDS ATTENTION\n- Drawings pending')
  })
})
