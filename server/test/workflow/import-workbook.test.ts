import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { HEADERS, parseWorkbook, splitPartCell } from '../../src/modules/workflow/application/import-workbook.js'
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
    await expect(parseWorkbook(book('STD', [core]), 'std.xls', 'STD', '5069')).rejects.toThrow('This file is not a readable Excel workbook (.xlsx).')
    await expect(parseWorkbook(book('STD', [core]), 'std.xlsm', 'STD', '5069')).rejects.toThrow('Choose a .xlsx or .xls file.')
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

  it('stores every cell cleaned and the priority in its canonical spelling', async () => {
    const parsed = await parseWorkbook(book('MFG', [
      ['  5069-001-001 ', '  Base   plate ', 'Main  frame', 'urgent', '12', ' EN8 ', ' 45  HRC ', '', 'Priya'],
      ['5069-001-002', 'Pin', 'Main frame', 'HIGH', 100_000, 'EN24', '', '', ''],
    ]), 'mfg.xlsx', 'MFG', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows.map(({ part }) => part)).toMatchObject([
      { partNo: '5069-001-001', partName: 'Base plate', assemblyName: 'Main frame', priority: 'Urgent', quantity: 12, material: 'EN8', hardening: '45 HRC', drawnBy: 'Priya' },
      { partNo: '5069-001-002', priority: 'High', quantity: 100_000 },
    ])
  })

  it('refuses hidden characters, overlong text and text without letters or digits, by row and column', async () => {
    const parsed = await parseWorkbook(book('MFG', [
      ['5069-001-001', 'Base​plate', 'Main frame', 'High', 1, 'EN8', '', '', ''],
      ['5069-001-002', 'x'.repeat(121), 'y'.repeat(81), 'High', 1, 'z'.repeat(81), 'h'.repeat(81), 's'.repeat(81), 'd'.repeat(81)],
      ['5069-001-003', 'Pin', 'Main frame', 'High', 1, '---', '', '', ''],
      ['5069-001-004‮', 'Pin', 'Main frame', 'Normal​', 1, 'EN8', '', '', ''],
    ]), 'mfg.xlsx', 'MFG', '5069')
    expect(parsed.issues).toEqual([
      { row: 2, column: 'Part name', message: 'Part name contains hidden characters. Retype it.' },
      { row: 3, column: 'Part name', message: 'Part name can be at most 120 characters.' },
      { row: 3, column: 'Assembly name', message: 'Assembly name can be at most 80 characters.' },
      { row: 3, column: 'Material', message: 'Material can be at most 80 characters.' },
      { row: 3, column: 'Hardening', message: 'Hardening can be at most 80 characters.' },
      { row: 3, column: 'Surface treatment', message: 'Surface treatment can be at most 80 characters.' },
      { row: 3, column: 'Drawn by', message: 'Drawn by can be at most 80 characters.' },
      { row: 4, column: 'Material', message: 'Material needs letters or digits.' },
      { row: 5, column: 'Part no.', message: 'Part no. contains hidden characters. Retype it.' },
      { row: 5, column: 'Priority', message: 'Priority contains hidden characters. Retype it.' },
    ])
  })

  it('takes whole quantities from 1 to 1,00,000 per machine, as numbers or digits', async () => {
    const quantities: unknown[] = [0, 100_001, 2.5, '2.5', 'abc', '-3', true, '  ']
    const parsed = await parseWorkbook(book('STD', quantities.map((quantity, index) => [`5069-001-00${index + 1}`, 'Pin', 'Main frame', 'High', quantity, 'EN8'])), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues.map(({ row, column, message }) => [row, column, message])).toEqual([
      [2, 'Quantity', 'Quantity must be from 1 to 1,00,000.'],
      [3, 'Quantity', 'Quantity must be from 1 to 1,00,000.'],
      [4, 'Quantity', 'Quantity must be a whole number.'],
      [5, 'Quantity', 'Quantity must be a whole number.'],
      [6, 'Quantity', 'Quantity must be a whole number.'],
      [7, 'Quantity', 'Quantity must be a whole number.'],
      [8, 'Quantity', 'Quantity must be a whole number.'],
      [9, 'Quantity', 'Quantity is required.'],
    ])
  })

  it('accepts Urgent, High and Normal in any letter case only', async () => {
    const parsed = await parseWorkbook(book('STD', [[...core.slice(0, 3), 'Low', ...core.slice(4)], ['5069-001-002', 'Pin', 'Main frame', '', 1, 'EN8']]), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([
      { row: 2, column: 'Priority', message: 'Choose Urgent, High or Normal.' },
      { row: 3, column: 'Priority', message: 'Priority is required.' },
    ])
  })

  it('refuses merged cells, and hidden rows and columns that hold data', async () => {
    const merged = XLSX.utils.aoa_to_sheet([[...HEADERS.STD], core, ['5069-001-002', 'Pin', '', 'High', 1, 'EN8']])
    merged['!merges'] = [XLSX.utils.decode_range('C2:C3')]
    const hidden = XLSX.utils.aoa_to_sheet([[...HEADERS.STD], core, ['5069-001-002', 'Pin', 'Main frame', 'High', 1, 'EN8'], [], ['', '', '', '', '', '']])
    hidden['!rows'] = [{}, {}, { hidden: true }, { hidden: true }]
    hidden['!cols'] = [{}, {}, {}, {}, {}, { hidden: true }]
    const write = (sheet: XLSX.WorkSheet) => { const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, 'STD'); return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer }
    const fromMerged = await parseWorkbook(write(merged), 'std.xlsx', 'STD', '5069')
    expect(fromMerged.issues).toContainEqual({ row: 2, column: 'Assembly name', message: 'Merged cells (C2:C3) are not accepted. Unmerge them and fill each cell.' })
    const fromHidden = await parseWorkbook(write(hidden), 'std.xlsx', 'STD', '5069')
    // The empty hidden row is harmless; the hidden row and column with values are not.
    expect(fromHidden.issues).toEqual([
      { row: 1, column: 'Material', message: 'This column is hidden in Excel. Unhide it and check its values, or delete it.' },
      { row: 3, column: 'Part no.', message: 'This row is hidden in Excel. Unhide it and check its values, or delete it.' },
    ])
  })

  it('answers every unreadable file the same friendly way, never with parser text', async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 7)])
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600, 1), Buffer.from('E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e\0')])
    const truncated = book('STD', [core]).subarray(0, 400)
    for (const [content, name] of [[zip, 'parts.xlsx'], [ole, 'parts.xlsx'], [ole, 'parts.xls'], [truncated, 'parts.xlsx'], [Buffer.from('Part no.,Part name\n'), 'parts.xlsx']] as const) {
      await expect(parseWorkbook(content, name, 'STD', '5069')).rejects.toThrow(/^This file is not a readable Excel workbook \(\.xlsx\)\.$/)
    }
  })
})

/** A workbook as SolidWorks exports it: number and name in one Part name cell, the preview column first, an empty column J. */
function solidworks(kind: 'MFG' | 'STD', rows: unknown[][], header: string[] = ['DOCUMENT PREVIEW', 'Part Name', ...HEADERS[kind].slice(2).map((name) => name.toUpperCase()), '']) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([header, ...rows]), kind)
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
const details = ['Main frame', 'HIGH', 2, 'EN8', 'N/A', '', 'MOHIT']

describe('SolidWorks parts lists (part number and name in one cell)', () => {
  it('splits the cell at its first space and stores number and name separately', async () => {
    const parsed = await parseWorkbook(solidworks('MFG', [['', '5069-001-001 BASE \nPLATE', ...details], ['', '5069-001-002   Pin', ...details]]), '5069 MFG LIST.xlsx', 'MFG', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.partNoColumn).toBe('Part name')
    expect(parsed.rows.map(({ part }) => [part.partNo, part.partName, part.priority, part.hardening])).toEqual([['5069-001-001', 'BASE PLATE', 'High', 'N/A'], ['5069-001-002', 'Pin', 'High', 'N/A']])
  })

  it('reads STD lists the same way', async () => {
    const parsed = await parseWorkbook(solidworks('STD', [['', '5069-002-001 M8 bolt', 'Main frame', 'Normal', 4, 'Steel']]), 'std.xlsx', 'STD', '5069')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0].part).toMatchObject({ kind: 'STD', partNo: '5069-002-001', partName: 'M8 bolt' })
  })

  it('reports a cell without a part number, a number without a name, another model and duplicates under Part name', async () => {
    const parsed = await parseWorkbook(solidworks('MFG', [
      ['', 'PANEL', ...details],
      ['', '5069-001-003', ...details],
      ['', '5070-001-004 Bolt', ...details],
      ['', '5069-001-005 Rib', ...details],
      ['', '5069-001-005 Rib copy', ...details],
    ]), 'mfg.xlsx', 'MFG', '5069')
    expect(parsed.issues).toEqual([
      { row: 2, column: 'Part name', message: 'Start the cell with the part number, then a space and the name: 5069-001-001 BASE PLATE.' },
      { row: 3, column: 'Part name', message: 'Add the part name after the part number.' },
      { row: 4, column: 'Part name', message: 'Part number must start with 5069, the selected model.' },
      { row: 6, column: 'Part name', message: 'Duplicate part number in workbook.' },
    ])
    expect(parsed.rows[0].part).toMatchObject({ partNo: '', partName: 'PANEL' })
  })

  it('refuses hidden characters in the combined cell', () => {
    expect(splitPartCell('5069-001-001​ Rib', '5069')).toEqual({ partNo: '', partName: '', issue: 'Part name contains hidden characters. Retype it.' })
  })

  it('refuses a column that holds values but has no heading, and any other header row', async () => {
    const extra = solidworks('MFG', [['', '5069-001-001 Rib', ...details, 'stray note']])
    await expect(parseWorkbook(extra, 'mfg.xlsx', 'MFG', '5069')).rejects.toThrow('Column J has values but no heading. Give it a heading or delete it.')
    const wrong = solidworks('MFG', [['', '5069-001-001 Rib', ...details]], ['Preview', 'Part', ...HEADERS.MFG.slice(2)])
    await expect(parseWorkbook(wrong, 'mfg.xlsx', 'MFG', '5069')).rejects.toThrow(/^Header row must be: Part no\., Part name, .*one Part name cell \("5069-001-001 BASE PLATE"\)/)
  })

  it('imports the real 5070 hydraulic press export: every row and preview read, only MEDIUM and the unnumbered PANEL refused', async () => {
    const parsed = await parseWorkbook(readFileSync(new URL('../fixtures/solidworks-5070-mfg.xlsx', import.meta.url)), '5070- HYDRAULIC PRESS MFG. LIST.xlsx', 'MFG', '5070')
    expect(parsed.rows).toHaveLength(28)
    expect(parsed.rows.filter(({ picture }) => picture)).toHaveLength(28)
    expect(parsed.rows[0].part).toMatchObject({ partNo: '5070-005-015', partName: 'RIB-4', assemblyName: 'FRAME ASSEMBLY', priority: 'High', quantity: 3, material: 'MS' })
    expect(parsed.rows[4].part).toMatchObject({ partNo: '5070-005-004', partName: 'BACK PLATE' })
    const medium = Array.from({ length: 13 }, (_, index) => index + 17)
    expect(parsed.issues).toEqual(medium.flatMap((row) => [
      ...(row === 23 ? [{ row, column: 'Part name', message: 'Start the cell with the part number, then a space and the name: 5070-001-001 BASE PLATE.' }] : []),
      { row, column: 'Priority', message: 'Choose Urgent, High or Normal.' },
    ]))
  })
})
