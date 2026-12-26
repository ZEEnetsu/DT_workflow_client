import { createHash, randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { DomainError } from '../../../shared/domain/errors.js'
import { stdSplit } from './std-split.js'
import { dispatchHasLine } from './std-dispatch.js'
import { cleanLine } from '../../../shared/domain/input-rules.js'
import { modelCodeOf } from '../../../shared/domain/orders.js'
import type { StdCatalogPart, StdOrderLine, WorkflowState } from './state.js'

export const STD_HEADERS = ['ASSY NAME', 'REMARKS', 'MECH/ELEC/PNEU', 'PART NO.', 'LABEL NO.', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK'] as const
export const MAX_STD_WORKBOOK_BYTES = 5 * 1024 * 1024
export type StdField = 'assemblyName' | 'remarks' | 'category' | 'partNo' | 'shortForm' | 'description' | 'modelNo' | 'make' | 'reqQtyPerMachine' | 'inStock' | 'approvedBy'
/**
 * One problem in an uploaded STD tab. `column` is the column's title; `cell` (e.g. D57), `value` (what the cell holds),
 * `partNo` and `description` locate it. `sheet` problems concern the whole tab, `header` ones row 1.
 */
export interface StdImportIssue {
  row: number; column: string; message: string
  kind?: 'sheet' | 'header' | 'row'; field?: StdField; cell?: string; value?: string; expected?: string; partNo?: string; description?: string
}
/** Where each field sits in the uploaded tab, with the header text as written there. */
export type StdColumnMap = Partial<Record<StdField, { index: number; label: string }>>
export interface ParsedStdWorkbook { rows: StdImportRow[]; issues: StdImportIssue[]; sha256: string; columns: StdColumnMap; layout?: string }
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
const PARTS_LIST_HEADERS = ['PART NO', 'LABEL NO', 'DESCRIPTION', 'MODEL NO', 'REQ QTY', 'MAKE', 'INSTOCK QTY', 'ORDER QTY', 'ASSEMBLY NAME', 'CATEGORY', 'APPROVED BY', 'REMARKS'] as const
/** The ten fields both layouts carry, in BOP column order. */
const FIELDS = ['assemblyName', 'remarks', 'category', 'partNo', 'shortForm', 'description', 'modelNo', 'make', 'reqQtyPerMachine', 'inStock'] as const
const FIELD_LABELS: Record<StdField, string> = { assemblyName: 'ASSY NAME', remarks: 'REMARKS', category: 'MECH/ELEC/PNEU', partNo: 'PART NO.', shortForm: 'LABEL NO.', description: 'DESCRIPTION', modelNo: 'MODEL NO.', make: 'MAKE', reqQtyPerMachine: 'REQ QTY/MC', inStock: 'IN STOCK', approvedBy: 'APPROVED BY' }
/** `columns[i]` is the sheet column that holds FIELDS[i]. */
interface StdLayout { name: string; headers: readonly string[]; columns: readonly number[]; approval?: number }
const BOP_LAYOUT: StdLayout = { name: 'BOP columns', headers: STD_HEADERS, columns: FIELDS.map((_, column) => column) }
const LIST_LAYOUT: StdLayout = { name: 'Numbered list', headers: PARTS_LIST_HEADERS, columns: [8, 11, 9, 0, 1, 2, 3, 5, 4, 6], approval: 10 }
const headerFits = (layout: StdLayout, header: unknown[], column: number) => {
  const actual = headerKey(header[column])
  return actual === headerKey(layout.headers[column]) || (layout === BOP_LAYOUT && column === 4 && actual === 'SHORTFORM')
}
const fit = (layout: StdLayout, header: unknown[]) => layout.headers.filter((_, column) => headerFits(layout, header, column)).length
const count = (value: unknown) => typeof value === 'number' ? value : /^\d+$/.test(text(value)) ? Number(text(value)) : NaN
const letter = (column: number) => XLSX.utils.encode_col(column)
/** What a cell holds, short enough to quote in a problem list. */
const shown = (value: unknown) => {
  const found = typeof value === 'number' && !Number.isFinite(value) ? '' : text(value)
  return found.length > 40 ? `${found.slice(0, 39)}…` : found
}

/** Reads the worksheet tab named STD, in BOP columns or the Numbered list layout; purchasing output columns are ignored. */
export function parseStdWorkbook(buffer: Buffer, filename: string): ParsedStdWorkbook {
  if (!/\.xlsx$/i.test(filename) || !buffer.length || buffer.length > MAX_STD_WORKBOOK_BYTES || !buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw new DomainError('invalid', 'Choose an .xlsx workbook smaller than 5 MiB with a worksheet tab named STD.')
  let book: XLSX.WorkBook
  try { book = XLSX.read(buffer, { type: 'buffer', cellFormula: true }) }
  catch { throw new DomainError('invalid', 'Could not read the Excel workbook.') }
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const tab = book.SheetNames.find((name) => name.trim().toUpperCase() === 'STD')
  if (!tab) throw new DomainError('invalid', `No worksheet named STD. Rename the tab to STD and upload again. Tabs in this file: ${book.SheetNames.map((name) => `“${name}”`).join(', ') || 'none'}.`)
  const sheet = book.Sheets[tab]
  // Rows and columns count from A1 even when the sheet's used range starts lower, so cell names match Excel.
  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1')
  range.s = { r: 0, c: 0 }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true, blankrows: true, range })
  if (grid.length > 1001) throw new DomainError('invalid', 'The STD tab may contain at most 1,000 part rows.')
  const header = grid[0] ?? []
  const issues: StdImportIssue[] = []
  // The header row is checked against the layout it is closest to, and only the cells that differ are reported.
  const layout = fit(LIST_LAYOUT, header) > fit(BOP_LAYOUT, header) ? LIST_LAYOUT : BOP_LAYOUT
  if (fit(layout, header) < layout.headers.length) {
    const lower = grid.slice(1, 10).findIndex((cells) => [BOP_LAYOUT, LIST_LAYOUT].some((candidate) => fit(candidate, cells) === candidate.headers.length))
    if (lower >= 0) return { rows: [], issues: [{ kind: 'header', row: lower + 2, column: '', cell: `A${lower + 2}`, message: `The headers are in row ${lower + 2}. Delete the rows above them so the headers start in row 1.` }], sha256, columns: {}, layout: layout.name }
    layout.headers.forEach((expected, column) => {
      if (!headerFits(layout, header, column)) issues.push({ kind: 'header', row: 1, column: expected, cell: `${letter(column)}1`, value: shown(header[column]), expected, message: `Expected ${expected}` })
    })
  }
  const approvalColumns = layout.approval !== undefined ? [layout.approval] : header.flatMap((value, column) => column >= STD_HEADERS.length && headerKey(value) === 'APPROVEDBY' ? [column] : [])
  for (const column of approvalColumns.slice(1)) issues.push({ kind: 'header', row: 1, column: 'APPROVED BY', cell: `${letter(column)}1`, value: shown(header[column]), message: 'Keep only one APPROVED BY column' })
  const columns: StdColumnMap = Object.fromEntries(FIELDS.map((field, at) => [field, { index: layout.columns[at], label: text(header[layout.columns[at]]) || layout.headers[layout.columns[at]] }]))
  if (approvalColumns[0] !== undefined) columns.approvedBy = { index: approvalColumns[0], label: text(header[approvalColumns[0]]) || 'APPROVED BY' }
  if (issues.length) return { rows: [], issues, sha256, columns, layout: layout.name }
  const approvalColumn = approvalColumns[0]
  const rows: StdImportRow[] = []
  const firstRow = new Map<string, number>()
  for (let index = 1; index < grid.length; index++) {
    const cells = grid[index] ?? []
    const [assembly, remarks, category, number, shortForm, description, modelNo, make, required, stock] = layout.columns.map((column) => cells[column])
    const formula = (column: number) => sheet[`${letter(column)}${index + 1}`]?.f as string | undefined
    // A section heading has no actual item attributes. An incomplete item is reviewed, never silently dropped.
    const item = text(assembly) && text(description) || text(number) || text(remarks) || text(shortForm) || text(category) || text(modelNo) || text(make) || Number.isInteger(count(required)) || Number.isInteger(count(stock)) || layout.columns.some((column) => !!formula(column))
    if (!item) continue
    const row = index + 1
    const add = (field: StdField, message: string) => {
      const column = columns[field]!
      const typed = formula(column.index)
      issues.push({ kind: 'row', row, field, column: column.label, cell: `${letter(column.index)}${row}`, value: typed ? `=${typed}` : shown(cells[column.index]), message, partNo: text(number), description: text(description) })
    }
    FIELDS.forEach((field, at) => { if (formula(layout.columns[at])) add(field, 'Type a value, not a formula') })
    if (!text(assembly)) add('assemblyName', 'Required')
    if (!['MECH', 'ELEC', 'PNEU'].includes(text(category).toUpperCase())) add('category', 'Use MECH, ELEC or PNEU')
    if (!text(modelNo)) add('modelNo', 'Required')
    const reqQtyPerMachine = count(required), inStock = text(stock) ? count(stock) : 0
    if (!Number.isSafeInteger(reqQtyPerMachine) || reqQtyPerMachine < 0 || reqQtyPerMachine > 1_000_000) add('reqQtyPerMachine', text(required) ? 'Whole number, 0 or more' : 'Required')
    if (!Number.isSafeInteger(inStock) || inStock < 0 || inStock > 100_000_000) add('inStock', 'Whole number, 0 or more')
    const approvalCell = approvalColumn === undefined ? '' : cells[approvalColumn]
    const approvedBy = text(approvalCell)
    if (approvalColumn !== undefined && formula(approvalColumn)) add('approvedBy', 'Type a name, not a formula')
    else if (approvedBy && (typeof approvalCell !== 'string' || approvedBy.length > 250)) add('approvedBy', 'Type a name of up to 250 characters')
    const parsed: StdImportRow = { row, partNo: text(number), assemblyName: text(assembly), category: text(category).toUpperCase(), description: text(description), modelNo: text(modelNo), make: text(make), shortForm: String(shortForm ?? ''), remarks: String(remarks ?? ''), reqQtyPerMachine, inStock, ...(approvedBy ? { approvedBy } : {}), ...(layout === LIST_LAYOUT ? { preassignedPartNo: true } : {}) }
    const identity = key(parsed)
    const first = firstRow.get(identity)
    if (first) add('description', `Same item as row ${first}`)
    else firstRow.set(identity, row)
    rows.push(parsed)
  }
  if (!rows.length) issues.push({ kind: 'sheet', row: 2, column: '', message: 'The STD tab has no part rows.' })
  return { rows, issues, sha256, columns, layout: layout.name }
}

/** Fills in the cell, the value found and the row's part for issues raised after parsing, and orders every issue as it sits in the sheet. */
export function locateStdIssues(issues: StdImportIssue[], parsed: Pick<ParsedStdWorkbook, 'rows' | 'columns'>): StdImportIssue[] {
  const rows = new Map(parsed.rows.map((row) => [row.row, row]))
  const located = issues.map((issue): StdImportIssue => {
    if (issue.cell || !issue.field) return { ...issue, kind: issue.kind ?? 'row' }
    const row = rows.get(issue.row), column = parsed.columns[issue.field]
    return { ...issue, kind: 'row', column: column?.label ?? issue.column, ...(column ? { cell: `${letter(column.index)}${issue.row}` } : {}), value: row ? shown(row[issue.field]) : '', partNo: row?.partNo ?? '', description: row?.description ?? '' }
  })
  const rank = { sheet: 0, header: 1, row: 2 }
  const columnOf = (issue: StdImportIssue) => issue.cell ? XLSX.utils.decode_cell(issue.cell).c : Number.MAX_SAFE_INTEGER
  return located.sort((a, b) => rank[a.kind ?? 'row'] - rank[b.kind ?? 'row'] || a.row - b.row || columnOf(a) - columnOf(b))
}

/** Assigns new assembly/part codes in alphabetic order without renumbering existing MFG or STD items. */
export function prepareStdImport(state: WorkflowState, orderCode: string, input: StdImportRow[]) {
  const order = state.machines.find((item) => item.code === orderCode)
  if (!order) throw new DomainError('not_found', 'Machine order not found.')
  const modelCode = order.modelCode ?? modelCodeOf(order.code)
  const catalog = [...state.stdCatalog ?? []]
  const lines = state.stdLines ?? []
  const issues: StdImportIssue[] = []
  // A list numbered for another model fails on every row; say so once instead.
  const listed = new Set(input.filter((item) => item.preassignedPartNo && item.partNo).map((item) => item.partNo.split('-')[0]))
  const [otherModel] = listed
  if (listed.size === 1 && otherModel !== modelCode && /^\d{4}$/.test(otherModel)) {
    return { rows: [] as PreparedStdRow[], issues: [{ kind: 'sheet' as const, row: 1, column: '', message: `This list numbers parts for model ${otherModel}, but order ${orderCode} is model ${modelCode}. Choose a ${otherModel} order and upload it again.` }] }
  }
  const existingNumbers = new Set([...(state.designParts ?? []).filter((item) => item.modelCode === modelCode).map((item) => item.partNo), ...catalog.filter((item) => item.modelCode === modelCode).map((item) => item.partNo)])
  const taken = new Set(existingNumbers)
  const codes = new Map(catalog.filter((item) => item.modelCode === modelCode).map((item) => [item.assemblyName.toUpperCase(), Number(item.partNo.split('-')[1])]))
  // Which assembly holds each code, and the sheet row that claimed it, so a clash can name both.
  const owners = new Map<number, { name: string; row?: number }>(catalog.filter((item) => item.modelCode === modelCode).map((item) => [Number(item.partNo.split('-')[1]), { name: item.assemblyName }]))
  const flag = (item: StdImportRow, field: StdField, message: string) => issues.push({ row: item.row, field, column: FIELD_LABELS[field], message })
  const invalidNumbers = new Set<StdImportRow>()
  for (const item of input) {
    if (!item.preassignedPartNo || !item.partNo) continue
    // A row without an assembly name is already refused for it; checking its number against assemblies would only add noise.
    if (!item.assemblyName) { invalidNumbers.add(item); continue }
    const parts = item.partNo.match(/^(.+)-(\d{3})-(\d{3})$/)
    const assemblyCode = Number(parts?.[2]), sequence = Number(parts?.[3])
    const name = item.assemblyName.toUpperCase()
    const owner = owners.get(assemblyCode)
    let message = ''
    if (!parts || parts[1] !== modelCode || !assemblyCode || !sequence) message = `Use ${modelCode}-NNN-NNN`
    else if (existingNumbers.has(item.partNo) && !catalog.some((part) => part.modelCode === modelCode && part.partNo === item.partNo)) message = 'Already used by another part'
    else if (codes.has(name) && codes.get(name) !== assemblyCode) message = `${item.assemblyName} already uses ${pad(codes.get(name)!)}`
    else if (owner && owner.name.toUpperCase() !== name) message = `${pad(assemblyCode)} belongs to ${owner.name}${owner.row ? ` (row ${owner.row})` : ''}`
    if (message) { flag(item, 'partNo', message); invalidNumbers.add(item); continue }
    if (!owner) owners.set(assemblyCode, { name: item.assemblyName, row: item.row })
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
  const usedNumbers = new Map<string, number>()
  for (const item of sorted) {
    if (invalidNumbers.has(item)) continue
    const withoutMake = item.description && !item.make ? catalog.filter((part) => part.modelCode === modelCode && keyWithoutMake(part) === keyWithoutMake(item)) : []
    const withoutDescription = !item.description ? catalog.filter((part) => part.modelCode === modelCode && keyWithoutDescriptionAndMake(part) === keyWithoutDescriptionAndMake(item) && (!item.make || cleanLine(part.make).toLocaleUpperCase('en') === cleanLine(item.make).toLocaleUpperCase('en'))) : []
    if (!item.partNo && withoutMake.length > 1) { flag(item, 'make', 'Several saved parts match; fill Make or the part number'); continue }
    if (!item.partNo && withoutDescription.length > 1) { flag(item, 'description', 'Several saved parts match; fill Description or the part number'); continue }
    const match = item.partNo ? catalog.find((part) => part.modelCode === modelCode && part.partNo === item.partNo) : item.description ? item.make ? catalog.find((part) => part.modelCode === modelCode && catalogKey(part) === key(item)) : withoutMake[0] : withoutDescription[0]
    if (item.partNo && !match && !item.preassignedPartNo) { flag(item, 'partNo', 'Unknown part number; leave it blank for a new part'); continue }
    if (item.partNo && !match && !item.make && withoutMake.length > 1) { flag(item, 'make', 'Several saved parts match; fill Make or use a saved part number'); continue }
    if (item.partNo && !match && withoutDescription.length > 1) { flag(item, 'description', 'Several saved parts match; fill Description or use a saved part number'); continue }
    const sameItem = item.partNo && !match && item.preassignedPartNo ? item.description ? item.make ? catalog.find((part) => part.modelCode === modelCode && catalogKey(part) === key(item)) : withoutMake[0] : withoutDescription[0] : undefined
    if (sameItem) { flag(item, 'partNo', `This part is already saved as ${sameItem.partNo}`); continue }
    if (match && match.assemblyName.toUpperCase() !== item.assemblyName.toUpperCase()) { flag(item, 'assemblyName', `Saved under ${match.assemblyName}; a part cannot change assembly`); continue }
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
    if (usedNumbers.has(partNo)) { flag(item, 'partNo', `Same part number as row ${usedNumbers.get(partNo)}`); continue }
    usedNumbers.set(partNo, item.row)
    const existing = match && lines.find((line) => line.orderCode === orderCode && line.catalogId === match.id)
    const orderQty = Math.max(item.reqQtyPerMachine * (order.serials?.length ?? 1) - item.inStock, 0)
    // A part ordered in portions (partial ordering) keeps its quantities: its lines together cover the order.
    if (existing && stdSplit(lines, existing) && (existing.reqQtyPerMachine !== item.reqQtyPerMachine || existing.inStock !== item.inStock)) { flag(item, 'inStock', 'Locked: part of the quantity is already on order'); continue }
    const split = !!existing && stdSplit(lines, existing)
    if (!split && (existing?.poSentAt || existing?.purchaseRoute === 'minor' && existing.receipts?.length) && (existing.reqQtyPerMachine !== item.reqQtyPerMachine || existing.inStock !== item.inStock || existing.orderQty !== orderQty)) { flag(item, 'inStock', 'Locked: a PO was sent or a Minor receipt exists'); continue }
    if ((existing?.poSentAt || existing?.purchaseRoute === 'minor' && existing.receipts?.length) && (match?.description !== description || match?.category !== item.category || match?.modelNo !== item.modelNo || match?.make !== make)) { flag(item, 'description', 'Locked: a PO was sent or a Minor receipt exists'); continue }
    if (match && (match.description !== description || match.category !== item.category || match.modelNo !== item.modelNo || match.make !== make) && lines.some((line) => line.catalogId === match.id && (line.poSentAt || line.purchaseRoute === 'minor' && line.receipts?.length))) {
      flag(item, 'description', 'Locked: another order has a PO or Minor receipt for this part'); continue
    }
    if (existing && (state.stdDispatches ?? []).some((dispatch) => dispatchHasLine(dispatch, existing.id) && (dispatch.status === 'sending' || dispatch.status === 'uncertain'))) { flag(item, 'partNo', 'A vendor email is pending; settle it before importing this row'); continue }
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
    // A part ordered in portions keeps its lines' quantities; only its shared details above may change.
    if (before && stdSplit(lines, before)) {
      if (before.inStock !== row.inStock || before.reqQtyPerMachine !== row.reqQtyPerMachine) throw new DomainError('conflict', 'Part of the quantity is already on order, so its stock and quantity are locked.')
      lines[li] = { ...before, archivedAt: undefined, archivedBy: undefined }
      continue
    }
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
