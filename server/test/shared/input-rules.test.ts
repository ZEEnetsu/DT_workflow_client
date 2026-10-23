import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { cleanEmail, cleanLine, cleanText, dayIssue, dueDayIssue, emailIssue, fileNameIssue, gstinIssue, lineIssue, moneyIssue, phoneIssue, reasonIssue, textIssue, wholeIssue } from '../../src/shared/domain/input-rules.js'
import { z } from 'zod'
import { issuesText, line, money, optional, reason } from '../../src/shared/domain/input-schemas.js'

describe('input rules', () => {
  it('is the same file the client checks with', () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/domain/input-rules.ts')).toBe(read('../../src/shared/domain/input-rules.ts'))
  })

  it('cleans text the same way it is stored', () => {
    expect(cleanLine('  Bearing \t press\n machine ')).toBe('Bearing press machine')
    expect(cleanLine('Café')).toBe('Café')
    expect(cleanText('\n Plot 4,  \r\nMIDC   \n\n')).toBe('Plot 4,\nMIDC')
    expect(cleanEmail(' Buyer@Example.COM ')).toBe('Buyer@example.com')
  })

  it('accepts real single-line text and refuses hidden characters, symbols only and overlong values', () => {
    expect(lineIssue('Name', 'Apex Precision Works', { min: 1 })).toBeUndefined()
    expect(lineIssue('Name', '', { min: 1 })).toBe('Name is required.')
    expect(lineIssue('Name', '')).toBeUndefined()
    expect(lineIssue('Name', 'Apex​ Works')).toMatch(/hidden characters/)
    expect(lineIssue('Name', 'Apex‮srekroW')).toMatch(/hidden characters/)
    expect(lineIssue('Name', '---')).toBe('Name needs letters or digits.')
    expect(lineIssue('Name', 'a'.repeat(121))).toBe('Name can be at most 120 characters.')
    expect(textIssue('Address', 'Plot 4\nMIDC Pune')).toBeUndefined()
    expect(textIssue('Address', 'x'.repeat(601))).toMatch(/at most 600/)
  })

  it('wants a reason in words', () => {
    for (const ok of ['Typo fix', 'Vendor cannot hold the date', 'Drawing revised']) expect(reasonIssue(ok)).toBeUndefined()
    for (const bad of ['', 'x', '...', 'ok', '1234', 'a.b.']) expect(reasonIssue(bad)).toBeDefined()
    expect(reasonIssue('r'.repeat(501))).toMatch(/at most 500/)
  })

  it('checks emails, phones and GST numbers', () => {
    for (const ok of ['buyer@apex.co.in', 'first.last+po@mail-host.com', '']) expect(emailIssue(ok)).toBeUndefined()
    for (const bad of ['buyer', 'buyer@apex', 'buyer@@apex.com', '.buyer@apex.com', 'buy..er@apex.com', 'buyer@-apex.com', 'buyer@apex.c', 'bu yer@apex.com']) expect(emailIssue(bad)).toBeDefined()
    for (const ok of ['+91 98765 43210', '(022) 2345-6789', '9876543210', '']) expect(phoneIssue(ok)).toBeUndefined()
    for (const bad of ['12345', '98765+43210', 'call me', '+91 98765 43210 9999', '98765-']) expect(phoneIssue(bad)).toBeDefined()
    for (const ok of ['27AAPFU0939F1ZV', '29aagcb7383j1z4', '']) expect(gstinIssue(ok)).toBeUndefined()
    expect(gstinIssue('27AAPFU0939F1ZX')).toMatch(/check character/)
    for (const bad of ['27AAPFU0939F1Z', '45AAPFU0939F1ZV', '27AAPFU0939F1AV']) expect(gstinIssue(bad)).toBe('Enter a valid 15-character GST number.')
  })

  it('takes only real days, and due days from today to three years ahead', () => {
    expect(dayIssue('2026-02-28')).toBeUndefined()
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2026-2-3', '26-10-22', '1999-12-31', '2026-10-22T00:00:00Z', '']) expect(dayIssue(bad)).toBeDefined()
    const now = new Date('2026-10-21T20:00:00Z') // 22 Oct in India
    expect(dueDayIssue('2026-10-22', 'Delivery date', now)).toBeUndefined()
    expect(dueDayIssue('2026-10-21', 'Delivery date', now)).toBe('Delivery date cannot be in the past.')
    expect(dueDayIssue('2029-10-01', 'Delivery date', now)).toBeUndefined()
    expect(dueDayIssue('2030-01-01', 'Delivery date', now)).toBe('Delivery date is more than three years ahead.')
  })

  it('takes money as typed with up to two decimals', () => {
    for (const ok of ['1250', '1250.5', '0.75', '1000000000']) expect(moneyIssue(ok)).toBeUndefined()
    for (const bad of ['', 'abc', '-5', '1,250', '12.345', '007', '1e3', ' ', '1000000000.01']) expect(moneyIssue(bad)).toBeDefined()
    expect(moneyIssue('0')).toBe('Price must be more than zero.')
    expect(moneyIssue('0', { allowZero: true })).toBeUndefined()
  })

  it('takes whole numbers in range and safe file names', () => {
    expect(wholeIssue(4)).toBeUndefined()
    for (const bad of [0, 2.5, -1, 100_001, Number.NaN, '4']) expect(wholeIssue(bad)).toBeDefined()
    expect(fileNameIssue('5069-001-001 Base plate.pdf', ['pdf'])).toBeUndefined()
    for (const bad of ['../x.pdf', 'a:b.pdf', '.pdf', 'drawing', 'drawing.exe', `${'a'.repeat(118)}.pdf`]) expect(fileNameIssue(bad, ['pdf'])).toBeDefined()
  })

  it('gives zod schemas that clean what they accept', () => {
    expect(line('Name', { min: 1 }).parse('  Apex   Works ')).toBe('Apex Works')
    expect(line('Name', { min: 1 }).safeParse(' ').success).toBe(false)
    expect(reason().safeParse('x').success).toBe(false)
    expect(optional(money()).parse('')).toBe('')
    expect(money().safeParse('12.345').success).toBe(false)
  })

  it('words a refused request body plainly, keeping messages a schema wrote', () => {
    const schema = z.object({ revision: z.number(), kind: z.enum(['PO', 'RFQ']), types: z.array(z.string()).min(1, 'Choose at least one vendor type.'), name: line('Name', { min: 1 }) }).strict()
    const text = issuesText(schema.safeParse({ revision: 'x', kind: 'po', types: [], name: ' ', extra: 1 }).error!)
    for (const part of ['revision is missing or has the wrong type.', 'kind must be one of: PO, RFQ.', 'Choose at least one vendor type.', 'Name is required.', 'Unknown field in the request: extra.']) expect(text).toContain(part)
    expect(text).not.toMatch(/Invalid input|expected number/)
  })
})
