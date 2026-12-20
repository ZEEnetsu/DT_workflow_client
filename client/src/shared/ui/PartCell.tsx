import { Box } from 'lucide-react'
import type { Part } from '../../domain/types'
import { PartPreview } from '../components/ui'

/** Excel keeps the merged Part column as separate columns. */
export const PART_COLUMNS = ['Part no.', 'Preview', 'Part name', 'Assembly'] as const

/**
 * The one Part column of every sheet: picture, name, number. A press on the name opens the details. The assembly
 * stands here only while the sheet is sorted by a column, because the group row says it otherwise.
 */
export function PartCell({ part, onOpen, assembly = false, downloadable }: {
  part: Pick<Part, 'partNo' | 'partName' | 'assemblyName' | 'preview'>
  onOpen?: () => void
  assembly?: boolean
  /** Whether the large picture can be saved. */
  downloadable?: boolean
}) {
  return <div className="ui-part">
    <span className="ui-part-photo" data-export-part="Preview"><PartPreview part={part} downloadable={downloadable} empty={<Box size={14} className="text-field" aria-hidden="true" />} /></span>
    <span className="ui-part-text">
      {onOpen
        ? <button type="button" title={part.partName} aria-label={`Open ${part.partNo} details`} aria-haspopup="dialog" onClick={onOpen}><span data-export-part="Part name">{part.partName}</span></button>
        : <strong title={part.partName} data-export-part="Part name">{part.partName}</strong>}
      <small><span data-export-part="Part no.">{part.partNo}</span><span hidden={!assembly}>, <span data-export-part="Assembly">{part.assemblyName}</span></span></small>
    </span>
  </div>
}
