import { constants, inflateSync } from 'node:zlib'
import type { MultipartFile } from '@fastify/multipart'
import { DomainError } from '../domain/errors.js'
import { uploadIssue, type FileKind } from '../domain/file-checks.js'
import { preparePdf } from '../files/pdf-optimization.js'

export const MAX_DRAWING_BYTES = 1024 * 1024
export const MAX_CAD_BYTES = 1024 * 1024
export const PDF_TARGET_BYTES = 50 * 1024
export const DRAWING_SIZE_ERROR = 'PDF, STEP and DXF files must be 1 MB (1,048,576 bytes) or smaller.'
/** How much a drawing's compressed object streams may expand to while they are checked. */
const MAX_INFLATED_BYTES = 16 * 1024 * 1024

export async function readAttachment(file: MultipartFile, limit = MAX_DRAWING_BYTES): Promise<Buffer> {
  const message = limit === MAX_DRAWING_BYTES ? DRAWING_SIZE_ERROR : `File must be ${limit / 1024 / 1024} MiB or smaller.`
  let data: Buffer
  try {
    data = await file.toBuffer()
  } catch (error) {
    if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new DomainError('invalid', message)
    throw error
  }
  if (file.file.truncated || data.length > limit) throw new DomainError('invalid', message)
  if (!data.length) throw new DomainError('invalid', 'Choose a non-empty file.')
  return data
}

/**
 * Refuses a drawing, STEP model or picture whose name or content is not what it claims (file-checks.ts). PDF object
 * streams are decoded within one shared budget, so a small file cannot expand without bound.
 */
export function checkUpload(kind: FileKind, name: string, data: Buffer) {
  let budget = MAX_INFLATED_BYTES
  const inflate = (stream: Uint8Array) => {
    const out = inflateSync(stream, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, budget) })
    budget -= out.length
    if (budget <= 0) throw new Error('Inflated content exceeds the check budget.')
    return out
  }
  const issue = uploadIssue(kind, name, data, inflate)
  if (issue) throw new DomainError('invalid', issue)
}

/** All upload paths prepare bytes before any private or mail-provider storage is written. */
export async function prepareAttachment(kind: FileKind, name: string, data: Buffer): Promise<{ data: Buffer; originalBytes?: number; storedBytes?: number }> {
  const limit = kind === 'IMAGE' ? 5 * 1024 * 1024 : kind === 'PDF' ? MAX_DRAWING_BYTES : MAX_CAD_BYTES
  if (data.length > limit) throw new DomainError('invalid', kind === 'IMAGE' ? 'File must be 5 MiB or smaller.' : `${kind} files must be 1 MB (1,048,576 bytes) or smaller.`)
  if (!data.length) throw new DomainError('invalid', 'Choose a non-empty file.')
  checkUpload(kind, name, data)
  if (kind !== 'PDF') return { data }
  const prepared = await preparePdf(data)
  try { checkUpload('PDF', name, prepared.data) } catch { return { data, originalBytes: data.length, storedBytes: data.length } }
  return prepared
}
