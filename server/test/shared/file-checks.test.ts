import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { partFileNameIssue, pdfIssue, pictureIssue, pictureSize, stepIssue, uploadIssue } from '../../src/shared/domain/file-checks.js'
import { checkUpload } from '../../src/shared/http/attachment-upload.js'
import { encodePng, samplePreview } from '../../src/modules/workflow/application/sample-previews.js'
import { pdfFixture } from '../support/pdf-fixture.js'

/** A PDF whose catalog carries `extra`; object streams can hold it compressed instead. */
const pdf = (extra: string, version = '1.4') => Buffer.from(`%PDF-${version}\n1 0 obj\n<< /Type /Catalog ${extra} >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
function objectStream(content: string, filter = '/Filter /FlateDecode') {
  const data = filter.includes('Flate') ? deflateSync(content) : Buffer.from(content)
  return Buffer.concat([Buffer.from(`%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 1 /First 4 ${filter} /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')])
}
const step = (body = 'DATA;\n#1=PRODUCT(\'Plate\',\'\',\'\',(#2));\nENDSEC;\n') => Buffer.from(`ISO-10303-21;\nHEADER;\nFILE_NAME('plate.step');\nENDSEC;\n${body}END-ISO-10303-21;\n`)
/** The start of a baseline JPEG: SOI, a JFIF segment, then the frame header with its size. */
const jpeg = (width: number, height: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])
/** Only the PNG signature and header are read, so a header alone stands for a picture of any size. */
const pngHeader = (width: number, height: number) => { const head = Buffer.from(encodePng(16, 16, new Uint8Array(16 * 16 * 3)).subarray(0, 33)); head.writeUInt32BE(width, 16); head.writeUInt32BE(height, 20); return head }

describe('uploaded file checks', () => {
  it('is the same file the client checks with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/file-checks.ts')).toBe(read('../../src/shared/domain/file-checks.ts'))
  })

  it('takes a drawing or CAD file only when its name starts with the part number', () => {
    for (const name of ['5059-001-001.pdf', '5059-001-001 Rev B.pdf', '5059-001-001_BASE PLATE.pdf', '5059-001-001-rev1.pdf', ' 5059-001-001.PDF']) expect(partFileNameIssue('PDF', '5059-001-001', name), name).toBeUndefined()
    expect(partFileNameIssue('STEP', '5059-001-001', '5059-001-001.stp')).toBeUndefined()
    expect(partFileNameIssue('DXF', 'dt-5059-001', 'DT-5059-001 profile.dxf')).toBeUndefined()
    expect(partFileNameIssue('PDF', '5059-001-001', 'base plate.pdf')).toBe('The file name must start with the part number 5059-001-001, e.g. 5059-001-001.pdf. This file is named "base plate.pdf".')
    // Another part's number, or one that only begins the same way, is not this part.
    expect(partFileNameIssue('PDF', '5059-001-001', '5059-001-002.pdf')).toBeDefined()
    expect(partFileNameIssue('PDF', '5059-001-001', '5059-001-0012.pdf')).toBeDefined()
    expect(partFileNameIssue('STEP', '5059-001-001', 'plate 5059-001-001.step')).toContain('e.g. 5059-001-001.step')
    // Part pictures keep any name.
    expect(partFileNameIssue('IMAGE', '5059-001-001', 'photo.png')).toBeUndefined()
  })

  it('accepts complete, plain PDFs of every version', () => {
    expect(pdfIssue(pdfFixture())).toBeUndefined()
    expect(pdfIssue(pdf('', '2.0'))).toBeUndefined()
    expect(pdfIssue(pdf('/OpenAction [3 0 R /Fit]'))).toBeUndefined()
  })

  it('refuses files that are not PDFs, cut-off PDFs, and protected or active PDFs', () => {
    expect(pdfIssue(Buffer.from('PK\u0003\u0004 not a pdf %%EOF'))).toBe('This file is not a PDF. Export the drawing as a PDF, then upload it.')
    expect(pdfIssue(Buffer.from('%PDF-3.1\n%%EOF'))).toMatch(/^This file is not a PDF/)
    expect(pdfIssue(pdfFixture().subarray(0, 300))).toBe('This PDF is incomplete. Export it again, then upload it.')
    expect(pdfIssue(Buffer.from(`%PDF-1.4\ntrailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\n%%EOF\n`))).toBe('This PDF is password-protected. Save a copy without a password, then upload it.')
    for (const active of ['/OpenAction << /S /JavaScript /JS (app.alert(1)) >>', '/AA << /O << /S /Launch /F (cmd.exe) >> >>', '/Names << /EmbeddedFiles 4 0 R >>', '/AcroForm << /XFA 6 0 R >>', '/RichMedia 7 0 R', '/OpenAction << /S /J#61vaScript /J#53 (x) >>']) {
      expect(pdfIssue(pdf(active)), active).toBe('This PDF contains scripts, attached files or interactive forms. Print it to a plain PDF, then upload it.')
    }
    // A name that only starts like one of them is fine.
    expect(pdfIssue(pdf('/JSON (data) /Launcher 1'))).toBeUndefined()
  })

  it('looks inside compressed object streams on the server', () => {
    const hidden = objectStream('1 0 << /S /JavaScript /JS (app.alert(1)) >>')
    // The raw bytes alone do not show the script; the client check therefore passes it on to the server.
    expect(pdfIssue(hidden)).toBeUndefined()
    expect(() => checkUpload('PDF', 'plate.pdf', hidden)).toThrow('This PDF contains scripts, attached files or interactive forms. Print it to a plain PDF, then upload it.')
    expect(() => checkUpload('PDF', 'plate.pdf', objectStream('1 0 << /Type /Catalog >>'))).not.toThrow()
    expect(() => checkUpload('PDF', 'plate.pdf', objectStream('1 0 << /Type /Catalog >>', '/Filter /LZWDecode'))).toThrow('This PDF could not be checked. Export it again as a standard PDF, then upload it.')
    // A compressed bomb stops at the check budget instead of filling memory.
    const bomb = objectStream('0'.repeat(40 * 1024 * 1024))
    expect(bomb.length).toBeLessThan(1024 * 1024)
    expect(() => checkUpload('PDF', 'plate.pdf', bomb)).toThrow('This PDF could not be checked.')
  })

  it('accepts STEP files from their first line to their END-ISO-10303-21 line', () => {
    expect(stepIssue(step())).toBeUndefined()
    expect(stepIssue(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), step()]))).toBeUndefined()
    expect(stepIssue(Buffer.from('solid plate\nendsolid'))).toBe('This file is not a STEP model. Export the model as .step, then upload it.')
    expect(stepIssue(Buffer.from('ISO-10303-21;\0\0binary END-ISO-10303-21;'))).toMatch(/^This file is not a STEP model/)
    expect(stepIssue(step().subarray(0, 60))).toBe('This STEP file is incomplete. Export it again, then upload it.')
  })

  it('reads PNG and JPEG sizes and keeps pictures from 16 to 8,000 pixels a side', () => {
    expect(pictureSize(samplePreview('Base plate'))).toEqual({ format: 'PNG', width: 480, height: 360 })
    expect(pictureSize(jpeg(640, 480))).toEqual({ format: 'JPEG', width: 640, height: 480 })
    expect(pictureSize(Buffer.from('GIF89a'))).toBeUndefined()
    expect(pictureSize(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 1, 0, 0, 0, 1]))).toBeUndefined()
    expect(pictureSize(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeUndefined()
    expect(pictureIssue(samplePreview('Base plate'), 'png')).toBeUndefined()
    expect(pictureIssue(jpeg(640, 480), 'JPEG')).toBeUndefined()
    expect(pictureIssue(pngHeader(15, 400))).toBe('Pictures must be 16 to 8,000 pixels on each side; this one is 15 × 400.')
    expect(pictureIssue(jpeg(8001, 600))).toBe('Pictures must be 16 to 8,000 pixels on each side; this one is 8001 × 600.')
    expect(pictureIssue(pngHeader(8000, 16))).toBeUndefined()
    expect(pictureIssue(jpeg(640, 480), 'png')).toBe('This picture is a JPEG file named .png. Rename it to .jpg, then upload it.')
    expect(pictureIssue(samplePreview('Base plate'), 'jpg')).toBe('This picture is a PNG file named .jpg. Rename it to .png, then upload it.')
  })

  it('checks the name first, then the content for its kind', () => {
    expect(uploadIssue('PDF', 'plate.pdf', pdfFixture())).toBeUndefined()
    expect(uploadIssue('STEP', 'plate.STP', step())).toBeUndefined()
    expect(uploadIssue('IMAGE', 'plate.jpeg', jpeg(64, 64))).toBeUndefined()
    expect(uploadIssue('PDF', 'plate.step', pdfFixture())).toBe('Choose a .pdf file.')
    expect(uploadIssue('PDF', '../plate.pdf', pdfFixture())).toBe('The file name has characters that are not allowed. Rename the file.')
    expect(uploadIssue('PDF', 'pla‮te.pdf', pdfFixture())).toBe('The file name has characters that are not allowed. Rename the file.')
    expect(uploadIssue('PDF', `${'p'.repeat(117)}.pdf`, pdfFixture())).toBe('File names must be 1 to 120 characters.')
    expect(uploadIssue('STEP', 'plate.step', pdfFixture())).toMatch(/^This file is not a STEP model/)
    expect(uploadIssue('IMAGE', 'plate.png', pdfFixture())).toBe('This file is not a PNG or JPEG picture.')
  })
})
