import type { MultipartFile } from '@fastify/multipart'
import { DomainError } from '../domain/errors.js'

export const MAX_DRAWING_BYTES = 50 * 1024
export const DRAWING_SIZE_ERROR = 'PDF and STEP files must be 50 KB (51,200 bytes) or smaller.'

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
