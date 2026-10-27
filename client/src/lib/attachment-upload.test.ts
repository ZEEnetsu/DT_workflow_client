import { describe, expect, it } from 'vitest'
import { attachmentSizeError, MAX_CAD_BYTES, MAX_DRAWING_BYTES, MAX_PICTURE_BYTES, PDF_TARGET_BYTES, uploadFileIssue } from './attachment-upload'

const pdf = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'

describe('drawing upload limits', () => {
  it.each(['PDF', 'STEP', 'DXF'] as const)('accepts the exact limit and rejects one extra byte for %s', (type) => {
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES })).toBeNull()
    expect(attachmentSizeError(type, { size: MAX_DRAWING_BYTES + 1 })).toContain('1 MB')
  })
  it('keeps the PDF target separate from the input limits', () => {
    expect(PDF_TARGET_BYTES).toBe(51_200)
    expect(MAX_DRAWING_BYTES).toBe(1_048_576)
    expect(MAX_CAD_BYTES).toBe(1_048_576)
    expect(attachmentSizeError('PDF', { size: PDF_TARGET_BYTES + 1 })).toBeNull()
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
    expect(await uploadFileIssue('PDF', new File(['x'.repeat(MAX_DRAWING_BYTES + 1)], 'plate.pdf'))).toContain('1 MB')
    expect(await uploadFileIssue('PDF', new File([], 'plate.pdf'))).toBe('Choose a non-empty file.')
    expect(await uploadFileIssue('PDF', new File(['Hello, this is not a drawing'], 'plate.pdf'))).toBe('This file is not a PDF. Export the drawing as a PDF, then upload it.')
    expect(await uploadFileIssue('STEP', new File(['ISO-10303-21;\nHEADER;\nENDSEC;\n'], 'plate.stp'))).toBe('This STEP file is incomplete. Export it again, then upload it.')
    expect(await uploadFileIssue('IMAGE', new File(['GIF89a'], 'plate.png'))).toBe('This file is not a PNG or JPEG picture.')
  })
  it('accepts both STEP suffixes and checks DXF by its content', async () => {
    const step = 'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'
    expect(await uploadFileIssue('STEP', new File([step], 'plate.STP'))).toBeUndefined()
    expect(await uploadFileIssue('STEP', new File([step], 'plate.STEP'))).toBeUndefined()
    const dxf = '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'
    expect(await uploadFileIssue('DXF', new File([dxf], 'plate.DXF'))).toBeUndefined()
    expect(await uploadFileIssue('DXF', new File(['<html>not CAD</html>'], 'plate.dxf'))).toContain('not a complete DXF')
    expect(await uploadFileIssue('DXF', new File([dxf], 'plate.dwg'))).toBe('Choose a .dxf file.')
  })
})
