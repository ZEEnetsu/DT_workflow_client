import { tw } from '../../shared/styles/classes'
import { cleanLine } from '../../domain/input-rules'
import type { Attachment, Part, Priority } from '../../domain/types'
import { PriorityBadge } from '../../shared/components/ui'
import type { SheetColumn } from '../../shared/sheet/useSheet'

export const priorities: Priority[] = ['Urgent', 'High', 'Normal']
const mfgOnly = (part: Part) => part.kind === 'MFG'
const everyPart = () => true

type TextKey = 'partNo' | 'partName' | 'assemblyName' | 'material' | 'hardening' | 'surfaceTreatment' | 'drawnBy'
/** Text is kept as the server stores it (spaces collapsed), so spacing alone is never an edit. */
const text = (key: TextKey, field: string, label: string, extra: Partial<SheetColumn> = {}): SheetColumn => ({
  key, field, label, kind: 'text',
  get: (part) => part[key],
  set: (part, value) => ({ ...part, [key]: cleanLine(String(value)) }),
  ...extra,
})

/** A vendor commitment locks model files except for a scripted grant to fill missing CAD slots. */
const SENT_FILE = 'A vendor has an active RFQ or PO. Ask the Director to cancel it before changing files.'
const sentLock = (type: Attachment['type']) => (_part: Part, saved: Part) => {
  if (!saved.sentToVendor) return null
  if ((type === 'STEP' || type === 'DXF') && !saved[type === 'STEP' ? 'step' : 'dxf'] && saved.lateCadUpload?.includes(type)) return null
  return SENT_FILE
}

/** A pending File uploads on Save all; a pending '' deletes the saved file. */
const file = (key: 'drawing' | 'step' | 'dxf' | 'preview', field: string, label: string, type: Attachment['type'], applies = mfgOnly): SheetColumn => ({
  key, field, label, kind: 'file', fileType: type, applies,
  get: (part) => part[key]?.name ?? '',
  set: (part, value) => {
    if (value instanceof File) return { ...part, [key]: { id: `pending:${value.name}`, name: value.name, type, attachedAt: new Date(value.lastModified).toISOString() } }
    if (value !== '') return part
    const { [key]: _removed, ...rest } = part
    return rest
  },
  attach: (part, attachment) => ({ ...part, [key]: attachment }),
  ...(type === 'IMAGE' ? {} : { removeBlocked: (part: Part) => part.sentToVendor ? SENT_FILE : null, lockReason: sentLock(type) }),
})

const partNo = text('partNo', 'Part number', 'Part no.', { display: (part) => <span className={tw('part-code')}>{part.partNo}</span> })
/** Imported with the workbook row; a dropped PNG replaces it. */
const preview = file('preview', 'Part preview', 'Preview', 'IMAGE', everyPart)
const step = file('step', 'STEP file', 'Other files', 'STEP')
const dxf = { ...file('dxf', 'DXF file', 'DXF file', 'DXF'), visibleColumnKey: 'step' }
step.fileColumns = [{ ...step, label: 'STEP file' }, dxf]
const common: SheetColumn[] = [
  text('partName', 'Part name', 'Part name', { display: (part) => <strong className={tw('part-name')}>{part.partName}</strong> }),
  text('assemblyName', 'Assembly', 'Assembly name'),
  {
    key: 'priority', field: 'Priority', label: 'Priority', kind: 'select',
    options: () => priorities,
    get: (part) => part.priority,
    set: (part, value) => ({ ...part, priority: value as Priority }),
    display: (part) => <PriorityBadge priority={part.priority} />,
    renderOption: (value) => <PriorityBadge priority={value as Priority} />,
  },
  {
    key: 'quantity', field: 'Required quantity', label: 'Qty / machine', kind: 'number', className: 'number-col quantity-cell',
    get: (part) => String(part.quantity),
    set: (part, value) => ({ ...part, quantity: Number(value) }),
  },
  text('material', 'Material', 'Material'),
]
const mfgColumns: SheetColumn[] = [
  text('hardening', 'Hardening', 'Hardening', { applies: mfgOnly }),
  text('surfaceTreatment', 'Surface treatment', 'Surface treatment', { applies: mfgOnly }),
  text('drawnBy', 'Drawn by', 'Drawn by', { applies: mfgOnly }),
  file('drawing', 'PDF drawing', 'Drawing PDF', 'PDF'),
  step,
  dxf,
]

/** Every Designer column, in apply order. Part no. and Preview always lead. */
export const designerColumns: SheetColumn[] = [partNo, preview, ...common, ...mfgColumns]
/** The STD list hides the MFG-only columns. */
export const stdColumns: SheetColumn[] = [partNo, preview, ...common]
