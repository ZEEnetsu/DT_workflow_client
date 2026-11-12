import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { HEADERS, PREVIEW_HEADER, parseWorkbook } from '../../src/modules/workflow/application/import-workbook.js'
import { encodePng, samplePreview } from '../../src/modules/workflow/application/sample-previews.js'
import { embedPictures, imageType } from '../../src/modules/workflow/application/workbook-pictures.js'

const png = samplePreview('Base plate')
const part = (number: number) => [`5069-001-00${number}`, 'Base plate', 'Main frame', 'High', 2, 'EN8']

/** STD workbook with the Preview column last; `placeholder` cells are later swapped for in-cell pictures. */
function book(rows: unknown[][], preview: 'last' | 'none' = 'last') {
  const headers = preview === 'last' ? [...HEADERS.STD, PREVIEW_HEADER] : [...HEADERS.STD]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers, ...rows]), 'STD')
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

/** Rewrites cell ref as an Excel 365 "Place in Cell" picture backed by rich-value parts. */
function placeInCell(workbook: Buffer, ref: string, data: Buffer) {
  const zip = XLSX.CFB.read(workbook, { type: 'buffer' })
  const text = (path: string) => Buffer.from(XLSX.CFB.find(zip, `/${path}`).content).toString('utf8')
  const put = (path: string, content: string | Buffer) => XLSX.CFB.utils.cfb_add(zip, `/${path}`, typeof content === 'string' ? Buffer.from(content) : content)
  put('xl/worksheets/sheet1.xml', text('xl/worksheets/sheet1.xml').replace(`<c r="${ref}" t="str"><v>PICTURE</v></c>`, `<c r="${ref}" t="e" vm="1"><v>#VALUE!</v></c>`))
  put('xl/metadata.xml', '<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xlrd="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"><metadataTypes count="1"><metadataType name="XLRICHVALUE" minSupportedVersion="120000"/></metadataTypes><futureMetadata name="XLRICHVALUE" count="1"><bk><extLst><ext uri="{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}"><xlrd:rvb i="0"/></ext></extLst></bk></futureMetadata><valueMetadata count="1"><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>')
  put('xl/richData/rdrichvaluestructure.xml', '<rvStructures xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="1"><s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/></s></rvStructures>')
  put('xl/richData/rdrichvalue.xml', '<rvData xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="1"><rv s="0"><v>0</v><v>5</v></rv></rvData>')
  put('xl/richData/richValueRel.xml', '<richValueRels xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><rel r:id="rId1"/></richValueRels>')
  put('xl/richData/_rels/richValueRel.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>')
  put('xl/media/image1.png', data)
  return Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true }))
}

/** Rewrites embedPictures' one-cell anchors as two-cell anchors over the given boxes: [row, rowOff] pairs, zero-based. */
function asTwoCell(workbook: Buffer, boxes: { from: [number, number]; to: [number, number] }[]) {
  const zip = XLSX.CFB.read(workbook, { type: 'buffer' })
  const path = '/xl/drawings/drawing1.xml'
  const cell = (tag: string, [row, offset]: [number, number]) => `<xdr:${tag}><xdr:col>${tag === 'from' ? 6 : 7}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${offset}</xdr:rowOff></xdr:${tag}>`
  let index = 0
  const xml = Buffer.from(XLSX.CFB.find(zip, path)!.content).toString('utf8')
    .replace(/<xdr:oneCellAnchor><xdr:from>[\s\S]*?<\/xdr:from><xdr:ext [^>]*\/>/g, () => { const box = boxes[index++]; return `<xdr:twoCellAnchor>${cell('from', box.from)}${cell('to', box.to)}` })
    .replaceAll('</xdr:oneCellAnchor>', '</xdr:twoCellAnchor>')
  XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(xml))
  return Buffer.from(XLSX.CFB.write(zip, { type: 'buffer', fileType: 'zip', compression: true }))
}

describe('workbook preview pictures', () => {
  it('matches floating pictures to the rows they sit in, wherever the Preview column is', async () => {
    const workbook = embedPictures(book([part(1), part(2), part(3)]), [
      { row: 1, col: 6, data: png, width: 76, height: 57 },
      { row: 3, col: 6, data: png, width: 76, height: 57 },
    ])
    const parsed = await parseWorkbook(workbook, 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows.map(({ part: { partNo }, picture }) => [partNo, picture?.ext ?? null])).toEqual([['5069-001-001', 'png'], ['5069-001-002', null], ['5069-001-003', 'png']])
    expect(parsed.rows[0].picture?.data.equals(png)).toBe(true)
    expect(parsed.rows[0].picture?.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('reads Excel in-cell pictures and ignores the #VALUE! they leave in the cell', async () => {
    const parsed = await parseWorkbook(placeInCell(book([[...part(1), 'PICTURE'], part(2)]), 'G2', png), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0].picture?.mime).toBe('image/png')
    expect(parsed.rows[1].picture).toBeUndefined()
  })

  it('still imports workbooks without a Preview column', async () => {
    const parsed = await parseWorkbook(book([part(1)], 'none'), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0].picture).toBeUndefined()
  })

  it('ignores a picture squashed to nothing at a row boundary, as Excel leaves one when a row is deleted', async () => {
    const pin = samplePreview('Pin')
    const workbook = asTwoCell(embedPictures(book([part(1), part(2)]), [
      { row: 1, col: 6, data: png, width: 76, height: 57 },
      { row: 2, col: 6, data: png, width: 76, height: 57 },
      { row: 2, col: 6, data: pin, width: 76, height: 57 },
    ]), [{ from: [1, 6350], to: [2, 0] }, { from: [2, 0], to: [2, 635] }, { from: [2, 6350], to: [3, 635] }])
    const parsed = await parseWorkbook(workbook, 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0].picture?.data.equals(png)).toBe(true)
    expect(parsed.rows[1].picture?.data.equals(pin)).toBe(true)
  })

  it('reports stray, doubled and non-PNG/JPEG pictures by row', async () => {
    const workbook = embedPictures(book([part(1), part(2)]), [
      { row: 0, col: 6, data: png, width: 76, height: 57 },
      { row: 1, col: 6, data: png, width: 76, height: 57 },
      { row: 1, col: 6, data: png, width: 76, height: 57 },
      { row: 2, col: 6, data: Buffer.from('not a picture'), width: 76, height: 57 },
    ])
    const parsed = await parseWorkbook(workbook, 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([
      { row: 1, column: PREVIEW_HEADER, message: expect.stringMatching(/not on a part row/) },
      { row: 2, column: PREVIEW_HEADER, message: expect.stringMatching(/more than one picture/) },
      { row: 3, column: PREVIEW_HEADER, message: expect.stringMatching(/PNG or JPEG/) },
    ])
  })

  it('refuses preview pictures smaller than 16 or larger than 8,000 pixels a side', async () => {
    const tiny = encodePng(8, 8, new Uint8Array(8 * 8 * 3))
    const parsed = await parseWorkbook(embedPictures(book([part(1)]), [{ row: 1, col: 6, data: tiny, width: 8, height: 8 }]), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([{ row: 2, column: PREVIEW_HEADER, message: 'Pictures must be 16 to 8,000 pixels on each side; this one is 8 × 8.' }])
    expect(parsed.rows[0].picture).toBeUndefined()
  })

  it('recognises PNG and JPEG by content', () => {
    expect(imageType(png)).toEqual({ mime: 'image/png', ext: 'png' })
    expect(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ mime: 'image/jpeg', ext: 'jpg' })
    expect(imageType(Buffer.from('GIF89a'))).toBeNull()
  })
})
