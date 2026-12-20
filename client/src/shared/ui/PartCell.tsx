import { I } from './icons'
import type { Part } from '../../domain/types'
import { PartPreview } from '../components/ui'
import type { Signal } from './Status'

/** A word about the order behind the row: "Re-order · 2 pcs", "Cancellation requested". */
export interface PartFlag { label: string; signal?: Signal; title?: string }

/** The flags of a row as a quiet line, e.g. below its status. Excel has them in Part name (see `PartCell`). */
export function PartFlags({ flags }: { flags: PartFlag[] }) {
  if (!flags.length) return null
  return <small className="ui-flags" data-export="skip">{flags.map((flag) => <span key={flag.label} data-s={flag.signal} title={flag.title}>{flag.label}</span>)}</small>
}

/** Excel keeps the merged Part column as separate columns. */
export const PART_COLUMNS = ['Part no.', 'Preview', 'Part name', 'Assembly'] as const

/**
 * The one Part column of every sheet: picture, name, number. A press on the name opens the details. The assembly
 * stands here only while the sheet is sorted by a column, because the group row says it otherwise.
 */
export function PartCell({ part, onOpen, assembly = false, downloadable, flags = [] }: {
  part: Pick<Part, 'partNo' | 'partName' | 'assemblyName' | 'preview'>
  onOpen?: () => void
  assembly?: boolean
  /** Whether the large picture can be saved. */
  downloadable?: boolean
  /** Shown elsewhere in the row with `PartFlags`; Excel keeps them in the Part name column, as the sheets always did. */
  flags?: PartFlag[]
}) {
  const name = flags.length ? <span data-export-value={[part.partName, ...flags.map((flag) => flag.label)].join(' · ')}>{part.partName}</span> : part.partName
  return <div className="ui-part">
    <span className="ui-part-photo" data-export-part="Preview"><PartPreview part={part} downloadable={downloadable} empty={<I.part size={14} className="text-field" aria-hidden="true" />} /></span>
    <span className="ui-part-text">
      {onOpen
        ? <button type="button" title={part.partName} aria-label={`Open ${part.partNo} details`} aria-haspopup="dialog" onClick={onOpen}><span data-export-part="Part name">{name}</span></button>
        : <strong title={part.partName} data-export-part="Part name">{name}</strong>}
      <small><span data-export-part="Part no.">{part.partNo}</span><span hidden={!assembly}>, <span data-export-part="Assembly">{part.assemblyName}</span></span></small>
    </span>
  </div>
}
