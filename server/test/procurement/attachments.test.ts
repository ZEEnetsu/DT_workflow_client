import { describe, expect, it } from 'vitest'
import { attachmentNames, packAttachments, type PartFile } from '../../src/modules/procurement/application/attachments.js'
import { composeMime } from '../../src/modules/procurement/infrastructure/compose.js'

const MB = 1024 * 1024
const file = (id: string, partNo: string, kind: PartFile['kind'], name: string): PartFile => ({ id, partNo, kind, name })

describe('vendor mail attachments', () => {
  it('names each file by its part number and tells clashing names apart', () => {
    const names = attachmentNames([file('a', '5069-001-004', 'PDF', 'plate.pdf'), file('b', '5069-001-004', 'STEP', '5069-001-004 plate.step'), file('c', '5069-001-007', 'PDF', 'plate.pdf'), file('d', '5069-001-004', 'DXF', 'plate.pdf')])
    expect([...names.values()]).toEqual(['5069-001-004 plate.pdf', '5069-001-004 plate.step', '5069-001-007 plate.pdf', '5069-001-004 plate (2).pdf'])
  })

  it('orders files by part (PDF, STEP, DXF), attaches a shared file once and splits at the budget', () => {
    const files = [file('s2', 'P-002', 'STEP', 'b.step'), file('p1', 'P-001', 'PDF', 'a.pdf'), file('p2', 'P-002', 'PDF', 'b.pdf'), file('d1', 'P-001', 'DXF', 'a.dxf'), file('p1', 'P-001', 'PDF', 'a.pdf')]
    const sizes = new Map([['p1', 6 * MB], ['d1', 6 * MB], ['p2', 6 * MB], ['s2', 10 * MB]])
    const emails = packAttachments(files, sizes)
    expect(emails.map((email) => email.files.map((item) => item.id))).toEqual([['p1', 'd1'], ['p2', 's2']])
    // The first email keeps room for its pictures; a file that does not fit moves on.
    expect(packAttachments(files, sizes, { firstBudget: 5 * MB }).map((email) => email.files.map((item) => item.id))).toEqual([[], ['p1', 'd1'], ['p2', 's2']])
  })

  it('refuses a single file larger than one email can carry, naming it', () => {
    expect(() => packAttachments([file('s', '5069-001-004', 'STEP', 'big.step')], new Map([['s', 31 * MB]]))).toThrow('STEP file of 5069-001-004 is 31 MB; an email carries at most 17 MB per file. Ask the Designer for a smaller file.')
  })

  it('writes attached files into the MIME message next to inline pictures', async () => {
    const mime = (await composeMime({ to: 'v@x.test', subject: 'PO', html: '<p>x</p>', text: 'x', attachments: [{ filename: '5069-001-004 plate.step', content: Buffer.from('ISO-10303-21;'), contentType: 'model/step' }] })).toString()
    expect(mime).toContain('Content-Disposition: attachment; filename="5069-001-004 plate.step"')
    expect(mime).toContain(Buffer.from('ISO-10303-21;').toString('base64'))
  })
})
