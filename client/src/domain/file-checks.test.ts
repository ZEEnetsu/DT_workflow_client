import { describe, expect, it } from 'vitest'
import { pdfIssue, pictureIssue, pictureSize, stepIssue, uploadIssue } from './file-checks'

const bytes = (text: string) => new TextEncoder().encode(text)
const pdf = (extra = '') => bytes(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog ${extra} >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
/** A PNG signature and header for a picture of the given size. */
function png(width: number, height: number) {
  const head = new Uint8Array(33)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(head.buffer).setUint32(16, width)
  new DataView(head.buffer).setUint32(20, height)
  return head
}

// The server's copy of this file is the same file (its test checks that); these cases pin the client build.
describe('upload file checks on the client', () => {
  it('runs the same checks as the server', () => {
    expect(pdfIssue(pdf())).toBeUndefined()
    expect(pdfIssue(pdf('/OpenAction << /S /JavaScript /JS (x) >>'))).toBe('This PDF contains scripts, attached files or interactive forms. Print it to a plain PDF, then upload it.')
    expect(pdfIssue(bytes('%PDF-1.4\n<< /Encrypt 2 0 R >>\n%%EOF'))).toBe('This PDF is password-protected. Save a copy without a password, then upload it.')
    expect(pdfIssue(bytes('%PDF-1.4\n1 0 obj'))).toBe('This PDF is incomplete. Export it again, then upload it.')
    expect(stepIssue(bytes('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'))).toBeUndefined()
    expect(stepIssue(bytes('<html>'))).toBe('This file is not a STEP model. Export the model as .step, then upload it.')
    expect(pictureSize(png(320, 240))).toEqual({ format: 'PNG', width: 320, height: 240 })
    expect(pictureIssue(png(10, 240))).toBe('Pictures must be 16 to 8,000 pixels on each side; this one is 10 × 240.')
    expect(pictureIssue(png(320, 240), 'jpeg')).toBe('This picture is a PNG file named .jpeg. Rename it to .png, then upload it.')
    expect(uploadIssue('STEP', 'plate.igs', bytes('ISO-10303-21;'))).toBe('Choose a .step or .stp file.')
  })
})
