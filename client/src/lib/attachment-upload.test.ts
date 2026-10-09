import { describe, expect, it } from 'vitest'
import { attachmentSizeError, MAX_DRAWING_BYTES } from './attachment-upload'

describe('drawing upload limits', () => {
  it.each(['PDF', 'STEP'] as const)('accepts the exact limit and rejects one extra byte for %s', (type) => {
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES })).toBeNull()
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES + 1 })).toContain('50 KB')
  })
  it('does not apply the drawing limit to images', () => {
    expect(attachmentSizeError('IMAGE', { size: 1024 * 1024 })).toBeNull()
  })
})
