import { describe, expect, it } from 'vitest'
import { dxfIssue, uploadIssue } from '../../src/shared/domain/file-checks.js'
import { prepareAttachment } from '../../src/shared/http/attachment-upload.js'
import { binaryDxfFixture, dxfFixture } from '../support/dxf-fixture.js'

describe('DXF identity and completeness', () => {
  it('accepts ASCII exports, comments, CRLF and a UTF-8 byte order mark', () => {
    expect(dxfIssue(dxfFixture())).toBeUndefined()
    expect(dxfIssue(Buffer.from('999\nExported drawing\n' + dxfFixture().toString().replace(/\n/g, '\r\n')))).toBeUndefined()
    expect(dxfIssue(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), dxfFixture()]))).toBeUndefined()
  })
  it.each([false, true])('accepts binary group records (legacy=%s) without decoding geometry', (legacy) => {
    expect(dxfIssue(binaryDxfFixture(legacy))).toBeUndefined()
    expect(uploadIssue('DXF', 'Plate.DXF', binaryDxfFixture(legacy))).toBeUndefined()
  })
  it('refuses disguised files, unclosed sections, truncated groups and data after EOF', () => {
    for (const bytes of [Buffer.from('<html>DXF</html>'), Buffer.from('0\nSECTION\n2\nENTITIES\n0\nEOF\n'), dxfFixture().subarray(0, -7), binaryDxfFixture().subarray(0, -2), Buffer.concat([dxfFixture(), Buffer.from('0\nLINE\n')]), Buffer.from('0\nSECTION\n1\nENTITIES\n0\nENDSEC\n0\nEOF\n')]) {
      expect(dxfIssue(bytes)).toContain('not a complete DXF')
    }
    expect(uploadIssue('DXF', 'plate.dwg', dxfFixture())).toBe('Choose a .dxf file.')
  })
  it.each([dxfFixture(), binaryDxfFixture(), binaryDxfFixture(true)])('keeps the original DXF bytes on preparation', async (data) => {
    const prepared = await prepareAttachment('DXF', 'Plate.DXF', data)
    expect(prepared.data).toBe(data)
    expect(prepared.data.equals(data)).toBe(true)
    expect(prepared).not.toHaveProperty('originalBytes')
  })
  it('enforces the independent CAD limit before accepting bytes', async () => {
    await expect(prepareAttachment('DXF', 'plate.dxf', Buffer.alloc(1_048_577))).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('1 MB') })
  })
})
