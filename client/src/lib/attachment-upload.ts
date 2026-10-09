export const MAX_DRAWING_BYTES = 50 * 1024

export function attachmentSizeError(type: 'PDF' | 'STEP' | 'IMAGE', file: Pick<File, 'size'>): string | null {
  if (type !== 'IMAGE' && file.size > MAX_DRAWING_BYTES) return 'PDF and STEP files must be 50 KB (51,200 bytes) or smaller.'
  return null
}
