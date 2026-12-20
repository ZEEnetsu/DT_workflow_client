import { SEGMENT_LABEL, type SegmentKey } from '../../domain/quality'
import { Bar, Ring, type BarPart } from '../../shared/ui/Progress'
import type { Signal } from '../../shared/ui/Status'

const SEGMENT_SIGNAL: Record<SegmentKey, Signal> = { ok: 'done', awaiting: 'active', rework: 'rework', reject: 'problem', pending: 'idle' }
const partsOf = (totals: Record<SegmentKey, number>): BarPart[] =>
  (['ok', 'awaiting', 'rework', 'reject', 'pending'] as const).map((key) => ({ key, label: SEGMENT_LABEL[key], count: totals[key], signal: SEGMENT_SIGNAL[key] }))

/** OK pieces against required pieces. */
export function OkRing({ ok, total, size = 64 }: { ok: number; total: number; size?: number }) {
  const done = Math.min(ok, total)
  return <Ring share={total ? done / total : 0} size={size} label={`${done} of ${total} pieces OK`}><b>{total ? Math.round((done / total) * 100) : 0}%</b><small>OK</small></Ring>
}

/** Where every piece stands, with the numbers below. */
export const PieceStack = ({ totals }: { totals: Record<SegmentKey, number> }) => <Bar parts={partsOf(totals)} legend />

/** Where every piece stands, as the bar alone: a row of a sheet, or the order's progress. */
export function PieceBar({ totals, label }: { totals: Record<SegmentKey, number>; label?: string }) {
  const parts = partsOf(totals), shown = parts.filter((part) => part.count > 0)
  return <Bar parts={parts} label={label} value={shown.length ? shown.map((part) => `${part.label} ${part.count}`).join(', ') : 'No pieces'} />
}
