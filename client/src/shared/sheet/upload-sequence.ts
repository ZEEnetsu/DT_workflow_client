import { uploadFileIssue } from '../../lib/attachment-upload'
import type { Attachment, Part } from '../../domain/types'
import type { CellValue, PatchMap } from '../../state/store'

/** Where one file of a save is: waiting its turn, on its way, stored, or refused. */
export type UploadState = 'queued' | 'uploading' | 'done' | 'failed'

/** A file waiting in a sheet cell for Save all; without `file` the saved file is deleted. */
export interface PendingUpload { partId: string; partNo: string; key: string; label: string; type: Attachment['type']; file?: File }
interface FileColumn {
  key: string; label: string; field?: unknown; fileColumns?: unknown[]; fileType?: Attachment['type']
  get?: (part: Part) => string
  attach?: (part: Part, attachment: Attachment) => Part
  removeBlocked?: (part: Part) => string | null
}

/** Every file of the pending rows to upload or delete, in apply order (row by row, then column by column). */
export function pendingUploads(rows: readonly { original: Part; row: Record<string, CellValue> }[], columns: readonly FileColumn[]): PendingUpload[] {
  return rows.flatMap(({ original, row }) => columns.flatMap((column) => {
    const value = row[column.key]
    if (!column.fileType || !column.attach) return []
    const removal = value === '' && !!column.removeBlocked && !!column.get?.(original)
    if (!(value instanceof File) && !removal) return []
    const label = column.fileColumns && typeof column.field === 'string' ? column.field : column.label
    return [{ partId: original.id, partNo: original.partNo, key: column.key, label, type: column.fileType, ...(value instanceof File ? { file: value } : {}) }]
  }))
}

/** The first file the server would refuse, named by part and column, so a save never starts with a bad file in it. */
export async function firstUploadIssue(uploads: readonly PendingUpload[]): Promise<string | undefined> {
  for (const item of uploads) {
    if (!item.file) continue
    const issue = await uploadFileIssue(item.type, item.file, item.partNo)
    if (issue) return `${item.partNo} · ${item.label}: ${issue}`
  }
  return undefined
}

/**
 * Uploads (or deletes) the files one after another onto the pending rows. Each is stored on its own, so when one
 * fails the result says which went in before it; the caller reloads the workspace so revisions match again.
 */
export async function uploadAll(
  candidates: readonly Part[], uploads: readonly PendingUpload[], columns: readonly FileColumn[],
  upload: (item: PendingUpload & { file: File }, part: Part) => Promise<{ attachment: Attachment; revision: number }>,
  remove: (item: PendingUpload, part: Part) => Promise<{ revision: number }>,
  /** Told as each file starts, is stored or fails, so the sheet can show it. */
  onStep?: (item: PendingUpload, state: UploadState) => void,
): Promise<{ parts: Part[]; saved: PendingUpload[]; error?: unknown }> {
  const parts = [...candidates]
  const saved: PendingUpload[] = []
  for (const item of uploads) {
    const index = parts.findIndex((part) => part.id === item.partId)
    const column = columns.find((entry) => entry.key === item.key)
    if (index < 0 || !column?.attach) continue
    try {
      onStep?.(item, 'uploading')
      const { file } = item
      if (file) {
        const uploaded = await upload({ ...item, file }, parts[index])
        parts[index] = { ...column.attach(parts[index], uploaded.attachment), revision: uploaded.revision }
      } else {
        // The candidate already lacks the file; only its revision moves on.
        const { revision } = await remove(item, parts[index])
        parts[index] = { ...parts[index], revision }
      }
      saved.push(item)
      onStep?.(item, 'done')
    } catch (error) {
      onStep?.(item, 'failed')
      return { parts, saved, error }
    }
  }
  return { parts, saved }
}

/** "PDF drawing for 5069-001-001, Preview for 5069-001-002". */
export const savedSummary = (saved: readonly PendingUpload[]) => saved.map((item) => `${item.label} for ${item.partNo}`).join(', ')

/** The draft without the files already stored, so a retry does not upload them again. */
export function withoutSaved(patches: PatchMap, saved: readonly PendingUpload[]): PatchMap {
  const next: PatchMap = {}
  for (const [partId, row] of Object.entries(patches)) {
    const kept = Object.fromEntries(Object.entries(row).filter(([key]) => !saved.some((item) => item.partId === partId && item.key === key)))
    if (Object.keys(kept).length) next[partId] = kept
  }
  return next
}
