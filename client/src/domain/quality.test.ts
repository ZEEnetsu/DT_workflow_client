import { describe, expect, it } from 'vitest'
import {
  arrivalLabel, boardSections, inspectQueue, inTab, isBackward, istToday, ledgerSegments, lockLabel, machineSummaries, okProgress, QUALITY_TABS, RETURN_STEPS, STATUS_TONE, VERDICT_TONE,
  verdictProblem, verdictStamp, type QualityTab, type VerdictDraft,
} from './quality'
import type { PieceLedger, QualityBoardPart } from './types'

const ledger = (extra: Partial<PieceLedger> & { required: number }): PieceLedger => ({ ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
const part = (id: string, extra: Partial<QualityBoardPart>): QualityBoardPart => ({
  id, units: 1, machineCode: '5069', partNo: `5069-001-${id}`, assemblyCode: '001', assemblyName: 'Base', partName: id, quantity: 4, priority: 'Normal', material: 'EN8', hardening: '', surfaceTreatment: '',
  qualityRevision: 1, status: 'Partial', ledger: ledger({ required: 4 }), lots: [], ...extra,
})
const draft = (counts: VerdictDraft['counts'], extra: Partial<VerdictDraft> = {}): VerdictDraft => ({
  counts, reason: '', findings: { rework: { defects: [], remark: '', photoCount: 0 }, reject: { defects: [], remark: '', photoCount: 0 } }, ...extra,
})

describe('quality board mapping', () => {
  it('uses one tone per outcome and status', () => {
    expect(VERDICT_TONE).toEqual({ ok: 'green', rework: 'amber', reject: 'red' })
    expect([STATUS_TONE['To inspect'], STATUS_TONE['Awaiting PPC'], STATUS_TONE.Locked, STATUS_TONE.Approved]).toEqual(['blue', 'purple', 'neutral', 'green'])
  })

  it('maps the server ledger into board buckets without recomputing it', () => {
    const segments = ledgerSegments(ledger({ required: 10, ok: 3, awaiting: 2, reworkToConfirm: 1, atVendor: 1, rejectToConfirm: 1, reordered: 1, originalPending: 1 }))
    expect(Object.fromEntries(segments.map((segment) => [segment.key, segment.count]))).toEqual({ ok: 3, awaiting: 2, rework: 2, reject: 2, pending: 1 })
    // A Designer quantity increase leaves pieces nobody has ordered: they count as not delivered.
    expect(ledgerSegments(ledger({ required: 6, ok: 4, shortfall: 2 })).find((segment) => segment.key === 'pending')!.count).toBe(2)
  })

  it('sorts parts into queue tabs and caps each part at its required pieces in the OK ring', () => {
    const parts = [
      part('a', { status: 'To inspect', ledger: ledger({ required: 4, awaiting: 4 }) }),
      part('b', { status: 'Locked', lock: { kind: 'not-ordered', label: 'Not ordered yet' }, ledger: ledger({ required: 2, originalPending: 2 }) }),
      part('c', { status: 'Awaiting PPC', ledger: ledger({ required: 3, ok: 1, reworkToConfirm: 1, rejectToConfirm: 1 }) }),
      part('d', { status: 'Approved', ledger: ledger({ required: 2, ok: 3 }) }),
    ]
    const tab = (key: QualityTab) => parts.filter((item) => inTab(item, key)).map((item) => item.id)
    expect(Object.fromEntries(QUALITY_TABS.map((key) => [key, tab(key)]))).toEqual({ all: ['a', 'b', 'c', 'd'], awaiting: ['a'], rework: ['c'], reject: ['c'], pending: ['b'], ok: ['d'] })
    expect(okProgress(parts)).toEqual({ ok: 3, required: 11, percent: 27 })
    expect(machineSummaries([{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5070', name: 'Rotary Station', status: 'Active' }], parts).map(({ code, parts: count, toInspect, percent }) => [code, count, toInspect, percent]))
      .toEqual([['5069', 4, 1, 27], ['5070', 0, 0, 0]])
  })

  it('queues the parts to inspect: this machine first, then priority, then the oldest delivery', () => {
    const lot = (deliveredAt: string) => [{ id: `l-${deliveredAt}`, round: 1, source: 'Delivery' as const, qty: 1, deliveredAt }]
    const parts = [
      part('a', { status: 'To inspect', lots: lot('2026-10-15T05:00:00Z') }),
      part('b', { status: 'To inspect', priority: 'Urgent', lots: lot('2026-10-16T05:00:00Z') }),
      part('c', { status: 'To inspect', lots: lot('2026-10-14T05:00:00Z') }),
      part('d', { status: 'To inspect', machineCode: '5070', lots: lot('2026-10-01T05:00:00Z') }),
      part('e', { status: 'Approved' }),
    ]
    expect(inspectQueue(parts).map((item) => item.id)).toEqual(['b', 'd', 'c', 'a'])
    expect(inspectQueue(parts, { machineCode: '5069', exclude: 'b' }).map((item) => item.id)).toEqual(['c', 'a', 'd'])
  })

  it('says where the next pieces are and flags late ones in India days', () => {
    const today = '2026-10-17'
    expect(istToday(new Date('2026-10-16T19:00:00Z'))).toBe('2026-10-17')
    expect(arrivalLabel({ stage: 'Ordered', due: '2026-10-22' }, today)).toEqual({ label: 'Ordered · due 22 Oct', tone: 'blue' })
    expect(arrivalLabel({ stage: 'Ordered', due: '2026-10-17' }, today)).toEqual({ label: 'Ordered · due today', tone: 'amber' })
    expect(arrivalLabel({ stage: 'Delayed', due: '2026-10-15' }, today)).toEqual({ label: 'Delayed · 2d late', tone: 'red' })
    expect(arrivalLabel({ stage: 'Ordered' }, today)).toEqual({ label: 'Ordered', tone: 'blue' })
    expect(arrivalLabel({ stage: 'PO to send' }, today)).toEqual({ label: 'PO to send', tone: 'neutral' })
    expect(arrivalLabel({ stage: 'In-house' }, today)).toEqual({ label: 'In-house · machining', tone: 'neutral' })
  })

  it('labels locked parts and stamps verdicts with who and when', () => {
    expect(lockLabel(part('x', { lock: { kind: 'in-house', label: '' } }))).toBe('In-house · awaiting machining')
    expect(lockLabel(part('x', { lock: { kind: 'awaiting-delivery', label: '' } }))).toBe('Awaiting receipt')
    expect(verdictStamp({ counts: { ok: 3, rework: 1, reject: 0 }, findings: {}, at: '2026-10-15T06:30:00.000Z', by: 'Quality Lead' })).toBe('OK 3 · Rework 1 · by Quality Lead · 15 Oct')
  })

  it('lists every active machine, empty ones too, with parts grouped by assembly', () => {
    const sections = boardSections([{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5070', name: 'Rotary Station', status: 'Active' }], [
      part('a', {}), part('b', {}), part('c', { assemblyCode: '002', assemblyName: 'Head' }),
    ])
    expect(sections.map((section) => [section.code, section.assemblies.map((assembly) => [assembly.key, assembly.parts.length])])).toEqual([
      ['5069', [['5069-001', 2], ['5069-002', 1]]],
      ['5070', []],
    ])
  })
})

describe('verdict rules', () => {
  const lot = { qty: 4 }
  it('needs every piece allocated, and a finding for rework and reject pieces', () => {
    expect(verdictProblem(draft({ ok: 0, rework: 0, reject: 0 }), lot)).toBe('Allocate 4 pieces more.')
    expect(verdictProblem(draft({ ok: 4, rework: 1, reject: 0 }), lot)).toBe('1 piece too many: this lot has 4.')
    expect(verdictProblem(draft({ ok: 4, rework: 0, reject: 0 }), lot)).toBeNull()
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }), lot)).toBe('Pick the rework defect.')
    const findings = { rework: { defects: ['Dimension' as const], remark: '  ', photoCount: 0 }, reject: { defects: [], remark: '', photoCount: 0 } }
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }, { findings }), lot)).toBe('Add a rework remark.')
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }, { findings: { ...findings, rework: { ...findings.rework, remark: 'Bore oversize', photoCount: 7 } } }), lot)).toBe('Keep up to 6 rework photos.')
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }, { findings: { ...findings, rework: { ...findings.rework, remark: 'Bore oversize' } } }), lot)).toBeNull()
  })

  it('keeps approved pieces and asks for a reason when a verdict is changed', () => {
    const verdict = { counts: { ok: 2, rework: 2, reject: 0 }, findings: { rework: { defects: ['Damage' as const], remark: 'Dented', photos: [] } }, at: '', by: 'Quality Lead' }
    const findings = { rework: { defects: ['Damage' as const], remark: 'Dented', photoCount: 0 }, reject: { defects: [], remark: '', photoCount: 0 } }
    expect(verdictProblem(draft({ ok: 1, rework: 3, reject: 0 }, { findings }), { qty: 4, verdict })).toBe('OK pieces are approved and stay approved: keep at least 2.')
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }, { findings }), { qty: 4, verdict })).toBe('Give a reason for changing the verdict.')
    expect(verdictProblem(draft({ ok: 3, rework: 1, reject: 0 }, { findings, reason: 'One dent polished out' }), { qty: 4, verdict })).toBeNull()
  })
})

describe('rework steps', () => {
  it('has two steps, At vendor then Received, and only moving back from Received needs a reason', () => {
    expect(RETURN_STEPS).toEqual(['At vendor', 'Received'])
    expect(isBackward('At vendor', 'Received')).toBe(false)
    expect(isBackward('Received', 'At vendor')).toBe(true)
  })
})
