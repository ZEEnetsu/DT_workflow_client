import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { commitStdImport, parseStdWorkbook, prepareStdImport, STD_HEADERS } from '../../src/modules/workflow/application/std-import.js'
import { emptyState, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const samplePath = 'D:/users/Downloads/5069-BOLT PRESSING MACHINE BOP LIST - SAMPLE.xlsx'
const row = (assemblyName: string, description: string, inStock = 0, partNo = '') => ({ row: 2, assemblyName, category: 'ELEC', partNo, description, modelNo: 'M1', make: 'Maker', reqQtyPerMachine: 3, inStock })
const state = (): WorkflowState => ({ ...emptyState(), machines: [
  { code: '5069', modelCode: '5069', orderNo: 1, name: 'Bolt press', status: 'Active', serials: [1, 2] },
  { code: '5069-2', modelCode: '5069', orderNo: 2, name: 'Bolt press', status: 'Active', serials: [3, 4, 5] },
] })
const workbook = (rows: unknown[][]) => {
  const book = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([[...STD_HEADERS, 'ORDER QTY', 'LOCATION', 'CE LINK', 'DATASHEET', 'PRICE PER UNIT(RS.)'], ...rows])
  sheet.I2 = { t: 'n', v: 999, f: 'G2-H2' }
  XLSX.utils.book_append_sheet(book, sheet, 'BOP LIST')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['ignore this tab']]), 'BOUGHT OUT LIST')
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('STD BOP import', () => {
  it('reads only BOP inputs and reports incomplete item rows', () => {
    const parsed = parseStdWorkbook(workbook([
      ['Cabinet', 'ELEC', '', 'Relay', 'R1', 'Maker', 3, 1, 999, 'ignored', 'ignored', 'ignored', 'ignored'],
      ['Cabinet', 'ELEC', '', 'Switch', '', 'Maker', 2, ''],
    ]), 'bop.xlsx')
    expect(parsed.rows[0]).toMatchObject({ partNo: '', description: 'Relay', reqQtyPerMachine: 3, inStock: 1 })
    expect(parsed.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ row: 3, column: 'MODEL NO.' }),
      expect.objectContaining({ row: 3, column: 'IN STOCK' }),
    ]))
    expect(parsed.issues.some((issue) => issue.row === 2)).toBe(false)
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

  it.skipIf(!existsSync(samplePath))('reads the supplied two-tab sample and flags its incomplete rows', () => {
    const buffer = readFileSync(samplePath)
    const book = XLSX.read(buffer, { type: 'buffer' })
    expect(book.SheetNames).toContain('BOP LIST')
    expect(book.SheetNames).toContain('BOUGHT OUT LIST')
    const parsed = parseStdWorkbook(buffer, '5069-BOLT PRESSING MACHINE BOP LIST - SAMPLE.xlsx')
    expect(parsed.rows.length).toBeGreaterThan(200)
    expect(parsed.issues.some((issue) => issue.column === 'MODEL NO.' || issue.column === 'MAKE')).toBe(true)
  })
})
