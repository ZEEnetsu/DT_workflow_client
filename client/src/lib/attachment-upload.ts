import { FILE_EXTENSIONS, partFileNameIssue, uploadIssue, type FileKind } from '../domain/file-checks'
import { fileNameIssue } from '../domain/input-rules'

export const MAX_DRAWING_BYTES = 1024 * 1024
export const MAX_CAD_BYTES = 1024 * 1024
export const PDF_TARGET_BYTES = 50 * 1024
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024

export function attachmentSizeError(type: FileKind, file: Pick<File, 'size'>): string | null {
  if (type === 'PDF' && file.size > MAX_DRAWING_BYTES) return 'PDF files must be 1 MB (1,048,576 bytes) or smaller.'
  if ((type === 'STEP' || type === 'DXF') && file.size > MAX_CAD_BYTES) return `${type} files must be 1 MB (1,048,576 bytes) or smaller.`
  if (type === 'IMAGE' && file.size > MAX_PICTURE_BYTES) return 'File must be 5 MiB or smaller.'
  return null
}

/** A file's bytes; FileReader covers browsers (and test DOMs) without Blob.arrayBuffer. */
async function bytesOf(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'))
    reader.readAsArrayBuffer(file)
  })
}

/**
 * The server's upload checks, run in the browser before anything is sent: the name (starting with `partNo` for a
 * part's drawing or CAD file), the size, then the content
 * (file-checks.ts). The server also looks inside compressed PDF object streams, which this check leaves to it.
 */
export async function uploadFileIssue(type: FileKind, file: File, partNo?: string): Promise<string | undefined> {
  const nameIssue = fileNameIssue(file.name, FILE_EXTENSIONS[type]) ?? (partNo === undefined ? undefined : partFileNameIssue(type, partNo, file.name))
  if (nameIssue) return nameIssue
  const sizeIssue = attachmentSizeError(type, file)
  if (sizeIssue) return sizeIssue
  if (!file.size) return 'Choose a non-empty file.'
  try { return uploadIssue(type, file.name, await bytesOf(file)) } catch { return 'The file could not be read. Choose it again.' }
}
