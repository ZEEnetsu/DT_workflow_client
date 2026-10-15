import type { CSSProperties } from 'react'
import { ChevronDown, Lock } from 'lucide-react'
import { isLocked, okProgress, SEGMENT_LABEL, sumSegments, type AssemblySection, type SegmentKey } from '../../domain/quality'
import { tw } from '../../shared/styles/classes'
import { PartTile } from './PartTile'

const SEGMENTS: SegmentKey[] = ['ok', 'awaiting', 'rework', 'reject', 'pending']

/** OK pieces against required pieces as a ring; `band` sits on the machine header's dark band. */
export function OkRing({ ok, total, tone = 'card' }: { ok: number; total: number; tone?: 'card' | 'band' }) {
  const percent = total ? Math.round((Math.min(ok, total) / total) * 100) : 0
  return <span className={tw(`q-ring q-ring-${tone}`)} style={{ '--p': percent } as CSSProperties} role="img" aria-label={`${Math.min(ok, total)} of ${total} pieces OK`}>
    <b>{percent}%</b><small>OK</small>
  </span>
}

/** Where every piece stands, as one segmented bar with a legend of the non-zero buckets. */
export function PieceStack({ totals, size = 'sm' }: { totals: Record<SegmentKey, number>; size?: 'sm' | 'lg' }) {
  const shown = SEGMENTS.filter((key) => totals[key] > 0)
  return <div className="grid gap-2">
    <span className={tw(`q-stack q-stack-${size}`)} role="img" aria-label={shown.length ? shown.map((key) => `${SEGMENT_LABEL[key]} ${totals[key]}`).join(', ') : 'No pieces'}>
      {shown.map((key) => <span key={key} className={tw(`q-seg-${key}`)} style={{ flexGrow: totals[key] }} title={`${SEGMENT_LABEL[key]}: ${totals[key]}`} />)}
    </span>
    <ul className={tw('q-legend')}>{shown.map((key) => <li key={key}><i className={tw(`q-dot q-seg-${key}`)} aria-hidden="true" /><b>{totals[key]}</b>{SEGMENT_LABEL[key]}</li>)}</ul>
  </div>
}

/** One assembly: OK ring, piece mix and counts; opens into big tiles of its parts. */
export function QualityAssemblyCard({ assembly, open, onToggle, onOpenPart }: { assembly: AssemblySection; open: boolean; onToggle: () => void; onOpenPart: (partId: string) => void }) {
  const progress = okProgress(assembly.parts)
  const toInspect = assembly.parts.filter((part) => part.status === 'To inspect').length
  const locked = assembly.parts.filter(isLocked).length
  const tilesId = `q-tiles-${assembly.key}`
  return <article className={tw('q-asm')} data-open={open} data-hot={toInspect > 0} aria-label={`Assembly ${assembly.key} ${assembly.name}`}>
    <button type="button" className={tw('q-asm-head')} aria-expanded={open} aria-controls={open ? tilesId : undefined} onClick={onToggle}>
      <OkRing ok={progress.ok} total={progress.required} />
      <span className={tw('q-asm-title')}>
        <small>{assembly.key}</small>
        <strong>{assembly.name}</strong>
        <span>{assembly.parts.length} {assembly.parts.length === 1 ? 'part' : 'parts'} · {progress.required} pcs{locked > 0 && <> · <Lock size={11} aria-hidden="true" className="inline align-[-1px]" /> {locked} locked</>}</span>
      </span>
      {toInspect > 0 && <span className={tw('q-hot-chip')}><span className={tw('q-pulse')} aria-hidden="true" />{toInspect} to inspect</span>}
      <ChevronDown size={18} className={tw('q-asm-chevron')} aria-hidden="true" />
    </button>
    <div className={tw('q-asm-stack')}><PieceStack totals={sumSegments(assembly.parts)} /></div>
    {open && <div id={tilesId} className={tw('q-tiles')}>{assembly.parts.map((part) => <PartTile key={part.id} part={part} onOpen={() => onOpenPart(part.id)} />)}</div>}
  </article>
}
