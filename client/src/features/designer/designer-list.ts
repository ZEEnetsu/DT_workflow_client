import type { Attachment, Part, PartKind } from '../../domain/types'
import type { FilterField } from '../../shared/components/Filters'

export type ListView = PartKind | 'MERGED'

/** The machine's parts for this tab, and those matching the search; Filters narrow `visible` further. */
export function selectDesignerParts(parts: Part[], machineCode: string, view: ListView, search: string) {
  const list = parts.filter((part) => part.machineCode === machineCode && (view === 'MERGED' || part.kind === view))
  const query = search.trim().toLowerCase()
  const visible = list.filter((part) => `${part.partNo} ${part.partName} ${part.assemblyName} ${part.material}`.toLowerCase().includes(query))
  return { list, visible }
}

const attached = (file?: Attachment) => file ? 'Attached' : 'Missing'
// MFG-only details are blank on STD rows of the merged list.
const mfg = (part: Part, value: string) => part.kind === 'MFG' ? value : ''

/** Designer filter fields; MFG-only fields are hidden on the STD list. */
export function designerFilterFields(view: ListView): FilterField<Part>[] {
  const stdOnly = view === 'STD'
  return [
    { key: 'assembly', label: 'Assembly', values: (part) => part.assemblyName },
    { key: 'priority', label: 'Priority', values: (part) => part.priority, order: ['Urgent', 'High', 'Normal'] },
    { key: 'type', label: 'Type', values: (part) => part.kind, order: ['MFG', 'STD'], hidden: view !== 'MERGED' },
    { key: 'material', label: 'Material', values: (part) => part.material },
    { key: 'hardening', label: 'Hardening', values: (part) => mfg(part, part.hardening), hidden: stdOnly },
    { key: 'surfaceTreatment', label: 'Surface treatment', values: (part) => mfg(part, part.surfaceTreatment), hidden: stdOnly },
    { key: 'drawnBy', label: 'Drawn by', values: (part) => mfg(part, part.drawnBy), hidden: stdOnly },
    { key: 'drawing', label: 'Drawing PDF', values: (part) => mfg(part, attached(part.drawing)), order: ['Attached', 'Missing'], hidden: stdOnly },
    { key: 'step', label: 'STEP file', values: (part) => mfg(part, attached(part.step)), order: ['Attached', 'Missing'], hidden: stdOnly },
    { key: 'dxf', label: 'DXF file', values: (part) => mfg(part, attached(part.dxf)), order: ['Attached', 'Missing'], hidden: stdOnly },
    { key: 'preview', label: 'Preview', values: (part) => attached(part.preview), order: ['Attached', 'Missing'] },
  ]
}
