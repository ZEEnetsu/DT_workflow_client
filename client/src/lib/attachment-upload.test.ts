import { describe, expect, it } from 'vitest'
import { attachmentSizeError, MAX_DRAWING_BYTES, MAX_PICTURE_BYTES, uploadFileIssue } from './attachment-upload'

const pdf = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'

describe('drawing upload limits', () => {
  it.each(['PDF', 'STEP'] as const)('accepts the exact limit and rejects one extra byte for %s', (type) => {
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES })).toBeNull()
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES + 1 })).toContain('50 KB')
  })
  it('does not apply the drawing limit to images', () => {
    expect(attachmentSizeError('IMAGE', { size: 1024 * 1024 })).toBeNull()
    expect(attachmentSizeError('IMAGE', { size: MAX_PICTURE_BYTES + 1 })).toBe('File must be 5 MiB or smaller.')
  })
})

describe('checks before an upload', () => {
  it('checks the name, the size and then the content, as the server does', async () => {
    expect(await uploadFileIssue('PDF', new File([pdf], 'plate.pdf'))).toBeUndefined()
    expect(await uploadFileIssue('PDF', new File([pdf], 'plate.docx'))).toBe('Choose a .pdf file.')
    expect(await uploadFileIssue('PDF', new File([pdf], 'plate:2.pdf'))).toBe('The file name has characters that are not allowed. Rename the file.')
    expect(await uploadFileIssue('PDF', new File(['x'.repeat(MAX_DRAWING_BYTES + 1)], 'plate.pdf'))).toContain('50 KB')
    expect(await uploadFileIssue('PDF', new File([], 'plate.pdf'))).toBe('Choose a non-empty file.')
    expect(await uploadFileIssue('PDF', new File(['Hello, this is not a drawing'], 'plate.pdf'))).toBe('This file is not a PDF. Export the drawing as a PDF, then upload it.')
    expect(await uploadFileIssue('STEP', new File(['ISO-10303-21;\nHEADER;\nENDSEC;\n'], 'plate.stp'))).toBe('This STEP file is incomplete. Export it again, then upload it.')
    expect(await uploadFileIssue('IMAGE', new File(['GIF89a'], 'plate.png'))).toBe('This file is not a PNG or JPEG picture.')
  })
})
