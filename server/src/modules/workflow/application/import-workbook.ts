import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { DomainError } from '../../../shared/domain/errors.js'
import { modelCodeOf, partNumberPattern } from '../../../shared/domain/orders.js'
import type { PartRecord } from './state.js'
import { imageType, locatePictures, type WorkbookPackage } from './workbook-pictures.js'

export type Kind = 'MFG' | 'STD'
export const HEADERS = {
  MFG: ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material', 'Hardening', 'Surface treatment', 'Drawn by'],
  STD: ['Part no.', 'Part name', 'Assembly name', 'Priority', 'Quantity', 'Material'],
} as const
/** Optional column holding each part's preview picture (the SolidWorks thumbnail). */
export const PREVIEW_HEADER = 'Preview'
export const MAX_WORKBOOK_BYTES = 25 * 1024 * 1024
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024
export const MAX_WORKBOOK_ROWS = 20_000

export interface ImportIssue { row: number; column: string; message: string }
export interface ImportedPicture { data: Buffer; mime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg'; sha256: string }
export interface ImportedRow { row: number; part: PartRecord; picture?: ImportedPicture }

// Pictures are not part of SheetJS's cell model, so the worker also returns the raw drawing and
// rich-data parts plus the media they point to; workbook-pictures.ts matches them to rows.
const worker = String.raw`
const chunks=[]; let size=0;
process.stdin.on('data',c=>{size+=c.length;if(size>${MAX_WORKBOOK_BYTES})process.exit(3);chunks.push(c)});
process.stdin.on('end',async()=>{
 try {
  const X=await import('xlsx'); const data=Buffer.concat(chunks);
  const wb=X.read(data,{type:'buffer',cellFormula:true,bookVBA:true,cellText:true,cellNF:true,bookFiles:true});
  if(wb.vbaraw)throw Error('Macros are not allowed.');
  if(wb.SheetNames.length!==1)throw Error('Use a workbook with exactly one sheet.');
  const ws=wb.Sheets[wb.SheetNames[0]]; const range=X.utils.decode_range(ws['!ref']||'A1');
  if(range.e.r>20000)throw Error('Workbook exceeds 20,000 data rows.');
  if(range.e.c>31)throw Error('Workbook exceeds 32 columns.');
  const rows=[];
  for(let r=0;r<=range.e.r;r++){
   const cells=[];
   for(let c=0;c<=range.e.c;c++){
    const cell=ws[X.utils.encode_cell({r,c})];
    cells.push(cell?{t:cell.t,v:cell.v??null,w:cell.w??null,f:cell.f??null}:null);
   }
   rows.push(cells);
  }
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
  process.stdout.write(JSON.stringify({sheet:wb.SheetNames[0],rows,pictures:{sheetPath,parts,cells},media}));
 }catch(e){process.stderr.write(String(e?.message||e));process.exitCode=2}
});`

interface RawCell { t: string; v: unknown; w: string | null; f: string | null }
interface RawWorkbook {
  sheet: string
  rows: (RawCell | null)[][]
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
      if (code !== 0) return reject(new DomainError('invalid', Buffer.concat(stderr).toString('utf8').slice(0, 300) || 'Workbook parsing failed or exceeded resource limits.'))
      try { resolve(JSON.parse(Buffer.concat(stdout).toString('utf8')) as RawWorkbook) } catch { reject(new DomainError('invalid', 'Workbook parser returned invalid data.')) }
    })
    child.stdin.end(buffer)
  })
}

const clean = (cell: RawCell | null) => cell?.v === null || cell?.v === undefined ? '' : String(cell.v).trim()
const normalizeHeader = (value: string) => value.toLowerCase().replace(/[.\s_-]+/g, '')
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

export async function parseWorkbook(buffer: Buffer, filename: string, kind: Kind, machineCode: string): Promise<{ rows: ImportedRow[]; issues: ImportIssue[]; sha256: string }> {
  if (buffer.length > MAX_WORKBOOK_BYTES || !buffer.length) throw new DomainError('invalid', 'Workbook must be 1 byte to 25 MiB.')
  const suffix = filename.toLowerCase().match(/\.(xlsx|xls)$/)?.[1]
  if (!suffix || /[\\/:\0]/.test(filename)) throw new DomainError('invalid', 'Only .xlsx and .xls filenames are allowed.')
  const isZip = buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
  const isOle = buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  if ((suffix === 'xlsx' && !isZip) || (suffix === 'xls' && !isOle)) throw new DomainError('invalid', 'Workbook content does not match its extension.')
  const book = await parseIsolated(buffer)
  const other = kind === 'MFG' ? 'STD' : 'MFG'
  if (book.sheet.toUpperCase() === other) throw new DomainError('invalid', `This is an ${other} list (its sheet is named ${other}). Open the ${other} list tab, then upload it there.`)
  if (book.sheet.toUpperCase() !== kind) throw new DomainError('invalid', `The only worksheet must be named ${kind}.`)
  const expected = HEADERS[kind]
  const header = (book.rows[0] ?? []).map(clean)
  // The Preview column may sit anywhere; the other columns keep the template order.
  const previewAt = header.findIndex((name) => normalizeHeader(name) === normalizeHeader(PREVIEW_HEADER))
  const columns = header.map((_, index) => index).filter((index) => index !== previewAt)
  if (columns.length !== expected.length || expected.some((name, index) => normalizeHeader(header[columns[index]]) !== normalizeHeader(name))) throw new DomainError('invalid', `Header row must be: ${expected.join(', ')}. A ${PREVIEW_HEADER} column for part pictures is optional.`)
  const issues: ImportIssue[] = []; const rows: ImportedRow[] = []; const seen = new Set<string>()
  const model = modelCodeOf(machineCode)
  for (let index = 1; index < book.rows.length; index++) {
    const cells = columns.map((column) => book.rows[index][column] ?? null)
    if (cells.every((cell) => !clean(cell))) continue
    const row = index + 1
    expected.forEach((column, at) => { if (cells[at]?.f) issues.push({ row, column, message: 'Formulas are not accepted; enter a fixed value.' }) })
    const values = expected.map((_, at) => clean(cells[at]))
    values.slice(0, 6).forEach((value, at) => { if (!value) issues.push({ row, column: expected[at], message: 'Required value is blank.' }) })
    if (cells[0]?.t !== 's' && cells[0]?.t !== 'str') issues.push({ row, column: expected[0], message: 'Part number must be stored as text to preserve leading zeros.' })
    if (!partNumberPattern(machineCode).test(values[0])) issues.push({ row, column: expected[0], message: /^\d{4}-\d{3}-\d{3}$/.test(values[0]) ? `Part number must start with ${model}, the selected model.` : `Use the ${model}-001-001 format (model–assembly–part).` })
    if (seen.has(values[0])) issues.push({ row, column: expected[0], message: 'Duplicate part number in workbook.' })
    seen.add(values[0])
    if (!['Urgent', 'High', 'Normal'].includes(values[3])) issues.push({ row, column: expected[3], message: 'Use Urgent, High, or Normal.' })
    const quantity = Number(values[4])
    if (!Number.isInteger(quantity) || quantity < 1) issues.push({ row, column: expected[4], message: 'Enter a positive whole number.' })
    const part: PartRecord = {
      id: '', machineCode, kind, partNo: values[0], partName: values[1], assemblyName: values[2],
      priority: values[3] as PartRecord['priority'], quantity, material: values[5],
      hardening: kind === 'MFG' ? values[6] : '', surfaceTreatment: kind === 'MFG' ? values[7] : '', drawnBy: kind === 'MFG' ? values[8] : '',
      ppc: { route: 'Unassigned' }, revision: 0,
    }
    rows.push({ row, part })
  }
  if (!rows.length) issues.push({ row: 2, column: 'Part no.', message: 'Workbook contains no parts.' })
  // A workbook made for another model fails on every row; say so once instead.
  const models = new Set(rows.map(({ part }) => /^(\d{4})-\d{3}-\d{3}$/.exec(part.partNo)?.[1]))
  const [listed] = models
  if (models.size === 1 && listed && listed !== model) throw new DomainError('invalid', `This workbook lists parts for model ${listed}, but model ${model} is selected. Choose model ${listed} in the picker, then upload it again.`)
  issues.push(...attachPictures(book, rows))
  return { rows, issues, sha256: sha256(buffer) }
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
    const type = imageType(data)
    if (!type) { issue(row, `Preview must be a PNG or JPEG picture; ${picture.media.split('/').pop()} is another format.`); continue }
    target.picture = { data, ...type, sha256: sha256(data) }
  }
  return issues
}
