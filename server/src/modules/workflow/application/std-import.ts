import { createHash, randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { DomainError } from '../../../shared/domain/errors.js'
import { dispatchHasLine } from './std-dispatch.js'
import { cleanLine } from '../../../shared/domain/input-rules.js'
import { modelCodeOf } from '../../../shared/domain/orders.js'
import type { StdCatalogPart, StdOrderLine, WorkflowState } from './state.js'

export const STD_HEADERS = ['ASSY NAME', 'REMARKS', 'MECH/ELEC/PNEU', 'PART NO.', 'LABEL NO.', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK'] as const
export const MAX_STD_WORKBOOK_BYTES = 5 * 1024 * 1024
export interface StdImportIssue { row: number; column: string; message: string }
export interface StdImportRow {
  row: number; partNo: string; assemblyName: string; category: string; description: string
  modelNo: string; make: string; shortForm: string; remarks: string; reqQtyPerMachine: number; inStock: number; approvedBy?: string; preassignedPartNo?: boolean
}
export interface PreparedStdRow extends StdImportRow { catalogId: string; lineId: string; orderQty: number; action: 'add' | 'update'; approvalPreview?: string }
const keyWithoutMake = (part: Pick<StdImportRow, 'assemblyName' | 'category' | 'description' | 'modelNo'>) =>
  [part.assemblyName, part.category, part.description, part.modelNo].map((value) => cleanLine(value).toLocaleUpperCase('en')).join('\u0000')
const keyWithoutDescriptionAndMake = (part: Pick<StdImportRow, 'assemblyName' | 'category' | 'modelNo'>) =>
  [part.assemblyName, part.category, part.modelNo].map((value) => cleanLine(value).toLocaleUpperCase('en')).join('\u0000')
const key = (part: Pick<StdImportRow, 'assemblyName' | 'category' | 'description' | 'modelNo' | 'make'>) =>
  `${keyWithoutMake(part)}\u0000${cleanLine(part.make).toLocaleUpperCase('en')}`
const catalogKey = (part: StdCatalogPart) => key(part)
const alphabetical = (a: string, b: string) => a.toLocaleUpperCase('en').localeCompare(b.toLocaleUpperCase('en'), 'en') || a.localeCompare(b, 'en')
const pad = (value: number) => String(value).padStart(3, '0')
const text = (value: unknown) => cleanLine(value == null ? '' : String(value))
const headerKey = (value: unknown) => text(value).replace(/[.\s/]+/g, '').toUpperCase()
const matchesHeaders = (header: unknown[]) => STD_HEADERS.every((expected, column) => {
  const actual = headerKey(header[column])
  return actual === headerKey(expected) || (column === 4 && actual === 'SHORTFORM')
})
const PARTS_LIST_HEADERS = ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE', 'INSTOCK QTY', 'ORDER QTY', 'ASSEMBLY NAME', 'CATEGORY', 'APPROVED BY', 'REMARKS'] as const
const PARTS_LIST_COLUMNS = [8, 11, 9, 0, 1, 2, 3, 5, 4, 6] as const
const matchesPartsListHeaders = (header: unknown[]) => PARTS_LIST_HEADERS.every((expected, column) => headerKey(header[column]) === headerKey(expected))
const count = (value: unknown) => typeof value === 'number' ? value : /^\d+$/.test(text(value)) ? Number(text(value)) : NaN

/** Accept BOP LIST or the STD parts list layout; ignore purchasing output columns. */
export function parseStdWorkbook(buffer: Buffer, filename: string): { rows: StdImportRow[]; issues: StdImportIssue[]; sha256: string } {
  if (!/\.xlsx$/i.test(filename) || !buffer.length || buffer.length > MAX_STD_WORKBOOK_BYTES || !buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw new DomainError('invalid', 'Choose an .xlsx BOP LIST workbook smaller than 5 MiB.')
  let book: XLSX.WorkBook
  try { book = XLSX.read(buffer, { type: 'buffer', cellFormula: true }) }
  catch { throw new DomainError('invalid', 'Could not read the Excel workbook.') }
  const headers = book.SheetNames.map((name) => ({ name, header: Array.from({ length: PARTS_LIST_HEADERS.length }, (_, column) => book.Sheets[name][`${XLSX.utils.encode_col(column)}1`]?.v ?? '') }))
  const namedTab = headers.find(({ name, header }) => name === 'BOP LIST' && header.some((value) => text(value)))
    ?? headers.find(({ name, header }) => name.trim().toUpperCase() === 'BOP LIST' && header.some((value) => text(value)))
  const matchingTabs = namedTab ? [] : headers.filter(({ header }) => matchesHeaders(header) || matchesPartsListHeaders(header))
  const selectedTab = namedTab?.name ?? (matchingTabs.length === 1 ? matchingTabs[0].name : undefined)
  if (!selectedTab) {
    if (matchingTabs.length > 1) throw new DomainError('invalid', 'Several worksheets match STD import columns. Rename the one to import as BOP LIST.')
    const tabs = book.SheetNames.map((name) => `“${name}”`).join(', ') || 'none'
    throw new DomainError('invalid', `No supported STD parts worksheet found (tabs: ${tabs}). Upload a BOP LIST or STD parts list workbook, or use Numbered list to download one.`)
  }
  const sheet = book.Sheets[selectedTab]
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true })
  const partsList = matchesPartsListHeaders(grid[0] ?? [])
  const columns = partsList ? PARTS_LIST_COLUMNS : STD_HEADERS.map((_, column) => column)
  if (grid.length > 1001) throw new DomainError('invalid', 'BOP LIST may contain at most 1,000 rows.')
  const issues: StdImportIssue[] = []
  const header = grid[0] ?? []
  for (let column = 0; column < STD_HEADERS.length && !partsList; column++) {
    const actual = headerKey(header[column]), expected = headerKey(STD_HEADERS[column])
    if (actual !== expected && !(column === 4 && actual === 'SHORTFORM')) issues.push({ row: 1, column: XLSX.utils.encode_col(column), message: `Expected ${STD_HEADERS[column]}${STD_HEADERS[column].endsWith('.') ? '' : '.'}` })
  }
  const approvalColumns = partsList ? [10] : header.flatMap((value, column) => column >= STD_HEADERS.length && headerKey(value) === 'APPROVEDBY' ? [column] : [])
  if (approvalColumns.length > 1) issues.push({ row: 1, column: 'APPROVED BY', message: 'Keep only one APPROVED BY column.' })
  if (issues.length) return { rows: [], issues, sha256: createHash('sha256').update(buffer).digest('hex') }
  const approvalColumn = approvalColumns[0]
  const rows: StdImportRow[] = []
  const seen = new Set<string>()
  for (let index = 1; index < grid.length; index++) {
    const cells = grid[index] ?? []
    const [assembly, remarks, category, number, shortForm, description, modelNo, make, required, stock] = columns.map((column) => cells[column])
    // A section heading has no actual item attributes. An incomplete item is reviewed, never silently dropped.
    const item = text(assembly) && text(description) || text(number) || text(remarks) || text(shortForm) || text(category) || text(modelNo) || text(make) || Number.isInteger(count(required)) || Number.isInteger(count(stock)) || columns.some((column) => !!sheet[`${XLSX.utils.encode_col(column)}${index + 1}`]?.f)
    if (!item) continue
    const row = index + 1
    const add = (column: number, message: string) => issues.push({ row, column: partsList ? text(header[columns[column]]) : STD_HEADERS[column], message })
    for (let column = 0; column < STD_HEADERS.length; column++) if (sheet[`${XLSX.utils.encode_col(columns[column])}${row}`]?.f) add(column, 'Enter a fixed input value, not a formula.')
    if (!text(assembly)) add(0, 'Assembly name is required.')
    if (!['MECH', 'ELEC', 'PNEU'].includes(text(category).toUpperCase())) add(2, 'Choose MECH, ELEC or PNEU.')
    if (!text(modelNo)) add(6, 'Model number is required.')
    const reqQtyPerMachine = count(required), inStock = text(stock) ? count(stock) : 0
    if (!Number.isSafeInteger(reqQtyPerMachine) || reqQtyPerMachine < 0 || reqQtyPerMachine > 1_000_000) add(8, 'Required quantity per machine must be a nonnegative whole number.')
    if (!Number.isSafeInteger(inStock) || inStock < 0 || inStock > 100_000_000) add(9, 'In stock must be a nonnegative whole number.')
    const approvalCell = approvalColumn === undefined ? '' : cells[approvalColumn]
    const approvedBy = text(approvalCell)
    if (approvalColumn !== undefined && sheet[`${XLSX.utils.encode_col(approvalColumn)}${row}`]?.f) issues.push({ row, column: 'APPROVED BY', message: 'Enter a fixed name, not a formula.' })
    if (approvedBy && (typeof approvalCell !== 'string' || approvedBy.length > 250)) issues.push({ row, column: 'APPROVED BY', message: 'Enter an approver name of at most 250 characters.' })
    const parsed: StdImportRow = { row, partNo: text(number), assemblyName: text(assembly), category: text(category).toUpperCase(), description: text(description), modelNo: text(modelNo), make: text(make), shortForm: String(shortForm ?? ''), remarks: String(remarks ?? ''), reqQtyPerMachine, inStock, ...(approvedBy ? { approvedBy } : {}), ...(partsList ? { preassignedPartNo: true } : {}) }
    const identity = key(parsed)
    if (seen.has(identity)) add(5, 'Duplicate STD item in this workbook.')
    seen.add(identity)
    rows.push(parsed)
  }
  if (!rows.length) issues.push({ row: 2, column: 'DESCRIPTION', message: 'BOP LIST has no STD part rows.' })
  return { rows, issues, sha256: createHash('sha256').update(buffer).digest('hex') }
}

/** Assigns new assembly/part codes in alphabetic order without renumbering existing MFG or STD items. */
export function prepareStdImport(state: WorkflowState, orderCode: string, input: StdImportRow[]) {
  const order = state.machines.find((item) => item.code === orderCode)
  if (!order) throw new DomainError('not_found', 'Machine order not found.')
  const modelCode = order.modelCode ?? modelCodeOf(order.code)
  const catalog = [...state.stdCatalog ?? []]
  const lines = state.stdLines ?? []
  const issues: StdImportIssue[] = []
  const existingNumbers = new Set([...(state.designParts ?? []).filter((item) => item.modelCode === modelCode).map((item) => item.partNo), ...catalog.filter((item) => item.modelCode === modelCode).map((item) => item.partNo)])
  const taken = new Set(existingNumbers)
  const codes = new Map(catalog.filter((item) => item.modelCode === modelCode).map((item) => [item.assemblyName.toUpperCase(), Number(item.partNo.split('-')[1])]))
  const invalidNumbers = new Set<StdImportRow>()
  for (const item of input) {
    if (!item.preassignedPartNo || !item.partNo) continue
    const parts = item.partNo.match(/^(.+)-(\d{3})-(\d{3})$/)
    const assemblyCode = Number(parts?.[2]), sequence = Number(parts?.[3])
    const name = item.assemblyName.toUpperCase()
    const owner = [...codes.entries()].find(([, code]) => code === assemblyCode)?.[0]
    let message = ''
    if (!parts || parts[1] !== modelCode || !assemblyCode || !sequence) message = `Part number must be ${modelCode}-NNN-NNN.`
    else if (existingNumbers.has(item.partNo) && !catalog.some((part) => part.modelCode === modelCode && part.partNo === item.partNo)) message = 'Part number is already used by another part.'
    else if (codes.has(name) && codes.get(name) !== assemblyCode) message = 'This assembly has a different assigned number.'
    else if (owner && owner !== name) message = 'This assembly number belongs to another assembly.'
    if (message) { issues.push({ row: item.row, column: 'PART NO', message }); invalidNumbers.add(item); continue }
    codes.set(name, assemblyCode)
    taken.add(item.partNo)
  }
  let nextAssembly = Math.max(0, ...[...taken].map((number) => Number(number.split('-')[1]) || 0))
  for (const name of [...new Set(input.map((item) => item.assemblyName))].sort(alphabetical)) {
    if (codes.has(name.toUpperCase())) continue
    nextAssembly++
    if (nextAssembly > 999) throw new DomainError('conflict', 'Assembly numbers are exhausted on this model.')
    codes.set(name.toUpperCase(), nextAssembly)
  }
  const sorted = [...input].sort((a, b) => alphabetical(a.assemblyName, b.assemblyName) || alphabetical(a.description, b.description) || alphabetical(a.modelNo, b.modelNo) || alphabetical(a.make, b.make))
  const prepared: PreparedStdRow[] = []
  const usedNumbers = new Set<string>()
  for (const item of sorted) {
    if (invalidNumbers.has(item)) continue
    const withoutMake = item.description && !item.make ? catalog.filter((part) => part.modelCode === modelCode && keyWithoutMake(part) === keyWithoutMake(item)) : []
    const withoutDescription = !item.description ? catalog.filter((part) => part.modelCode === modelCode && keyWithoutDescriptionAndMake(part) === keyWithoutDescriptionAndMake(item) && (!item.make || cleanLine(part.make).toLocaleUpperCase('en') === cleanLine(item.make).toLocaleUpperCase('en'))) : []
    if (!item.partNo && withoutMake.length > 1) { issues.push({ row: item.row, column: 'MAKE', message: 'Several saved parts match without Make. Enter the existing part number or fill Make.' }); continue }
    if (!item.partNo && withoutDescription.length > 1) { issues.push({ row: item.row, column: 'DESCRIPTION', message: 'Several saved parts match without Description. Enter the existing part number or fill Description.' }); continue }
    const match = item.partNo ? catalog.find((part) => part.modelCode === modelCode && part.partNo === item.partNo) : item.description ? item.make ? catalog.find((part) => part.modelCode === modelCode && catalogKey(part) === key(item)) : withoutMake[0] : withoutDescription[0]
    if (item.partNo && !match && !item.preassignedPartNo) { issues.push({ row: item.row, column: 'PART NO.', message: 'Unknown STD part number; leave it blank for a new item.' }); continue }
    if (item.partNo && !match && !item.make && withoutMake.length > 1) { issues.push({ row: item.row, column: 'MAKE', message: 'Several saved parts match without Make. Use an existing part number or fill Make.' }); continue }
    if (item.partNo && !match && withoutDescription.length > 1) { issues.push({ row: item.row, column: 'DESCRIPTION', message: 'Several saved parts match without Description. Use an existing part number or fill Description.' }); continue }
    const sameItem = item.partNo && !match && item.preassignedPartNo ? item.description ? item.make ? catalog.find((part) => part.modelCode === modelCode && catalogKey(part) === key(item)) : withoutMake[0] : withoutDescription[0] : undefined
    if (sameItem) { issues.push({ row: item.row, column: 'PART NO', message: `This STD part already exists as ${sameItem.partNo}.` }); continue }
    if (match && match.assemblyName.toUpperCase() !== item.assemblyName.toUpperCase()) { issues.push({ row: item.row, column: 'ASSY NAME', message: 'An existing part cannot move to another assembly.' }); continue }
    const make = item.make || match?.make || ''
    const description = item.description || match?.description || ''
    const assemblyCode = codes.get(item.assemblyName.toUpperCase())!
    let partNo = match?.partNo ?? (item.preassignedPartNo ? item.partNo : undefined)
    if (!partNo) {
      let sequence = Math.max(0, ...[...taken].filter((number) => number.startsWith(`${modelCode}-${pad(assemblyCode)}-`)).map((number) => Number(number.slice(-3)) || 0)) + 1
      if (sequence > 999) throw new DomainError('conflict', `${item.assemblyName} has no free part numbers.`)
      partNo = `${modelCode}-${pad(assemblyCode)}-${pad(sequence)}`
      taken.add(partNo)
    }
    if (usedNumbers.has(partNo)) { issues.push({ row: item.row, column: 'PART NO.', message: 'Duplicate STD part number in this workbook.' }); continue }
    usedNumbers.add(partNo)
    const existing = match && lines.find((line) => line.orderCode === orderCode && line.catalogId === match.id)
    const orderQty = Math.max(item.reqQtyPerMachine * (order.serials?.length ?? 1) - item.inStock, 0)
    if ((existing?.poSentAt || existing?.purchaseRoute === 'minor' && existing.receipts?.length) && (existing.reqQtyPerMachine !== item.reqQtyPerMachine || existing.inStock !== item.inStock || existing.orderQty !== orderQty)) { issues.push({ row: item.row, column: 'IN STOCK', message: 'A sent PO or Minor receipt locks quantity and stock.' }); continue }
    if ((existing?.poSentAt || existing?.purchaseRoute === 'minor' && existing.receipts?.length) && (match?.description !== description || match?.category !== item.category || match?.modelNo !== item.modelNo || match?.make !== make)) { issues.push({ row: item.row, column: 'DESCRIPTION', message: 'A sent PO or Minor receipt locks part details.' }); continue }
    if (match && (match.description !== description || match.category !== item.category || match.modelNo !== item.modelNo || match.make !== make) && lines.some((line) => line.catalogId === match.id && (line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length))) {
      issues.push({ row: item.row, column: 'DESCRIPTION', message: 'Another order has a sent PO or Minor receipt for this part.' }); continue
    }
    if (existing && (state.stdDispatches ?? []).some((dispatch) => dispatchHasLine(dispatch, existing.id) && (dispatch.status === 'sending' || dispatch.status === 'uncertain'))) { issues.push({ row: item.row, column: 'PART NO.', message: 'A vendor email is pending. Reconcile it before importing this row.' }); continue }
    const detailsChanged = !!match && (match.description !== description || match.category !== item.category || match.modelNo !== item.modelNo || match.make !== make)
    const approvalPreview = existing && (existing.reqQtyPerMachine !== item.reqQtyPerMachine || existing.inStock !== item.inStock || detailsChanged)
      ? undefined : existing?.poSentAt || existing?.purchaseRoute === 'minor' && existing.receipts?.length ? existing.approvedBy : item.approvedBy ?? existing?.approvedBy
    prepared.push({ ...item, description, make, partNo, catalogId: match?.id ?? randomUUID(), lineId: existing?.id ?? randomUUID(), orderQty, action: existing ? 'update' : 'add', approvalPreview })
    if (!match) catalog.push({ id: prepared.at(-1)!.catalogId, modelCode, partNo, assemblyName: item.assemblyName, category: item.category, description, modelNo: item.modelNo, make, shortForm: item.shortForm, remarks: item.remarks })
  }
  return { rows: prepared.sort((a, b) => a.row - b.row), issues }
}

export function commitStdImport(state: WorkflowState, orderCode: string, rows: PreparedStdRow[], approvedAt = new Date().toISOString()): WorkflowState {
  const modelCode = modelCodeOf(orderCode)
  const catalog = [...state.stdCatalog ?? []], lines = [...state.stdLines ?? []]
  for (const row of rows) {
    const part: StdCatalogPart = { id: row.catalogId, modelCode, partNo: row.partNo, assemblyName: row.assemblyName, category: row.category, description: row.description, modelNo: row.modelNo, make: row.make, shortForm: row.shortForm, remarks: row.remarks }
    const ci = catalog.findIndex((item) => item.id === part.id)
    const oldPart = catalog[ci]
    const detailsChanged = !!oldPart && (oldPart.description !== part.description || oldPart.category !== part.category || oldPart.modelNo !== part.modelNo || oldPart.make !== part.make)
    if (detailsChanged) {
      if (lines.some((item) => item.catalogId === part.id && (item.poSentAt || item.purchaseRoute === 'minor' && item.receipts?.length))) throw new DomainError('conflict', 'A sent PO or Minor receipt locks the shared STD details.')
      for (let index = 0; index < lines.length; index++) {
        if (lines[index].catalogId !== part.id || lines[index].archivedAt) continue
        if ((state.stdDispatches ?? []).some((dispatch) => dispatchHasLine(dispatch, lines[index].id) && (dispatch.status === 'sending' || dispatch.status === 'uncertain'))) throw new DomainError('conflict', 'Settle pending STD vendor email before changing shared details.')
        lines[index] = { ...lines[index], revision: lines[index].revision + 1, approvedBy: undefined, approvedById: undefined, approvedAt: undefined, approvalSource: undefined, rfqSentTo: undefined, chosenVendorCode: undefined, quotes: undefined }
      }
    }
    if (ci < 0) catalog.push(part)
    else catalog[ci] = part
    const li = lines.findIndex((item) => item.id === row.lineId)
    const before = lines[li]
    if ((before?.poSentAt || before?.purchaseRoute === 'minor' && before.receipts?.length) && (before.inStock !== row.inStock || before.reqQtyPerMachine !== row.reqQtyPerMachine || before.orderQty !== row.orderQty)) throw new DomainError('conflict', 'A sent PO or Minor receipt locks its stock and quantity.')
    const changed = before && (before.inStock !== row.inStock || before.reqQtyPerMachine !== row.reqQtyPerMachine)
    const next: StdOrderLine = before ? { ...before, reqQtyPerMachine: row.reqQtyPerMachine, inStock: row.inStock, orderQty: row.orderQty, revision: before.revision + 1, archivedAt: undefined, archivedBy: undefined } : { id: row.lineId, catalogId: row.catalogId, orderCode, reqQtyPerMachine: row.reqQtyPerMachine, inStock: row.inStock, orderQty: row.orderQty, revision: 1 }
    if (changed) {
      delete next.approvedBy; delete next.approvedById; delete next.approvedAt; delete next.approvalSource
      delete next.rfqSentTo; delete next.chosenVendorCode; delete next.quotes
    }
    if (!changed && !detailsChanged && !before?.poSentAt && !(before?.purchaseRoute === 'minor' && before.receipts?.length) && row.approvedBy && (next.approvedBy !== row.approvedBy || !next.approvedAt)) {
      next.approvedBy = row.approvedBy
      next.approvedById = undefined
      next.approvedAt = approvedAt
      next.approvalSource = 'workbook'
    }
    if (li < 0) lines.push(next); else lines[li] = next
  }
  return { ...state, stdCatalog: catalog, stdLines: lines }
}
