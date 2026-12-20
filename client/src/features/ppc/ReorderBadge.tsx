import { orderQuantity, requiredPieces } from '../../domain/model'
import { pcs } from '../../domain/quality'
import type { Part } from '../../domain/types'
import { StatusBadge } from '../../shared/components/ui'
import type { PartFlag } from '../../shared/ui/PartCell'

/** Purple badge on a replacement order: it asks the vendor only for the replaced pieces. */
export function ReorderBadge({ part }: { part: Part }) {
  if (part.ppc.route !== 'Vendor' || !part.ppc.vendor?.reorder) return null
  const qty = orderQuantity(part)
  return <span className="inline-flex" title={`Replaces ${qty} of ${requiredPieces(part)} required`}><StatusBadge tone="purple">Re-order · {pcs(qty)}</StatusBadge></span>
}

/** The same words as a flag of the Part cell. */
export function reorderFlag(part: Part): PartFlag | null {
  if (part.ppc.route !== 'Vendor' || !part.ppc.vendor?.reorder) return null
  const qty = orderQuantity(part)
  return { label: `Re-order · ${pcs(qty)}`, signal: 'rework', title: `Replaces ${qty} of ${requiredPieces(part)} required` }
}
