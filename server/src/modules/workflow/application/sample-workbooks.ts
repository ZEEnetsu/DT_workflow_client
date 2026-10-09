import * as XLSX from 'xlsx'
import { HEADERS, PREVIEW_HEADER, type Kind } from './import-workbook.js'
import { samplePreview } from './sample-previews.js'
import { embedPictures } from './workbook-pictures.js'

export type CoreRow = [partNo: string, partName: string, assemblyName: string, priority: 'Urgent' | 'High' | 'Normal', quantity: number, material: string]
export type MfgRow = [...CoreRow, hardening: string, surfaceTreatment: string, drawnBy: string]

/** Download examples are independent of database state and never seed parts automatically. */
const samples: Record<string, { MFG: MfgRow[]; STD: CoreRow[] }> = {
  '5069': {
    MFG: [
      ['5069-001-001', 'Base frame plate', 'Main frame', 'Urgent', 2, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5069-001-002', 'Motor mounting plate', 'Main frame', 'Normal', 1, 'IS 2062 E250', '', '', 'Priya Nair'],
      ['5069-002-001', 'Guide rail support', 'Linear drive', 'High', 4, 'EN8', '45–50 HRC', '', 'Priya Nair'],
      ['5069-003-001', 'Punch mounting block', 'Press head', 'Urgent', 2, 'EN24', '52–56 HRC', 'Black oxide', 'Priya Nair'],
      ['5069-003-002', 'Tooling spacer', 'Press head', 'Normal', 8, 'EN31', '58–62 HRC', '', 'Priya Nair'],
    ],
    STD: [
      ['5069-001-004', 'Socket head bolt M8 × 25', 'Main frame', 'Normal', 24, 'Alloy steel'],
      ['5069-002-004', 'Deep groove bearing 6204', 'Linear drive', 'High', 4, 'Bearing steel'],
      ['5069-003-004', 'Pneumatic cylinder', 'Press head', 'Urgent', 2, 'Aluminium'],
    ],
  },
  '5070': {
    MFG: [
      ['5070-001-001', 'Drive motor mount', 'Main frame', 'High', 1, 'IS 2062 E250', '', '', 'Priya Nair'],
      ['5070-004-001', 'Guard panel', 'Safety enclosure', 'Normal', 2, 'CRCA', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5070-006-001', 'Indexing table plate', 'Indexing table', 'High', 1, 'EN8', '', '', 'Priya Nair'],
      ['5070-006-002', 'Cam follower bracket', 'Indexing table', 'Normal', 4, 'EN24', '', 'Black oxide', 'Priya Nair'],
    ],
    STD: [
      ['5070-001-002', 'Socket head bolt M10', 'Main frame', 'Normal', 16, 'Alloy steel'],
      ['5070-006-003', 'Indexing bearing', 'Indexing table', 'Normal', 2, 'Bearing steel'],
    ],
  },
}

/** Sample rows carry a picture in the Preview column, as a SolidWorks BOM export does. */
export function sampleWorkbook(machineCode: string, kind: Kind): Buffer | null {
  const rows = samples[machineCode]?.[kind]
  return rows ? buildSampleWorkbook(kind, rows) : null
}

/** Import-ready workbook for the given rows: the template headers plus a Preview picture per row. */
export function buildSampleWorkbook(kind: Kind, rows: CoreRow[] | MfgRow[]): Buffer {
  const [partNo, ...rest] = HEADERS[kind]
  const headers = [partNo, PREVIEW_HEADER, ...rest]
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows.map(([number, ...values]) => [number, '', ...values])])
  sheet['!cols'] = headers.map((header) => ({ wch: header === 'Part no.' ? 22 : header === PREVIEW_HEADER ? 14 : Math.max(18, header.length + 3) }))
  // 64 px rows fit the 76 × 57 px pictures with a small margin.
  sheet['!rows'] = [{ hpt: 20 }, ...rows.map(() => ({ hpt: 48 }))]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, kind)
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return embedPictures(buffer, rows.map((row, index) => ({ row: index + 1, col: 1, data: samplePreview(row[1]), width: 76, height: 57 })))
}
