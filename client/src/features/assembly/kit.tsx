import { issuePiecesText, openIssuesOf, type KitSegment, type StackSegment } from '../../domain/assembly'
import type { AssemblyBoardAssembly } from '../../domain/types'
import { tw } from '../../shared/styles/classes'

/** Kit bar colours: the Quality board's piece colours, plus issue, in-house and quantity-changed pieces. */
export const SEGMENT_CLASS: Record<KitSegment, string> = {
  ok: 'q-seg-ok', awaiting: 'q-seg-awaiting', issue: 'asm-seg-issue', rework: 'q-seg-rework', rejected: 'q-seg-reject', reordered: 'asm-seg-reordered',
  inHouse: 'asm-seg-inhouse', notDelivered: 'q-seg-pending', changed: 'asm-seg-changed',
}

/** Pieces as one segmented bar; whatever `total` leaves over stays empty track. */
export function KitStack({ segments, total, size = 'sm', legend = false }: { segments: readonly StackSegment[]; total: number; size?: 'sm' | 'lg'; legend?: boolean }) {
  const shown = segments.filter((segment) => segment.count > 0)
  const rest = Math.max(0, total - shown.reduce((sum, segment) => sum + segment.count, 0))
  return <div className="grid min-w-0 gap-2">
    <span className={tw(`q-stack q-stack-${size}`)} role="img" aria-label={shown.length ? shown.map((segment) => `${segment.label} ${segment.count}`).join(', ') : 'No pieces'}>
      {shown.map((segment) => <span key={segment.key} className={tw(SEGMENT_CLASS[segment.key])} style={{ flexGrow: segment.count }} title={`${segment.label}: ${segment.count}`} />)}
      {rest > 0 && <span className={tw('q-seg-free')} style={{ flexGrow: rest }} />}
    </span>
    {legend && <ul className={tw('q-legend')}>{shown.map((segment) => <li key={segment.key}><i className={tw(`q-dot ${SEGMENT_CLASS[segment.key]}`)} aria-hidden="true" /><b>{segment.count}</b>{segment.label}</li>)}</ul>}
  </div>
}

/** The row's red flag: where the pieces sent back are, or machines building without a complete kit. */
export function issueText(assembly: AssemblyBoardAssembly) {
  return openIssuesOf(assembly).length ? `Issue · ${issuePiecesText(assembly.parts)}` : 'Issue · kit short'
}

/** "2 of 3 kits" with how many no build holds yet. */
export const kitsText = (assembly: Pick<AssemblyBoardAssembly, 'kits' | 'units' | 'free'>) =>
  `${Math.min(assembly.kits, assembly.units)} of ${assembly.units} ${assembly.units === 1 ? 'kit' : 'kits'}${assembly.free ? ` · ${assembly.free} free` : ''}`
