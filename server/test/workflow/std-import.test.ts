import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { commitStdImport, locateStdIssues, parseStdWorkbook, prepareStdImport, STD_HEADERS } from '../../src/modules/workflow/application/std-import.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const samplePath = 'D:/users/Downloads/5069-BOLT PRESSING MACHINE BOP LIST - SAMPLE.xlsx'
const row = (assemblyName: string, description: string, inStock = 0, partNo = '') => ({ row: 2, assemblyName, category: 'ELEC', partNo, description, modelNo: 'M1', make: 'Maker', shortForm: '', remarks: '', reqQtyPerMachine: 3, inStock })
const state = (): WorkflowState => ({ ...emptyState(), machines: [
  { code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] },
  { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt press', status: 'Active', serials: [3, 4, 5] },
] })
const workbook = (rows: unknown[][]) => {
  const book = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([[...STD_HEADERS, 'ORDER QTY', 'LOCATION', 'CE LINK', 'DATASHEET', 'PRICE PER UNIT(RS.)'], ...rows])
  sheet.K2 = { t: 'n', v: 999, f: 'I2-J2' }
  XLSX.utils.book_append_sheet(book, sheet, 'STD')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['ignore this tab']]), 'BOUGHT OUT LIST')
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
const approvedWorkbook = (rows: unknown[][]) => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...STD_HEADERS, 'ORDER QTY', 'APPROVED BY'], ...rows]), 'STD')
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('STD BOP import', () => {
  it('imports the Numbered list layout from the STD tab, ignoring other tabs and keeping assigned numbers and approvers', () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE ', 'INSTOCK QTY', 'ORDER QTY', 'Assembly name', 'Category', 'APPROVED BY', 'REMARKS'],
      ['5070-901-001', 'PLC-01', 'PLC', 'FX5U', 1, 'Mitsubishi', 5, '', 'PANEL', 'ELEC', 'DSN', ''],
      ['5070-902-001', 'DCV-1', 'Valve', '4WE10', 2, '', 0, '', 'POWER PACK', 'MECH', '', ''],
    ]), 'STD')
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), 'BOP list')
    const parsed = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'parts.xlsx')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows.map((item) => [item.partNo, item.shortForm, item.approvedBy])).toEqual([['5070-901-001', 'PLC-01', 'DSN'], ['5070-902-001', 'DCV-1', undefined]])
    const initial = { ...emptyState(), machines: [{ code: '5070', modelCode: '5070', orderNo: 1, name: 'Hydraulic press', status: 'Active' as const, serials: [1] }] }
    const prepared = prepareStdImport(initial, '5070', parsed.rows)
    expect(prepared.issues).toEqual([])
    expect(prepared.rows.map((item) => item.partNo)).toEqual(['5070-901-001', '5070-902-001'])
    const saved = commitStdImport(initial, '5070', prepared.rows)
    expect(saved.stdLines?.map((line) => line.approvedBy)).toEqual(['DSN', undefined])
    expect(saved.stdCatalog?.find((part) => part.partNo === '5070-902-001')?.make).toBe('')
    const reimport = prepareStdImport(saved, '5070', parsed.rows)
    expect(reimport.issues).toEqual([])
    expect(reimport.rows.map((item) => item.action)).toEqual(['update', 'update'])
    const wrongModel = prepareStdImport(initial, '5070', [{ ...parsed.rows[0], partNo: '5071-901-001' }])
    expect(wrongModel.issues).toEqual([expect.objectContaining({ kind: 'sheet', message: 'This list numbers parts for model 5071, but order 5070 is model 5070. Choose a 5071 order and upload it again.' })])
    const badNumber = prepareStdImport(initial, '5070', [parsed.rows[0], { ...parsed.rows[1], partNo: '5070-9X1-001' }])
    expect(badNumber.issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 3, field: 'partNo', message: 'Use 5070-NNN-NNN' })]))
    const reusedAssembly = prepareStdImport(initial, '5070', [parsed.rows[0], { ...parsed.rows[1], partNo: '5070-901-002' }])
    expect(reusedAssembly.issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 3, field: 'partNo', message: '901 belongs to PANEL (row 2)' })]))
  })

  it('reads only a tab named STD and names the tabs it found otherwise', () => {
    const write = (tabs: [string, unknown[][]][]) => {
      const book = XLSX.utils.book_new()
      for (const [name, rows] of tabs) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name)
      return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    }
    const good: unknown[][] = [[...STD_HEADERS], ['Cabinet', '', 'ELEC', '', 'L-17', 'Relay', 'R1', 'Maker', 3, 1]]
    expect(() => parseStdWorkbook(write([['BOP LIST', good], ['Sheet1', good]]), 'bop.xlsx')).toThrow('No worksheet named STD. Rename the tab to STD and upload again. Tabs in this file: “BOP LIST”, “Sheet1”.')
    expect(() => parseStdWorkbook(write([['STD parts 5070', good]]), 'report.xlsx')).toThrow(/No worksheet named STD/)
    const parsed = parseStdWorkbook(write([['Other data', [['ignore']]], [' Std ', good]]), 'std.xlsx')
    expect(parsed.issues).toEqual([])
    expect(parsed.rows[0]).toMatchObject({ shortForm: 'L-17', description: 'Relay' })
  })

  it('compares the header row with the closest layout and reports only the cells that differ', () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ['Part no.', 'LABEL NO', 'Description', 'Model no.', 'REQ QTY/MC', 'Make', 'IN STOCK', 'Assembly name', 'REMARKS', 'Category', 'Purchase Person'],
      ['5073-901-001', '', 'ADJUSTMENT PADS', 'SLB 80', 12, 'SWIFT', '', 'LOADING CONVEYOR', '', 'MECH', ''],
    ]), 'STD')
    const parsed = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'list.xlsx')
    expect(parsed.layout).toBe('Numbered list')
    expect(parsed.issues.map((issue) => [issue.kind, issue.cell, issue.value, issue.expected])).toEqual([
      ['header', 'E1', 'REQ QTY/MC', 'REQ QTY'], ['header', 'G1', 'IN STOCK', 'INSTOCK QTY'], ['header', 'H1', 'Assembly name', 'ORDER QTY'],
      ['header', 'I1', 'REMARKS', 'ASSEMBLY NAME'], ['header', 'K1', 'Purchase Person', 'APPROVED BY'], ['header', 'L1', '', 'REMARKS'],
    ])
  })

  it('points at headers placed below title rows', () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['FEEDER PICKER BOP'], [], [...STD_HEADERS], ['Cabinet', '', 'ELEC', '', '', 'Relay', 'R1', 'Maker', 3, 1]]), 'STD')
    const parsed = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'titled.xlsx')
    expect(parsed.issues).toEqual([expect.objectContaining({ kind: 'header', row: 3, cell: 'A3', message: 'The headers are in row 3. Delete the rows above them so the headers start in row 1.' })])
  })

  it('locates row problems by cell, found value and part, and names assembly clashes', () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE', 'INSTOCK QTY', 'ORDER QTY', 'ASSEMBLY NAME', 'CATEGORY', 'APPROVED BY', 'REMARKS'],
      ['5070-907-001', '', 'EXTRUSION 40x40', 'X1', 1, '', '', '', 'EXTRUSION', 'MECH', '', ''],
      ['5070-907-002', '', 'BOLT', 'B1', '1M', '', '', '', 'EXTRUSION', 'PHNE', '', ''],
      ['5070-907-003', '', 'V-BELT', 'A36', 1, '', '', '', 'STEP FEEDER', 'MECH', '', ''],
    ]), 'STD')
    const parsed = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'list.xlsx')
    const initial = { ...emptyState(), machines: [{ code: '5070', modelCode: '5070', orderNo: 1, name: 'Press', status: 'Active' as const, serials: [1] }] }
    const issues = locateStdIssues([...parsed.issues, ...prepareStdImport(initial, '5070', parsed.rows).issues], parsed)
    expect(issues.map(({ cell, column, value, message, partNo, description }) => ({ cell, column, value, message, partNo, description }))).toEqual([
      { cell: 'E3', column: 'REQ QTY', value: '1M', message: 'Whole number, 0 or more', partNo: '5070-907-002', description: 'BOLT' },
      { cell: 'J3', column: 'CATEGORY', value: 'PHNE', message: 'Use MECH, ELEC or PNEU', partNo: '5070-907-002', description: 'BOLT' },
      { cell: 'A4', column: 'PART NO', value: '5070-907-003', message: '907 belongs to EXTRUSION (row 2)', partNo: '5070-907-003', description: 'V-BELT' },
    ])
  })

  it('reads only BOP inputs and reports incomplete item rows', () => {
    const parsed = parseStdWorkbook(workbook([
      ['Cabinet', '', 'ELEC', '', 'RLY', 'Relay', 'R1', 'Maker', 3, 1, 999, 'ignored', 'ignored', 'ignored', 'ignored'],
      ['Cabinet', 'anything #1', 'ELEC', '', '', 'Switch', '', 'Maker', 2, ''],
    ]), 'bop.xlsx')
    expect(parsed.rows[0]).toMatchObject({ partNo: '', shortForm: 'RLY', remarks: '', description: 'Relay', reqQtyPerMachine: 3, inStock: 1 })
    expect(parsed.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ row: 3, column: 'MODEL NO.' }),
    ]))
    expect(parsed.rows[1].inStock).toBe(0)
    expect(parsed.issues.some((issue) => issue.row === 2)).toBe(false)
  })

  it('accepts blank stock and Description and zero required quantity in either layout', () => {
    const bop = parseStdWorkbook(workbook([['Cabinet', '', 'ELEC', '', 'L1', '', 'R1', '', 0, '']]), 'bop.xlsx')
    expect(bop.issues).toEqual([])
    expect(bop.rows[0]).toMatchObject({ description: '', reqQtyPerMachine: 0, inStock: 0 })
    expect(prepareStdImport(state(), '5069', bop.rows).rows[0].orderQty).toBe(0)

    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE', 'INSTOCK QTY', 'ORDER QTY', 'ASSEMBLY NAME', 'CATEGORY', 'APPROVED BY', 'REMARKS'],
      ['5070-901-001', 'L1', '', 'R1', 0, '', '', '', 'Cabinet', 'ELEC', '', ''],
    ]), 'std ')
    const list = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'parts.xlsx')
    expect(list.issues).toEqual([])
    expect(list.rows[0]).toMatchObject({ description: '', reqQtyPerMachine: 0, inStock: 0 })
  })

  it('requires a filled required quantity and rejects negative or fractional quantities', () => {
    const parsed = parseStdWorkbook(workbook([
      ['Cabinet', '', 'ELEC', '', 'L1', '', 'R1', '', '', 0],
      ['Cabinet', '', 'ELEC', '', 'L2', '', 'R2', '', -1, 0],
      ['Cabinet', '', 'ELEC', '', 'L3', '', 'R3', '', 1.5, 0],
      ['Cabinet', '', 'ELEC', '', 'L4', '', 'R4', '', 1, -1],
      ['Cabinet', '', 'ELEC', '', 'L5', '', 'R5', '', 1, 0.5],
    ]), 'bop.xlsx')
    expect(parsed.issues.map((issue) => [issue.row, issue.column])).toEqual([
      [2, 'REQ QTY/MC'], [3, 'REQ QTY/MC'], [4, 'REQ QTY/MC'], [5, 'IN STOCK'], [6, 'IN STOCK'],
    ])
  })

  it('uses Label No. in new workbooks, accepts old Short Form headers, and clears labels on reimport', () => {
    const parsed = parseStdWorkbook(workbook([['Cabinet', 42, 'ELEC', '', '#/1', 'Relay', 'R1', 'Maker', 3, 0]]), 'bop.xlsx')
    expect(parsed.issues).toEqual([])
    const legacyBook = XLSX.utils.book_new()
    const legacyHeaders: string[] = [...STD_HEADERS]
    legacyHeaders[4] = 'SHORT FORM'
    XLSX.utils.book_append_sheet(legacyBook, XLSX.utils.aoa_to_sheet([legacyHeaders, ['Cabinet', '', 'ELEC', '', 'OLD', 'Relay', 'R1', 'Maker', 3, 0]]), 'STD')
    expect(parseStdWorkbook(XLSX.write(legacyBook, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'legacy.xlsx').rows[0].shortForm).toBe('OLD')
    expect(parsed.rows[0]).toMatchObject({ remarks: '42', shortForm: '#/1' })
    const initial = state()
    const first = commitStdImport(initial, '5069', prepareStdImport(initial, '5069', parsed.rows).rows)
    expect(first.stdCatalog![0]).toMatchObject({ remarks: '42', shortForm: '#/1' })
    first.stdLines![0] = { ...first.stdLines![0], approvedAt: '2026-11-16T00:00:00Z', approvedBy: 'Head', poSentAt: '2026-11-17T00:00:00Z' }
    const cleared = prepareStdImport(first, '5069', [{ ...parsed.rows[0], partNo: first.stdCatalog![0].partNo, remarks: '', shortForm: '' }])
    expect(cleared.issues).toEqual([])
    const saved = commitStdImport(first, '5069', cleared.rows)
    expect(saved.stdCatalog![0]).toMatchObject({ remarks: '', shortForm: '' })
    expect(saved.stdLines![0]).toMatchObject({ approvedBy: 'Head', poSentAt: '2026-11-17T00:00:00Z', orderQty: 6 })
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['ASSY NAME', 'MECH/ELEC/PNEU', 'PART NO.', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK']]), 'STD')
    const missing = parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'old.xlsx')
    expect(missing.issues.some((issue) => issue.message === 'Expected REMARKS')).toBe(true)
    expect(missing.issues.some((issue) => issue.message === 'Expected LABEL NO.')).toBe(true)
  })

  it('allocates alphabetically, keeps numbers stable, and uses independent stock per order', () => {
    const original = state()
    const first = prepareStdImport(original, '5069', [row('Zebra', 'Z switch', 1), row('Alpha', 'B relay', 4), row('Alpha', 'A relay', 0)])
    expect(first.issues).toEqual([])
    expect(first.rows.map((item) => [item.assemblyName, item.description, item.partNo, item.orderQty])).toEqual([
      ['Alpha', 'A relay', '5069-001-001', 6],
      ['Alpha', 'B relay', '5069-001-002', 2],
      ['Zebra', 'Z switch', '5069-002-001', 5],
    ])
    const committed = commitStdImport(original, '5069', first.rows)
    const numbered = prepareStdImport(committed, '5069', [row('Alpha', 'A relay', 6, '5069-001-001')])
    expect(numbered.rows[0]).toMatchObject({ action: 'update', orderQty: 0, partNo: '5069-001-001' })
    const second = prepareStdImport(committed, '5069-2', [row('Alpha', 'A relay', 2)])
    expect(second.rows[0]).toMatchObject({ action: 'add', orderQty: 7, partNo: '5069-001-001' })
    const both = commitStdImport(committed, '5069-2', second.rows)
    expect(both.stdCatalog).toHaveLength(3)
    expect(both.stdLines?.find((line) => line.orderCode === '5069' && line.catalogId === second.rows[0].catalogId)?.inStock).toBe(0)
    expect(both.stdLines?.find((line) => line.orderCode === '5069-2' && line.catalogId === second.rows[0].catalogId)?.inStock).toBe(2)
  })

  it('preserves approvals on identical reimport and resets them when stock changes', () => {
    const initial = state(), prepared = prepareStdImport(initial, '5069', [row('Alpha', 'Relay', 1)])
    const saved = commitStdImport(initial, '5069', prepared.rows)
    saved.stdLines![0] = { ...saved.stdLines![0], approvedBy: 'Head', approvedAt: '2026-11-16T00:00:00Z' }
    const same = commitStdImport(saved, '5069', prepareStdImport(saved, '5069', [row('Alpha', 'Relay', 1, prepared.rows[0].partNo)]).rows)
    expect(same.stdLines![0].approvedBy).toBe('Head')
    const changed = commitStdImport(same, '5069', prepareStdImport(same, '5069', [row('Alpha', 'Relay', 6, prepared.rows[0].partNo)]).rows)
    expect(changed.stdLines![0].orderQty).toBe(0)
    expect(changed.stdLines![0].approvedBy).toBeUndefined()
  })

  it('accepts blank Make on new BOP rows and keeps saved Make on numbered and unnumbered reimports', () => {
    const blank = parseStdWorkbook(workbook([['Cabinet', '', 'ELEC', '', 'L1', 'Relay', 'R1', '', 3, 1]]), 'bop.xlsx')
    expect(blank.issues).toEqual([])
    expect(commitStdImport(state(), '5069', prepareStdImport(state(), '5069', blank.rows).rows).stdCatalog![0].make).toBe('')

    const initial = state()
    const first = prepareStdImport(initial, '5069', [{ ...row('Cabinet', 'Relay', 1), approvedBy: 'Head' }])
    const saved = commitStdImport(initial, '5069', first.rows, '2026-11-26T09:00:00Z')
    saved.stdLines![0] = { ...saved.stdLines![0], poSentAt: '2026-11-26T10:00:00Z' }
    const upload = { ...row('Cabinet', 'Relay', 1, first.rows[0].partNo), make: '' }
    const numbered = prepareStdImport(saved, '5069', [upload])
    expect(numbered.issues).toEqual([])
    expect(numbered.rows[0]).toMatchObject({ make: 'Maker', approvalPreview: 'Head', action: 'update' })
    const kept = commitStdImport(saved, '5069', numbered.rows)
    expect(kept.stdCatalog![0].make).toBe('Maker')
    expect(kept.stdLines![0]).toMatchObject({ approvedBy: 'Head', approvedAt: '2026-11-26T09:00:00Z' })
    const unnumbered = prepareStdImport(saved, '5069', [{ ...upload, partNo: '' }])
    expect(unnumbered.issues).toEqual([])
    expect(unnumbered.rows[0]).toMatchObject({ catalogId: first.rows[0].catalogId, make: 'Maker', action: 'update' })
  })

  it('keeps a saved Description on blank numbered and unique unnumbered reimports', () => {
    const initial = state()
    const first = prepareStdImport(initial, '5069', [{ ...row('Cabinet', 'Relay', 1), approvedBy: 'Head' }])
    const saved = commitStdImport(initial, '5069', first.rows, '2026-11-26T09:00:00Z')
    saved.stdLines![0] = { ...saved.stdLines![0], poSentAt: '2026-11-26T10:00:00Z' }
    for (const partNo of [first.rows[0].partNo, '']) {
      const prepared = prepareStdImport(saved, '5069', [{ ...row('Cabinet', '', 1, partNo), make: '' }])
      expect(prepared.issues).toEqual([])
      expect(prepared.rows[0]).toMatchObject({ action: 'update', description: 'Relay', approvalPreview: 'Head' })
      expect(commitStdImport(saved, '5069', prepared.rows).stdCatalog![0].description).toBe('Relay')
    }
  })

  it('reports ambiguous blank Description matches instead of merging saved parts', () => {
    const initial = state()
    const first = prepareStdImport(initial, '5069', [row('Cabinet', 'Relay'), { ...row('Cabinet', 'Switch'), row: 3 }])
    const saved = commitStdImport(initial, '5069', first.rows)
    const prepared = prepareStdImport(saved, '5069', [row('Cabinet', '')])
    expect(prepared.rows).toEqual([])
    expect(prepared.issues).toEqual(expect.arrayContaining([expect.objectContaining({ column: 'DESCRIPTION', message: expect.stringContaining('Several saved parts match') })]))
  })

  it('flags ambiguous blank Make and keeps approval resets for an explicit Make change', () => {
    const initial = state()
    const first = prepareStdImport(initial, '5069', [
      { ...row('Cabinet', 'Relay', 1), make: 'Maker A' },
      { ...row('Cabinet', 'Relay', 1), row: 3, make: 'Maker B' },
    ])
    const saved = commitStdImport(initial, '5069', first.rows)
    const ambiguous = prepareStdImport(saved, '5069', [{ ...row('Cabinet', 'Relay', 1), make: '' }])
    expect(ambiguous.rows).toEqual([])
    expect(ambiguous.issues).toEqual(expect.arrayContaining([expect.objectContaining({ column: 'MAKE', message: expect.stringContaining('Several saved parts match') })]))

    saved.stdLines![0] = { ...saved.stdLines![0], approvedBy: 'Head', approvedAt: '2026-11-26T09:00:00Z' }
    const changed = prepareStdImport(saved, '5069', [{ ...row('Cabinet', 'Relay', 1, first.rows[0].partNo), make: 'Different' }])
    expect(changed.rows[0].approvalPreview).toBeUndefined()
    expect(commitStdImport(saved, '5069', changed.rows).stdLines![0].approvedAt).toBeUndefined()
  })

  it('imports named approvals per row and leaves blank rows waiting for Electrical Head', () => {
    const parsed = parseStdWorkbook(approvedWorkbook([
      ['Cabinet', '', 'ELEC', '', 'L1', 'Relay', 'R1', 'Maker', 3, 1, '', 'Designer One'],
      ['Cabinet', '', 'ELEC', '', 'L2', 'Switch', 'S1', 'Maker', 2, 0, '', ''],
    ]), 'bop.xlsx')
    expect(parsed.issues).toEqual([])
    const prepared = prepareStdImport(state(), '5069', parsed.rows)
    expect(prepared.rows.map((entry) => entry.approvalPreview)).toEqual(['Designer One', undefined])
    const saved = commitStdImport(state(), '5069', prepared.rows, '2026-11-26T09:00:00Z')
    expect(saved.stdLines![0]).toMatchObject({ approvedBy: 'Designer One', approvedAt: '2026-11-26T09:00:00Z', approvalSource: 'workbook' })
    expect(saved.stdLines![1].approvedAt).toBeUndefined()
  })

  it('preserves blank reimports, replaces changed names, and resets approval on corrected values', () => {
    const initial = state()
    const first = prepareStdImport(initial, '5069', [{ ...row('Alpha', 'Relay', 1), approvedBy: 'Designer One' }])
    const saved = commitStdImport(initial, '5069', first.rows, '2026-11-26T09:00:00Z')
    const partNo = first.rows[0].partNo
    const renamed = commitStdImport(saved, '5069', prepareStdImport(saved, '5069', [{ ...row('Alpha', 'Relay', 1, partNo), approvedBy: 'Designer Two' }]).rows, '2026-11-26T10:00:00Z')
    expect(renamed.stdLines![0]).toMatchObject({ approvedBy: 'Designer Two', approvedAt: '2026-11-26T10:00:00Z', approvalSource: 'workbook' })
    const blank = commitStdImport(renamed, '5069', prepareStdImport(renamed, '5069', [row('Alpha', 'Relay', 1, partNo)]).rows)
    expect(blank.stdLines![0]).toMatchObject({ approvedBy: 'Designer Two', approvedAt: '2026-11-26T10:00:00Z' })
    const corrected = commitStdImport(blank, '5069', prepareStdImport(blank, '5069', [{ ...row('Alpha', 'Relay', 2, partNo), approvedBy: 'Designer Three' }]).rows)
    expect(corrected.stdLines![0].approvedAt).toBeUndefined()
    expect(corrected.stdLines![0].approvedBy).toBeUndefined()
    const revisedPart = commitStdImport(blank, '5069', prepareStdImport(blank, '5069', [{ ...row('Alpha', 'New relay', 1, partNo), approvedBy: 'Designer Three' }]).rows)
    expect(revisedPart.stdLines![0].approvedAt).toBeUndefined()
  })

  it('rejects numeric, formula, and duplicate APPROVED BY cells without rejecting legacy BOP headers', () => {
    const numeric = approvedWorkbook([['Cabinet', '', 'ELEC', '', 'L1', 'Relay', 'R1', 'Maker', 3, 1, '', 42]])
    expect(parseStdWorkbook(numeric, 'bop.xlsx').issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 2, column: 'APPROVED BY' })]))
    const book = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([[...STD_HEADERS, 'APPROVED BY', 'Approved by'], ['Cabinet', '', 'ELEC', '', '', 'Relay', 'R1', 'Maker', 3, 1, 'Name']])
    XLSX.utils.book_append_sheet(book, sheet, 'STD')
    expect(parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'bop.xlsx').issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 1, column: 'APPROVED BY' })]))
    sheet.L1 = undefined as never
    sheet.K2 = { t: 's', v: 'Name', f: 'A2' }
    expect(parseStdWorkbook(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'bop.xlsx').issues).toEqual(expect.arrayContaining([expect.objectContaining({ row: 2, column: 'APPROVED BY' })]))
  })

  it.skipIf(!existsSync(samplePath))('refuses the supplied two-tab sample until a tab is named STD', () => {
    const buffer = readFileSync(samplePath)
    const book = XLSX.read(buffer, { type: 'buffer' })
    expect(book.SheetNames).toContain('BOP LIST')
    expect(() => parseStdWorkbook(buffer, '5069-BOLT PRESSING MACHINE BOP LIST - SAMPLE.xlsx')).toThrow(/No worksheet named STD.*“BOP LIST”/)
  })
})
