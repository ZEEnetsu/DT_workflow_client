import { DomainError } from '../../../shared/domain/errors.js'
import { asPart } from './design.js'
import type { AttachmentRecord, PartRecord, WorkflowState } from './state.js'

const fileOf = (part: PartRecord, id: string) => [part.drawing, part.step, part.dxf, part.preview].find((file) => file?.id === id)

/**
 * The part file `id` as this account may see it, for GET /api/attachments/:id and the sheet download alike.
 * The same file sits on the model's part and on every order's copy; any holder the account may see grants it:
 * the Designer sees every part's files, everyone else only those of MFG parts that have a drawing.
 */
export function attachmentFor(state: WorkflowState, permissions: readonly string[], id: string): { part: PartRecord; file: AttachmentRecord } {
  const designer = permissions.includes('parts.design:write')
  const holders = [...state.parts, ...(designer ? (state.designParts ?? []).map(asPart) : [])].filter((item) => fileOf(item, id))
  if (!holders.length) throw new DomainError('not_found', 'Attachment not found.')
  const part = designer ? holders[0] : holders.find((item) => item.kind === 'MFG' && item.drawing)
  if (!part) throw new DomainError('forbidden', 'Attachment is not available.')
  return { part, file: fileOf(part, id)! }
}
