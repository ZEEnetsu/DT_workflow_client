import * as XLSX from 'xlsx'
import { pictureSize } from '../../../shared/domain/file-checks.js'
import { embedPictures, type EmbeddedPicture } from './workbook-pictures.js'

/**
 * A sheet as the person sees it on screen, read from the page's table by the client: column titles, then rows of
 * plain values. A row is a group heading (an assembly or purchase order) or part of the sheet; a cell is text,
 * a number, or a part's preview picture by its attachment id.
 */
export type ExportCell = string | number | { picture: string } | null
export type ExportRow = { group: string } | { cells: ExportCell[] }
export interface SheetExport { name: string; columns: string[]; rows: ExportRow[] }

export const EXPORT_LIMITS = { columns: 64, rows: 20_000, cellText: 2_000, pictures: 3_000 } as const

/** Pictures fit this box (px) inside a 48 pt row, as in the sample workbooks. */
const BOX = { width: 72, height: 54 }
const PICTURE_ROW_PT = 48

const sheetNameOf = (name: string) => name.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || 'Sheet'
const longestLine = (text: string) => Math.max(0, ...text.split('\n').map((line) => line.length))

/** The ids of every picture the sheet shows, once each. */
export const pictureIds = (sheet: SheetExport) => [...new Set(sheet.rows.flatMap((row) => 'cells' in row ? row.cells.flatMap((cell) => cell && typeof cell === 'object' ? [cell.picture] : []) : []))]

/**
 * The .xlsx for a downloaded sheet: titles in row 1 with Excel's filter buttons, group headings merged across the
 * table, numbers as numbers, every other value as plain text (never a formula), and previews in their cells.
 * `pictures` holds the bytes of the previews the account may see; a picture missing from it leaves its cell blank.
 */
export function buildSheetWorkbook(sheet: SheetExport, pictures: ReadonlyMap<string, Buffer>): Buffer {
  const width = Math.max(1, sheet.columns.length)
  const sheetCells: XLSX.WorkSheet = {}
  const merges: XLSX.Range[] = []
  const placed: { row: number; col: number; id: string }[] = []
  const widths = Array.from({ length: width }, (_, col) => longestLine(sheet.columns[col] ?? ''))
  const put = (row: number, col: number, cell: XLSX.CellObject) => { sheetCells[XLSX.utils.encode_cell({ r: row, c: col })] = cell }
  sheet.columns.forEach((title, col) => put(0, col, { t: 's', v: title }))
  sheet.rows.forEach((item, index) => {
    const row = index + 1
    if ('group' in item) {
      put(row, 0, { t: 's', v: item.group })
      if (width > 1) merges.push({ s: { r: row, c: 0 }, e: { r: row, c: width - 1 } })
      return
    }
    item.cells.slice(0, width).forEach((cell, col) => {
      if (cell === null || cell === '') return
      if (typeof cell === 'number') { put(row, col, { t: 'n', v: cell }); widths[col] = Math.max(widths[col], String(cell).length); return }
      if (typeof cell === 'object') { placed.push({ row, col, id: cell.picture }); return }
      put(row, col, { t: 's', v: cell })
      widths[col] = Math.max(widths[col], longestLine(cell))
    })
  })
  const range = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: sheet.rows.length, c: width - 1 } })
  sheetCells['!ref'] = range
  sheetCells['!autofilter'] = { ref: range }
  if (merges.length) sheetCells['!merges'] = merges

  const embedded: EmbeddedPicture[] = placed.flatMap(({ row, col, id }) => {
    const data = pictures.get(id)
    const size = data && pictureSize(data)
    if (!data || !size) return []
    const scale = Math.min(BOX.width / size.width, BOX.height / size.height, 1)
    return [{ row, col, data, width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }]
  })
  const pictureCols = new Set(embedded.map((picture) => picture.col))
  sheetCells['!cols'] = widths.map((chars, col) => ({ wch: pictureCols.has(col) ? Math.max(12, chars + 2) : Math.min(60, Math.max(8, chars + 2)) }))
  const pictureRows = new Set(embedded.map((picture) => picture.row))
  if (pictureRows.size) sheetCells['!rows'] = Array.from({ length: sheet.rows.length + 1 }, (_, row) => pictureRows.has(row) ? { hpt: PICTURE_ROW_PT } : {})

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheetCells, sheetNameOf(sheet.name))
  workbook.Props = { Title: sheet.name }
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer
  return embedPictures(buffer, embedded)
}
