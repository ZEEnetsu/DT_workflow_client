import type { DefectCategory, PieceLedger, QualityBoard, QualityBoardLot, QualityBoardPart, QualityLock, QualityPartStatus, QualityVerdictView } from './types'

// Labels and tones for the Quality board. The piece ledger and part status come from the server; this file only maps them.

export const DEFECTS: readonly DefectCategory[] = ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other']
/** Work for Quality first, finished and locked parts last. */
export const QUALITY_STATUSES: readonly QualityPartStatus[] = ['To inspect', 'Awaiting PPC', 'In rework', 'Re-ordered', 'Partial', 'Approved', 'Locked']
export const MAX_PHOTOS = 6
export const MAX_REMARK = 1000

/** StatusBadge tones: OK positive, Rework warning, Reject danger, To inspect accent, Awaiting PPC purple, Locked neutral. */
export type QualityTone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'purple'
export const STATUS_TONE: Record<QualityPartStatus, QualityTone> = {
  'To inspect': 'blue', 'Awaiting PPC': 'purple', 'In rework': 'amber', 'Re-ordered': 'red', Partial: 'neutral', Approved: 'green', Locked: 'neutral',
}
export type VerdictKey = 'ok' | 'rework' | 'reject'
export const VERDICT_KEYS: readonly VerdictKey[] = ['ok', 'rework', 'reject']
export const VERDICT_LABEL: Record<VerdictKey, string> = { ok: 'OK', rework: 'Rework', reject: 'Reject' }
export const VERDICT_TONE: Record<VerdictKey, QualityTone> = { ok: 'green', rework: 'amber', reject: 'red' }

const LOCK_LABELS: Record<QualityLock['kind'], string> = {
  'not-ordered': 'Not ordered yet', 'awaiting-delivery': 'Awaiting delivery', 'in-house': 'In-house · awaiting machining',
}
export const isLocked = (part: Pick<QualityBoardPart, 'status'>) => part.status === 'Locked'
export const lockLabel = (part: Pick<QualityBoardPart, 'lock'>) => part.lock ? part.lock.label || LOCK_LABELS[part.lock.kind] : 'Locked'

/** Lots still waiting for a verdict. */
export const openLots = (part: Pick<QualityBoardPart, 'lots'>) => part.lots.filter((lot) => !lot.verdict)
/** A verdict Quality may still correct: recorded, not yet confirmed by PPC. */
export const isEditable = (lot: QualityBoardLot) => !!lot.verdict && !lot.finalizedAt

/** Ledger buckets as the board shows them: rework and reject include pieces already sent back or re-ordered. */
export type SegmentKey = 'ok' | 'awaiting' | 'rework' | 'reject' | 'pending'
export const SEGMENT_LABEL: Record<SegmentKey, string> = { ok: 'OK', awaiting: 'To inspect', rework: 'Rework', reject: 'Reject', pending: 'Not delivered' }
export function ledgerSegments(ledger: PieceLedger): { key: SegmentKey; count: number }[] {
  return [
    { key: 'ok', count: ledger.ok },
    { key: 'awaiting', count: ledger.awaiting },
    { key: 'rework', count: ledger.reworkToConfirm + ledger.atVendor },
    { key: 'reject', count: ledger.rejectToConfirm + ledger.reordered },
    { key: 'pending', count: ledger.originalPending + Math.max(0, ledger.shortfall) },
  ]
}

/** OK pieces against required pieces over a set of parts; a part never counts more OK pieces than it needs. */
export function okProgress(parts: readonly Pick<QualityBoardPart, 'ledger'>[]) {
  const required = parts.reduce((sum, part) => sum + part.ledger.required, 0)
  const ok = parts.reduce((sum, part) => sum + Math.min(part.ledger.ok, part.ledger.required), 0)
  return { ok, required, percent: required ? Math.round((ok / required) * 100) : 0 }
}

/** Ledger totals over a set of parts, for an assembly's stack bar. */
export function sumSegments(parts: readonly Pick<QualityBoardPart, 'ledger'>[]) {
  const totals: Record<SegmentKey, number> = { ok: 0, awaiting: 0, rework: 0, reject: 0, pending: 0 }
  for (const part of parts) for (const segment of ledgerSegments(part.ledger)) totals[segment.key] += segment.count
  return totals
}

/** The KPI strip: parts with a lot to inspect, pieces by outcome, and parts not yet inspectable. */
export function qualityKpis(parts: readonly QualityBoardPart[]) {
  const totals = sumSegments(parts)
  return {
    toInspect: parts.filter((part) => part.status === 'To inspect').length,
    approved: totals.ok,
    rework: totals.rework,
    reject: totals.reject,
    locked: parts.filter(isLocked).length,
  }
}

export const pieces = (count: number) => `${count} ${count === 1 ? 'piece' : 'pieces'}`
export const stampDay = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(date)
}
/** "OK 3 · Rework 1 · by Quality Lead · 15 Oct": the non-zero counts, who inspected and when. */
export function verdictStamp(verdict: QualityVerdictView) {
  const counts = VERDICT_KEYS.filter((key) => verdict.counts[key] > 0).map((key) => `${VERDICT_LABEL[key]} ${verdict.counts[key]}`)
  return [...counts, `by ${verdict.by}`, stampDay(verdict.at)].join(' · ')
}

export interface MachineSection { code: string; name: string; parts: QualityBoardPart[]; assemblies: AssemblySection[] }
export interface AssemblySection { key: string; machineCode: string; code: string; name: string; parts: QualityBoardPart[] }
/** Every active machine with its parts grouped by assembly, in the server's order. */
export function boardSections(machines: QualityBoard['machines'], parts: readonly QualityBoardPart[]): MachineSection[] {
  return machines.map((machine) => {
    const mine = parts.filter((part) => part.machineCode === machine.code)
    const assemblies = new Map<string, AssemblySection>()
    for (const part of mine) {
      const key = `${machine.code}-${part.assemblyCode}`
      const group = assemblies.get(key) ?? { key, machineCode: machine.code, code: part.assemblyCode, name: part.assemblyName, parts: [] }
      group.parts.push(part)
      assemblies.set(key, group)
    }
    return { ...machine, parts: mine, assemblies: [...assemblies.values()] }
  })
}

export interface FindingDraft { defects: DefectCategory[]; remark: string; photoCount: number }
export interface VerdictDraft { counts: Record<VerdictKey, number>; findings: Record<'rework' | 'reject', FindingDraft>; reason: string }

/** What still stops a verdict from being saved (the server checks the same rules), or null when it can be saved. */
export function verdictProblem(draft: VerdictDraft, lot: Pick<QualityBoardLot, 'qty' | 'verdict'>): string | null {
  const values = VERDICT_KEYS.map((key) => draft.counts[key])
  if (!values.every((value) => Number.isInteger(value) && value >= 0)) return 'Counts must be whole numbers.'
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total < lot.qty) return `Allocate ${pieces(lot.qty - total)} more.`
  if (total > lot.qty) return `${pieces(total - lot.qty)} too many: this lot has ${lot.qty}.`
  const before = lot.verdict?.counts.ok ?? 0
  if (draft.counts.ok < before) return `OK pieces are approved and stay approved: keep at least ${before}.`
  for (const key of ['rework', 'reject'] as const) {
    if (!draft.counts[key]) continue
    const finding = draft.findings[key]
    const name = VERDICT_LABEL[key].toLowerCase()
    if (!finding.defects.length) return `Pick the ${name} defect.`
    if (!finding.remark.trim()) return `Add a ${name} remark.`
    if (finding.remark.trim().length > MAX_REMARK) return `Shorten the ${name} remark to ${MAX_REMARK} characters.`
    if (finding.photoCount > MAX_PHOTOS) return `Keep up to ${MAX_PHOTOS} ${name} photos.`
  }
  if (lot.verdict && !draft.reason.trim()) return 'Give a reason for changing the verdict.'
  return null
}
