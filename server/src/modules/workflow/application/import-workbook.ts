import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { DESIGN_TEXT, designIssues, partNoIssue, priorityIssue, priorityOf, quantityIssue, type DesignTextKey } from '../../../shared/domain/design-rules.js'
import { DomainError } from '../../../shared/domain/errors.js'
import { pictureIssue, pictureSize } from '../../../shared/domain/file-checks.js'
import { cleanLine, fileNameIssue, hasHidden } from '../../../shared/domain/input-rules.js'
import { modelCodeOf } from '../../../shared/domain/orders.js'
import type { PartRecord } from './state.js'
import { locatePictures, type WorkbookPackage } from './workbook-pictures.js'

export type Kind = 'MFG' | 'STD'
export const HEADERS = {
  MFG: ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material', 'Hardening', 'Surface treatment', 'Drawn by'],
  STD: ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material'],
} as const
/** Optional column holding each part's preview picture (the SolidWorks thumbnail). */
export const PREVIEW_HEADER = 'Preview'
/** Headings the preview column may carry; SolidWorks exports it as "Document preview". */
const PREVIEW_HEADERS = [PREVIEW_HEADER, 'Document preview']
/**
 * SolidWorks exports the part number and name in one "Part name" cell, separated by a space
 * ("5070-005-015 RIB-4"). Such a workbook has no Part no. column; the importer splits the cell and stores both
 * fields separately, exactly as from the two-column template.
 */
export const COMBINED_HEADER = 'Part name'
const PART_NUMBER = /^\d{4}-\d{3}-\d{3}$/
export const MAX_WORKBOOK_BYTES = 25 * 1024 * 1024
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024
export const MAX_WORKBOOK_ROWS = 20_000
/** Every file the parser cannot read (damaged, password-protected, or not a workbook at all) gets this answer. */
export const UNREADABLE_WORKBOOK = 'This file is not a readable Excel workbook (.xlsx).'

export interface ImportIssue { row: number; column: string; message: string }
export interface ImportedPicture { data: Buffer; mime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg'; sha256: string }
export interface ImportedRow { row: number; part: PartRecord; picture?: ImportedPicture }

// Pictures are not part of SheetJS's cell model, so the worker also returns the raw drawing and
// rich-data parts plus the media they point to; workbook-pictures.ts matches them to rows. Its own refusals
// exit with code 2 and a message for the person; anything else the parser throws exits with code 4.
const worker = String.raw`
const chunks=[]; let size=0;
const refuse=m=>{throw Object.assign(Error(m),{refusal:true})};
process.stdin.on('data',c=>{size+=c.length;if(size>${MAX_WORKBOOK_BYTES})process.exit(3);chunks.push(c)});
process.stdin.on('end',async()=>{
 try {
  const X=await import('xlsx'); const data=Buffer.concat(chunks);
  const wb=X.read(data,{type:'buffer',cellFormula:true,cellStyles:true,bookVBA:true,cellText:true,cellNF:true,bookFiles:true});
  if(wb.vbaraw)refuse('Macros are not allowed.');
  if(wb.SheetNames.length!==1)refuse('Use a workbook with exactly one sheet.');
  const ws=wb.Sheets[wb.SheetNames[0]]; const range=X.utils.decode_range(ws['!ref']||'A1');
  if(range.e.r>20000)refuse('Workbook exceeds 20,000 data rows.');
  if(range.e.c>31)refuse('Workbook exceeds 32 columns.');
  const rows=[];
  for(let r=0;r<=range.e.r;r++){
   const cells=[];
   for(let c=0;c<=range.e.c;c++){
    const cell=ws[X.utils.encode_cell({r,c})];
    cells.push(cell?{t:cell.t,v:cell.v??null,w:cell.w??null,f:cell.f??null}:null);
   }
   rows.push(cells);
  }
  const merges=(ws['!merges']||[]).map(m=>({s:m.s,e:m.e,ref:X.utils.encode_range(m)}));
  const hiddenRows=(ws['!rows']||[]).flatMap((row,r)=>row&&row.hidden?[r]:[]);
  const hiddenCols=(ws['!cols']||[]).flatMap((col,c)=>col&&col.hidden?[c]:[]);
  const keys=wb.keys||[]; const files=wb.files||{};
  const bytes=p=>{const f=files[p];return f&&f.content?Buffer.from(f.content):null};
  const sheetPath=keys.find(p=>/^xl\/worksheets\/[^/]+\.xml$/.test(p))||null;
  const parts={}; const media={}; const cells=[];
  for(const p of keys){
   if(/^xl\/(worksheets\/_rels\/[^/]+\.rels|drawings\/(_rels\/)?[^/]+\.(xml|rels)|richData\/(_rels\/)?[^/]+\.(xml|rels)|metadata\.xml)$/.test(p)){const b=bytes(p);if(b)parts[p]=b.toString('utf8')}
   else if(/^xl\/media\/[^/]+$/.test(p)){const b=bytes(p);if(b)media[p]=b.length>${MAX_PICTURE_BYTES}?null:b.toString('base64')}
  }
  if(sheetPath)for(const m of String(bytes(sheetPath)||'').matchAll(/<c\b[^>]*>/g)){
   const ref=/\sr="([A-Z]+\d+)"/.exec(m[0]); const vm=/\svm="(\d+)"/.exec(m[0]);
   if(ref&&vm){const at=X.utils.decode_cell(ref[1]);cells.push({r:at.r,c:at.c,vm:Number(vm[1])})}
  }
  process.stdout.write(JSON.stringify({sheet:wb.SheetNames[0],rows,merges,hiddenRows,hiddenCols,pictures:{sheetPath,parts,cells},media}));
 }catch(e){process.stderr.write(String(e?.message||e));process.exitCode=e&&e.refusal?2:4}
});`

interface RawCell { t: string; v: unknown; w: string | null; f: string | null }
interface RawWorkbook {
  sheet: string
  rows: (RawCell | null)[][]
  /** Merged ranges, zero-based, with their A1 reference. */
  merges: { s: { r: number; c: number }; e: { r: number; c: number }; ref: string }[]
  /** Zero-based rows and columns hidden in Excel. */
  hiddenRows: number[]
  hiddenCols: number[]
  pictures: WorkbookPackage
  /** Base64 media by path; null when the picture is over the size limit. */
  media: Record<string, string | null>
}

function parseIsolated(buffer: Buffer): Promise<RawWorkbook> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', worker], {
      cwd: fileURLToPath(new URL('../../../../', import.meta.url)), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      // The parser handles untrusted workbooks and must never inherit database or cloud credentials.
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
    })
    const stdout: Buffer[] = []; const stderr: Buffer[] = []
    let outputSize = 0
    const timer = setTimeout(() => child.kill(), 15_000)
    // Base64 pictures make the output about a third larger than the workbook itself.
    child.stdout.on('data', (chunk: Buffer) => { outputSize += chunk.length; if (outputSize > 96 * 1024 * 1024) child.kill(); else stdout.push(chunk) })
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      // Only the worker's own refusals reach the person as written; parser and system text never does.
      if (code === 2) return reject(new DomainError('invalid', Buffer.concat(stderr).toString('utf8').slice(0, 300)))
      if (code === 3) return reject(new DomainError('invalid', 'Workbook must be 1 byte to 25 MiB.'))
      if (code === 4) return reject(new DomainError('invalid', UNREADABLE_WORKBOOK))
      if (code !== 0) return reject(new DomainError('invalid', 'This workbook is too large or complex to read. Remove extra rows, columns or pictures, then upload it again.'))
      try { resolve(JSON.parse(Buffer.concat(stdout).toString('utf8')) as RawWorkbook) } catch { reject(new DomainError('invalid', UNREADABLE_WORKBOOK)) }
    })
    child.stdin.end(buffer)
  })
}

/** A cell's value as typed, without cleaning, so hidden characters can still be found. */
const raw = (cell: RawCell | null) => cell?.v === null || cell?.v === undefined ? '' : String(cell.v)
const blank = (cell: RawCell | null) => !raw(cell).trim()
const normalizeHeader = (value: string) => value.toLowerCase().replace(/[.\s_-]+/g, '')
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const columnLetter = (index: number): string => (index >= 26 ? columnLetter(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26))
const isZip = (buffer: Buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
const isOle = (buffer: Buffer) => buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))

/** Quantity is a whole number of pieces per machine, typed as a number or as digits in a text cell. */
function quantityOf(cell: RawCell | null): { quantity: number; issue?: string } {
  if (blank(cell)) return { quantity: 0, issue: 'Quantity is required.' }
  if (cell!.t === 'n' && typeof cell!.v === 'number') return { quantity: cell!.v, issue: quantityIssue(cell!.v) }
  const text = raw(cell)
  if (hasHidden(text)) return { quantity: Number.NaN, issue: 'Quantity contains hidden characters. Retype it.' }
  const digits = cleanLine(text)
  if (!/^\d+$/.test(digits)) return { quantity: Number.NaN, issue: 'Quantity must be a whole number.' }
  return { quantity: Number(digits), issue: quantityIssue(Number(digits)) }
}

/** Splits a SolidWorks "Part name" cell at its first space: the part number, then the part name. */
export function splitPartCell(text: string, modelCode: string): { partNo: string; partName: string; issue?: string } {
  if (hasHidden(text)) return { partNo: '', partName: '', issue: 'Part name contains hidden characters. Retype it.' }
  const clean = cleanLine(text)
  const space = clean.indexOf(' ')
  const partNo = space < 0 ? clean : clean.slice(0, space)
  const partName = space < 0 ? '' : clean.slice(space + 1)
  if (!PART_NUMBER.test(partNo)) return { partNo: '', partName: clean, issue: `Start the cell with the part number, then a space and the name: ${modelCode}-001-001 BASE PLATE.` }
  if (!partName) return { partNo, partName, issue: 'Add the part name after the part number.' }
  return { partNo, partName, issue: partNoIssue(partNo, modelCode) }
}

export async function parseWorkbook(buffer: Buffer, filename: string, kind: Kind, machineCode: string): Promise<{ rows: ImportedRow[]; issues: ImportIssue[]; sha256: string; partNoColumn: string }> {
  if (buffer.length > MAX_WORKBOOK_BYTES || !buffer.length) throw new DomainError('invalid', 'Workbook must be 1 byte to 25 MiB.')
  const nameIssue = fileNameIssue(filename, ['xlsx', 'xls'])
  if (nameIssue) throw new DomainError('invalid', nameIssue)
  // A password-protected .xlsx is an OLE container, and a renamed file has the other signature: neither reads.
  const suffix = filename.trim().split('.').pop()!.toLowerCase()
  if ((suffix === 'xlsx' && !isZip(buffer)) || (suffix === 'xls' && !isOle(buffer))) throw new DomainError('invalid', UNREADABLE_WORKBOOK)
  const book = await parseIsolated(buffer)
  const other = kind === 'MFG' ? 'STD' : 'MFG'
  if (book.sheet.toUpperCase() === other) throw new DomainError('invalid', `This is an ${other} list (its sheet is named ${other}). Open the ${other} list tab, then upload it there.`)
  if (book.sheet.toUpperCase() !== kind) throw new DomainError('invalid', `The only worksheet must be named ${kind}.`)
  const model = modelCodeOf(machineCode)
  const separate = HEADERS[kind] as readonly string[]
  const combined = [COMBINED_HEADER, ...separate.slice(2)]
  const header = (book.rows[0] ?? []).map((cell) => cleanLine(raw(cell)))
  // Exporters leave empty styled columns behind; a column with neither a heading nor values is not part of the list.
  const used = header.map((_, index) => index).filter((index) => header[index] || book.rows.some((cells) => !blank(cells[index] ?? null)))
  const unnamed = used.find((index) => !header[index])
  if (unnamed !== undefined) throw new DomainError('invalid', `Column ${columnLetter(unnamed)} has values but no heading. Give it a heading or delete it.`)
  // The Preview column may sit anywhere; the other columns keep the template order.
  const previewAt = used.find((index) => PREVIEW_HEADERS.some((name) => normalizeHeader(name) === normalizeHeader(header[index]))) ?? -1
  const columns = used.filter((index) => index !== previewAt)
  const matches = (names: readonly string[]) => columns.length === names.length && names.every((name, index) => normalizeHeader(header[columns[index]]) === normalizeHeader(name))
  const layout = matches(separate) ? 'separate' : matches(combined) ? 'combined' : null
  if (!layout) throw new DomainError('invalid', `Header row must be: ${separate.join(', ')}. A SolidWorks export may instead hold the part number and name in one ${COMBINED_HEADER} cell ("${model}-001-001 BASE PLATE"): ${combined.join(', ')}. A ${PREVIEW_HEADER} column for part pictures is optional.`)
  const labels = layout === 'separate' ? separate : combined
  const nameOf = (column: number) => column === previewAt ? PREVIEW_HEADER : labels[columns.indexOf(column)] ?? columnLetter(column)
  const issues: ImportIssue[] = []; const rows: ImportedRow[] = []; const seen = new Set<string>()
  // What Excel shows is what gets imported: merged cells hide values, hidden rows and columns hide whole entries.
  for (const merge of book.merges) issues.push({ row: merge.s.r + 1, column: nameOf(merge.s.c), message: `Merged cells (${merge.ref}) are not accepted. Unmerge them and fill each cell.` })
  const hiddenRows = new Set(book.hiddenRows)
  for (const column of book.hiddenCols) {
    if (book.rows.some((cells) => !blank(cells[column] ?? null))) issues.push({ row: 1, column: nameOf(column), message: 'This column is hidden in Excel. Unhide it and check its values, or delete it.' })
  }
  for (let index = 1; index < book.rows.length; index++) {
    const cells = columns.map((column) => book.rows[index][column] ?? null)
    if (cells.every(blank)) continue
    const row = index + 1
    const issue = (column: string, message: string) => issues.push({ row, column, message })
    if (hiddenRows.has(index)) issue(labels[0], 'This row is hidden in Excel. Unhide it and check its values, or delete it.')
    labels.forEach((column, at) => { if (cells[at]?.f) issue(column, 'Formulas are not accepted; enter a fixed value.') })
    const value = (column: string) => labels.includes(column) ? raw(cells[labels.indexOf(column)]) : ''
    // Every cell is checked as typed (hidden characters, length) and stored cleaned.
    const split = layout === 'combined' ? splitPartCell(value(COMBINED_HEADER), model) : undefined
    const partNo = split ? split.partNo : cleanLine(value('Part no.'))
    const partNoProblem = split ? split.issue : partNoIssue(value('Part no.'), model) ?? (cells[0]?.t !== 's' && cells[0]?.t !== 'str' ? 'Part number must be stored as text to preserve leading zeros.' : undefined)
    if (partNoProblem) issue(labels[0], partNoProblem)
    else if (seen.has(partNo)) issue(labels[0], 'Duplicate part number in workbook.')
    seen.add(partNo)
    const texts = Object.fromEntries(DESIGN_TEXT.map((field) => [field.key, value(field.label)])) as Record<DesignTextKey, string>
    if (split) texts.partName = split.partName
    const { quantity, issue: quantityProblem } = quantityOf(cells[labels.indexOf('Quantity')])
    for (const found of designIssues({ kind, partNo, priority: value('Priority'), quantity, ...texts }, model, DESIGN_TEXT.map((field) => field.key))) {
      // A combined cell already refused gets no second message about the name it holds.
      if (split?.issue && found.key === 'partName') continue
      issue(DESIGN_TEXT.find((field) => field.key === found.key)!.label, found.message)
    }
    const priorityText = value('Priority')
    const priorityProblem = !priorityText.trim() ? 'Priority is required.' : hasHidden(priorityText) ? 'Priority contains hidden characters. Retype it.' : priorityIssue(priorityText)
    if (priorityProblem) issue('Priority', priorityProblem)
    if (quantityProblem) issue('Quantity', quantityProblem)
    const part: PartRecord = {
      id: '', machineCode, kind, partNo, partName: cleanLine(texts.partName), assemblyName: cleanLine(texts.assemblyName),
      priority: priorityOf(priorityText) ?? cleanLine(priorityText) as PartRecord['priority'], quantity, material: cleanLine(texts.material),
      hardening: cleanLine(texts.hardening), surfaceTreatment: cleanLine(texts.surfaceTreatment), drawnBy: cleanLine(texts.drawnBy),
      ppc: { route: 'Unassigned' }, revision: 0,
    }
    rows.push({ row, part })
  }
  if (!rows.length) issues.push({ row: 2, column: labels[0], message: 'Workbook contains no parts.' })
  // A workbook made for another model fails on every row; say so once instead.
  const models = new Set(rows.map(({ part }) => PART_NUMBER.exec(part.partNo)?.[0].slice(0, 4)))
  const [listed] = models
  if (models.size === 1 && listed && listed !== model) throw new DomainError('invalid', `This workbook lists parts for model ${listed}, but model ${model} is selected. Choose model ${listed} in the picker, then upload it again.`)
  issues.push(...attachPictures(book, rows))
  return { rows, issues, sha256: sha256(buffer), partNoColumn: labels[0] }
}

/** Gives each part row the picture anchored in it; a row without one keeps its current preview. */
function attachPictures(book: RawWorkbook, rows: ImportedRow[]): ImportIssue[] {
  const issues: ImportIssue[] = []
  const byRow = new Map(rows.map((item) => [item.row, item]))
  const used = new Set<number>()
  const issue = (row: number, message: string) => issues.push({ row, column: PREVIEW_HEADER, message })
  for (const picture of locatePictures(book.pictures)) {
    const row = picture.row + 1
    const target = byRow.get(row)
    if (!target) { issue(row, 'Picture is not on a part row. Place it in the Preview cell of its part.'); continue }
    if (used.has(row)) { issue(row, 'Row has more than one picture. Keep one preview per part.'); continue }
    used.add(row)
    const encoded = book.media[picture.media]
    if (encoded === null) { issue(row, 'Preview picture is larger than 5 MiB.'); continue }
    if (encoded === undefined) { issue(row, 'Preview picture data is missing from the workbook.'); continue }
    const data = Buffer.from(encoded, 'base64')
    const size = pictureSize(data)
    if (!size) { issue(row, `Preview must be a PNG or JPEG picture; ${picture.media.split('/').pop()} is another format.`); continue }
    const problem = pictureIssue(data)
    if (problem) { issue(row, problem); continue }
    target.picture = { data, ...(size.format === 'PNG' ? { mime: 'image/png', ext: 'png' } as const : { mime: 'image/jpeg', ext: 'jpg' } as const), sha256: sha256(data) }
  }
  return issues
}
