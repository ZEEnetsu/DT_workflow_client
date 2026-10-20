import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { HEADERS, parseWorkbook } from '../../src/modules/workflow/application/import-workbook.js'
import { sampleWorkbook } from '../../src/modules/workflow/application/sample-workbooks.js'

function book(kind: 'MFG' | 'STD', rows: unknown[][], format: 'xlsx' | 'xls' = 'xlsx') {
  const sheet = XLSX.utils.aoa_to_sheet([[...HEADERS[kind]], ...rows])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, kind)
  return XLSX.write(workbook, { type: 'buffer', bookType: format }) as Buffer
}
const core = ['5069-001-001', 'Base plate', 'Main frame', 'High', 2, 'EN8']

describe('reviewed workbook parsing', () => {
  it.each([['5069', 'MFG'], ['5069', 'STD'], ['5070', 'MFG'], ['5070', 'STD']] as const)('generates an import-ready %s %s sample with text part numbers', async (machineCode, kind) => {
    const buffer = sampleWorkbook(machineCode, kind)
    expect(buffer).toBeInstanceOf(Buffer)
    const parsed = await parseWorkbook(buffer!, `Denso-${machineCode}-${kind}-sample.xlsx`, kind, machineCode)
    expect(parsed.issues).toEqual([])
    expect(parsed.rows.length).toBeGreaterThan(0)
    expect(parsed.rows.every(({ part }) => part.machineCode === machineCode && part.kind === kind)).toBe(true)
    if (kind === 'MFG') expect(parsed.rows.some(({ part }) => part.hardening === '')).toBe(true)
    expect(parsed.rows.every(({ picture }) => picture?.mime === 'image/png')).toBe(true)
  })

  it.each(['5069', '5070'])('keeps %s MFG and STD sample part numbers separate and assembly names consistent', async (machineCode) => {
    const mfg = await parseWorkbook(sampleWorkbook(machineCode, 'MFG')!, 'mfg.xlsx', 'MFG', machineCode)
    const std = await parseWorkbook(sampleWorkbook(machineCode, 'STD')!, 'std.xlsx', 'STD', machineCode)
    const all = [...mfg.rows, ...std.rows].map(({ part }) => part)
    expect(new Set(all.map((part) => part.partNo)).size).toBe(all.length)
    const assemblies = new Map<string, string>()
    for (const part of all) {
      const assemblyCode = part.partNo.split('-')[1]
      expect(assemblies.get(assemblyCode) ?? part.assemblyName).toBe(part.assemblyName)
      assemblies.set(assemblyCode, part.assemblyName)
    }
  })

  it.each(['xlsx', 'xls'] as const)('reads a real %s MFG workbook and preserves optional blanks', async (format) => {
    const parsed = await parseWorkbook(book('MFG', [[...core, '', '', ''] ], format), `mfg.${format}`, 'MFG', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0].part).toMatchObject({ partNo: '5069-001-001', quantity: 2, hardening: '', surfaceTreatment: '', drawnBy: '' })
  })

  it('keeps MFG and STD column sets independent', async () => {
    const parsed = await parseWorkbook(book('STD', [core]), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0].part.kind).toBe('STD')
    await expect(parseWorkbook(book('MFG', [[...core, '', '', '']]), 'mfg.xlsx', 'STD', '5069')).rejects.toThrow('This is an MFG list (its sheet is named MFG). Open the MFG list tab, then upload it there.')
  })

  it('names the model when a workbook belongs to a different one', async () => {
    await expect(parseWorkbook(sampleWorkbook('5070', 'MFG')!, 'Denso-5070-MFG-sample.xlsx', 'MFG', '5069')).rejects.toThrow('This workbook lists parts for model 5070, but model 5069 is selected. Choose model 5070 in the picker, then upload it again.')
    const mixed = await parseWorkbook(book('STD', [core, ['5070-001-002', 'Bolt', 'Main frame', 'Normal', 4, 'Steel'], ['M8 bolt', 'Bolt', 'Main frame', 'Normal', 4, 'Steel']]), 'std.xlsx', 'STD', '5069')
    expect(mixed.issues).toContainEqual({ row: 3, column: 'Part no.', message: 'Part number must start with 5069, the selected model.' })
    expect(mixed.issues).toContainEqual({ row: 4, column: 'Part no.', message: 'Use the 5069-001-001 format (model–assembly–part).' })
    // A later order of model 5069 takes the same 5069 part numbers.
    const second = await parseWorkbook(book('STD', [core, ['5070-001-002', 'Bolt', 'Main frame', 'Normal', 4, 'Steel']]), 'std.xlsx', 'STD', '5069-2')
    expect(second.issues).toEqual([{ row: 3, column: 'Part no.', message: 'Part number must start with 5069, the selected model.' }])
  })

  it('rejects renamed content and unsupported extensions', async () => {
    await expect(parseWorkbook(book('STD', [core]), 'std.xls', 'STD', '5069')).rejects.toThrow(/does not match/)
    await expect(parseWorkbook(book('STD', [core]), 'std.xlsm', 'STD', '5069')).rejects.toThrow(/Only .xlsx and .xls/)
  })

  it('reports missing values, duplicate numbers, and formula cells by row', async () => {
    const buffer = book('STD', [[...core], [...core]])
    const parsed = await parseWorkbook(buffer, 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toContainEqual({ row: 3, column: 'Part no.', message: 'Duplicate part number in workbook.' })
    const missing = await parseWorkbook(book('STD', [['5069-001-002', '', 'Main frame', 'High', 0, 'EN8']]), 'std.xlsx', 'STD', '5069')
    expect(missing.issues.some((issue) => issue.column === 'Part name')).toBe(true)
    expect(missing.issues.some((issue) => issue.column === 'Quantity')).toBe(true)
    const sheet = XLSX.utils.aoa_to_sheet([[...HEADERS.STD], core])
    sheet.E2 = { t: 'n', v: 2, f: '1+1' }
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, 'STD')
    const formula = await parseWorkbook(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'std.xlsx', 'STD', '5069')
    expect(formula.issues.some((issue) => issue.row === 2 && issue.column === 'Quantity' && /Formula/.test(issue.message))).toBe(true)
  })
})
