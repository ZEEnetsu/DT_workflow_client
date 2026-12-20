import { issuePiecesText, openIssuesOf, type KitSegment, type StackSegment } from '../../domain/assembly'
import type { AssemblyBoardAssembly } from '../../domain/types'
import { Bar, type BarPart } from '../../shared/ui/Progress'

/** Kit bar colours: the Quality board's, plus issue, in-house and quantity-changed pieces. */
const SEGMENT_LOOK: Record<KitSegment, Pick<BarPart, 'signal' | 'stripes'>> = {
  ok: { signal: 'done' }, awaiting: { signal: 'active' }, issue: { signal: 'problem', stripes: true }, rework: { signal: 'rework' }, rejected: { signal: 'problem' }, reordered: { signal: 'hold' },
  inHouse: { signal: 'active', stripes: true }, notDelivered: { signal: 'idle' }, changed: { signal: 'todo' },
}
export const kitParts = (segments: readonly StackSegment[]): BarPart[] => segments.map((segment) => ({ ...segment, ...SEGMENT_LOOK[segment.key] }))

/** The pieces of a kit or a part; whatever `total` leaves over stays empty. */
export const KitStack = ({ segments, total, legend }: { segments: readonly StackSegment[]; total: number; legend?: boolean }) => <Bar parts={kitParts(segments)} total={total} legend={legend} />

/** The row's red flag: where the pieces sent back are, or machines building without a complete kit. */
export function issueText(assembly: AssemblyBoardAssembly) {
  return openIssuesOf(assembly).length ? `Issue · ${issuePiecesText(assembly.parts)}` : 'Issue · kit short'
}

/** "2 of 3 kits" with how many no build holds yet. */
export const kitsText = (assembly: Pick<AssemblyBoardAssembly, 'kits' | 'units' | 'free'>) =>
  `${Math.min(assembly.kits, assembly.units)} of ${assembly.units} ${assembly.units === 1 ? 'kit' : 'kits'}${assembly.free ? ` · ${assembly.free} free` : ''}`
