import type { CSSProperties } from 'react'
import { SEGMENT_LABEL, type SegmentKey } from '../../domain/quality'
import { tw } from '../../shared/styles/classes'

const SEGMENTS: SegmentKey[] = ['ok', 'awaiting', 'rework', 'reject', 'pending']

const RING_TONE = { card: 'q-ring-card', band: 'q-ring-band', hero: 'dir-readiness-ring' } as const

/** OK pieces against required pieces as a ring; `band` sits on a dark brand band, `hero` is the Director's large one. */
export function OkRing({ ok, total, tone = 'card' }: { ok: number; total: number; tone?: keyof typeof RING_TONE }) {
  const percent = total ? Math.round((Math.min(ok, total) / total) * 100) : 0
  return <span className={tw(`q-ring ${RING_TONE[tone]}`)} style={{ '--p': percent } as CSSProperties} role="img" aria-label={`${Math.min(ok, total)} of ${total} pieces OK`}>
    <b>{percent}%</b><small>OK</small>
  </span>
}

const summary = (totals: Record<SegmentKey, number>) => {
  const shown = SEGMENTS.filter((key) => totals[key] > 0)
  return shown.length ? shown.map((key) => `${SEGMENT_LABEL[key]} ${totals[key]}`).join(', ') : 'No pieces'
}

/** Where every piece stands, as one segmented bar with a legend of the non-zero buckets. */
export function PieceStack({ totals, size = 'sm' }: { totals: Record<SegmentKey, number>; size?: 'sm' | 'lg' }) {
  const shown = SEGMENTS.filter((key) => totals[key] > 0)
  return <div className="grid gap-2">
    <span className={tw(`q-stack q-stack-${size}`)} role="img" aria-label={summary(totals)}>
      {shown.map((key) => <span key={key} className={tw(`q-seg-${key}`)} style={{ flexGrow: totals[key] }} title={`${SEGMENT_LABEL[key]}: ${totals[key]}`} />)}
    </span>
    <ul className={tw('q-legend')}>{shown.map((key) => <li key={key}><i className={tw(`q-dot q-seg-${key}`)} aria-hidden="true" /><b>{totals[key]}</b>{SEGMENT_LABEL[key]}</li>)}</ul>
  </div>
}

/**
 * Pieces by bucket as one bar that sweeps in and re-flows as the live board changes; the To inspect
 * segment shimmers. Each segment's count is in its tooltip.
 */
export function PieceBar({ totals, size = 'row', label }: {
  totals: Record<SegmentKey, number>
  size?: 'row' | 'group'
  label?: string
}) {
  const shown = SEGMENTS.filter((key) => totals[key] > 0)
  return <span className={tw(`q-bar q-bar-${size}`)} role="img" aria-label={label ? `${label}: ${summary(totals)}` : summary(totals)} data-export-value={summary(totals)}>
    {shown.map((key) => <span key={key} data-seg={key} className={tw(`q-seg-${key}`)} style={{ flexGrow: totals[key] }} title={`${SEGMENT_LABEL[key]}: ${totals[key]} pcs`} />)}
  </span>
}
