/**
 * Reads a sheet's table as the person sees it, for the Download button: column titles, then rows of plain values.
 * Only what is rendered is read, so the current tab, filters, search, folded groups and visible columns all carry
 * over. Pages steer the reading with these attributes:
 * - `data-export="skip"` on a column title (or any element, or a whole row) leaves it out — Open/Action columns;
 * - `data-export-value` replaces an element's text — a drawing button exports its file name, not "View PDF";
 * - `data-export-columns="A|B"` on a title splits a merged column: each body cell holds elements with
 *   `data-export-part="A"`, also hidden ones, and a part that is missing is an empty cell;
 * - `data-export-picture` on a preview `<img>` puts that part picture (attachment id) in the cell.
 * Text from separate blocks of one cell (a name over its badge) is joined with " · ".
 */
export type ExportCell = string | number | { picture: string } | null
export type ExportRow = { group: string } | { cells: ExportCell[] }
export interface ExportTable { columns: string[]; rows: ExportRow[] }

interface Slot { cell: HTMLTableCellElement; origin: boolean }

/** Every grid position of a table section with the cell covering it, honouring row and column spans. */
function layout(rows: HTMLTableRowElement[]): Slot[][] {
  const grid: Slot[][] = rows.map(() => [])
  rows.forEach((row, r) => {
    let c = 0
    for (const cell of Array.from(row.cells)) {
      while (grid[r][c]) c++
      const rowSpan = cell.rowSpan > 0 ? cell.rowSpan : rows.length - r
      const colSpan = Math.max(1, cell.colSpan || 1)
      for (let i = 0; i < rowSpan && r + i < rows.length; i++) for (let j = 0; j < colSpan; j++) grid[r + i][c + j] = { cell, origin: i === 0 && j === 0 }
      c += colSpan
    }
  })
  return grid
}

const displayOf = (element: Element) => element.ownerDocument.defaultView?.getComputedStyle(element).display ?? ''
const flowsChildren = (display: string) => /(^|-)(flex|grid)$/.test(display)

function skipped(element: Element, display: string) {
  return element.getAttribute('data-export') === 'skip' || element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('hidden')
    || element.classList.contains('sr-only') || display === 'none'
}

/** The visible text of an element, one line per block, lines joined with " · ". */
export function readText(root: Element): string {
  let out = ''
  const visit = (node: Node, parentDisplay: string) => {
    if (node.nodeType === 3) { out += node.textContent ?? ''; return }
    if (node.nodeType !== 1) return
    const element = node as Element
    const display = displayOf(element)
    if (skipped(element, display)) return
    if (element.tagName === 'BR') { out += '\n'; return }
    // Block boxes, and every child of a flex or grid box, start on their own line.
    const block = (!!display && !display.startsWith('inline') && display !== 'contents') || flowsChildren(parentDisplay)
    // Sibling tags set apart by margins or gaps read as separate words, as they do on screen.
    out += block ? '\n' : ' '
    const value = element.getAttribute('data-export-value')
    if (value !== null) out += value
    else if (element.tagName === 'INPUT') { const input = element as HTMLInputElement; out += input.type === 'checkbox' || input.type === 'radio' ? (input.checked ? 'Yes' : '') : input.value }
    else if (element.tagName === 'TEXTAREA') out += (element as HTMLTextAreaElement).value
    else if (element.tagName === 'SELECT') out += (element as HTMLSelectElement).selectedOptions[0]?.textContent ?? ''
    else if (element.getAttribute('role') === 'img' && !element.textContent?.trim()) out += element.getAttribute('aria-label') ?? ''
    else element.childNodes.forEach((child) => visit(child, display))
    out += block ? '\n' : ' '
  }
  const display = displayOf(root)
  root.childNodes.forEach((child) => visit(child, display))
  return out.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line && line !== '·' && line !== '•').join(' · ')
}

/** Counts and money as numbers ("1,250", "₹ 4,500.50"); codes, phone numbers and dates stay text. */
export function exportValue(text: string): string | number | null {
  if (!text || text === '—' || text === '–' || text === '-') return null
  const plain = text.replace(/^₹\s?/, '')
  if (/^-?(0|[1-9]\d{0,2}(,\d{2,3})+|[1-9]\d{0,8})(\.\d+)?$/.test(plain)) return Number(plain.replace(/,/g, ''))
  return text
}

function cellValue(cell: Element): ExportCell {
  const picture = cell.querySelector('img[data-export-picture]')?.getAttribute('data-export-picture')
  if (picture) return { picture }
  return exportValue(readText(cell))
}

const rowShown = (row: HTMLTableRowElement) => !skipped(row, displayOf(row))

/** The table as shown: titled columns (skipped ones left out) and every rendered body row. */
export function readTable(table: HTMLTableElement): ExportTable {
  const headRows = table.tHead ? Array.from(table.tHead.rows).filter(rowShown) : []
  const bodyRows = [...Array.from(table.tBodies).flatMap((body) => Array.from(body.rows)), ...(table.tFoot ? Array.from(table.tFoot.rows) : [])].filter(rowShown)
  const head = layout(headRows)
  const body = layout(bodyRows)
  const width = Math.max(0, ...head.map((row) => row.length), ...(head.length ? [] : body.map((row) => row.length)))
  const kept: { at: number; part?: string }[] = []
  const columns: string[] = []
  for (let c = 0; c < width; c++) {
    const cells = [...new Set(head.map((row) => row[c]?.cell).filter((cell): cell is HTMLTableCellElement => !!cell))]
    if (cells.some((cell) => cell.getAttribute('data-export') === 'skip')) continue
    const parts = cells.map((cell) => cell.getAttribute('data-export-columns')).find(Boolean)?.split('|')
    if (parts) { for (const part of parts) { kept.push({ at: c, part }); columns.push(part) } continue }
    const labels = cells.map(readText).filter(Boolean)
    kept.push({ at: c })
    columns.push(labels.filter((label, index) => label !== labels[index - 1]).join(' · '))
  }
  const rows: ExportRow[] = []
  bodyRows.forEach((row, r) => {
    // An assembly or purchase-order heading: one cell across the table.
    if (row.cells.length === 1 && row.cells[0].colSpan > 1) {
      const group = row.cells[0].getAttribute('data-export-value') ?? readText(row.cells[0])
      if (group) rows.push({ group })
      return
    }
    const cells = kept.map(({ at, part }) => {
      const slot = body[r][at]
      if (!slot?.origin) return null
      if (!part) return cellValue(slot.cell)
      const element = slot.cell.querySelector(`[data-export-part="${part}"]`)
      return element ? cellValue(element) : null
    })
    if (cells.some((cell) => cell !== null)) rows.push({ cells })
  })
  return { columns, rows }
}
