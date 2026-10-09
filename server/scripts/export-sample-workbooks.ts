/**
 * pnpm samples:export
 * Writes import-ready MFG and STD sample workbooks for five machines to client/public, then
 * re-reads each one with the real importer so a file that would be rejected is never written.
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseWorkbook, type Kind } from '../src/modules/workflow/application/import-workbook.js'
import { buildSampleWorkbook, type CoreRow, type MfgRow } from '../src/modules/workflow/application/sample-workbooks.js'

// Each machine has 10 MFG + 5 STD parts. Part numbers are unique across both lists, and an
// assembly number always carries the same assembly name. 5069 and 5070 extend the download samples.
const machines: { code: string; name: string; MFG: MfgRow[]; STD: CoreRow[] }[] = [
  {
    code: '5069', name: 'Bolt Press Machine',
    MFG: [
      ['5069-001-001', 'Base frame plate', 'Main frame', 'Urgent', 2, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5069-001-002', 'Motor mounting plate', 'Main frame', 'Normal', 1, 'IS 2062 E250', '', '', 'Priya Nair'],
      ['5069-001-003', 'Inspection cover', 'Main frame', 'Normal', 2, 'CRCA', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5069-002-001', 'Guide rail support', 'Linear drive', 'High', 4, 'EN8', '45–50 HRC', '', 'Priya Nair'],
      ['5069-002-002', 'Bearing housing', 'Linear drive', 'High', 2, 'Aluminium 6061', '', 'Hard anodised', 'Priya Nair'],
      ['5069-002-003', 'Slide block', 'Linear drive', 'High', 4, 'EN24', '48–52 HRC', '', 'Priya Nair'],
      ['5069-003-001', 'Punch mounting block', 'Press head', 'Urgent', 2, 'EN24', '52–56 HRC', 'Black oxide', 'Priya Nair'],
      ['5069-003-002', 'Tooling spacer', 'Press head', 'Normal', 8, 'EN31', '58–62 HRC', '', 'Priya Nair'],
      ['5069-003-003', 'Pneumatic manifold bracket', 'Press head', 'High', 2, 'Aluminium 6061', '', 'Clear anodised', 'Priya Nair'],
      ['5069-004-001', 'Guard bracket', 'Safety enclosure', 'Normal', 6, 'CRCA', '', 'Zinc plated', 'Priya Nair'],
    ],
    STD: [
      ['5069-001-004', 'Socket head bolt M8 × 25', 'Main frame', 'Normal', 24, 'Alloy steel'],
      ['5069-002-004', 'Deep groove bearing 6204', 'Linear drive', 'High', 4, 'Bearing steel'],
      ['5069-003-004', 'Pneumatic cylinder', 'Press head', 'Urgent', 2, 'Aluminium'],
      ['5069-004-002', 'Safety door switch', 'Safety enclosure', 'High', 2, 'Polyamide'],
      ['5069-005-001', 'Inductive proximity sensor M12', 'Electrical enclosure', 'Normal', 4, 'Nickel-plated brass'],
    ],
  },
  {
    code: '5070', name: 'Rotary Indexing Station',
    MFG: [
      ['5070-001-001', 'Drive motor mount', 'Main frame', 'High', 1, 'IS 2062 E250', '', '', 'Priya Nair'],
      ['5070-001-003', 'Machine base plate', 'Main frame', 'Urgent', 1, 'IS 2062 E250', '', 'Powder coat RAL 5015', 'Priya Nair'],
      ['5070-004-001', 'Guard panel', 'Safety enclosure', 'Normal', 2, 'CRCA', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5070-004-002', 'Guard support post', 'Safety enclosure', 'Normal', 4, 'MS square tube', '', 'Powder coat RAL 7035', 'Priya Nair'],
      ['5070-006-001', 'Indexing table plate', 'Indexing table', 'High', 1, 'EN8', '', '', 'Priya Nair'],
      ['5070-006-002', 'Cam follower bracket', 'Indexing table', 'Normal', 4, 'EN24', '', 'Black oxide', 'Priya Nair'],
      ['5070-007-001', 'Fixture locating block', 'Fixture', 'Urgent', 8, 'EN31', '58–62 HRC', '', 'Priya Nair'],
      ['5070-007-002', 'Fixture base plate', 'Fixture', 'High', 8, 'Aluminium 6061', '', 'Hard anodised', 'Priya Nair'],
      ['5070-007-003', 'Locating pin spacer', 'Fixture', 'High', 16, 'EN31', '58–62 HRC', 'Black oxide', 'Priya Nair'],
      ['5070-008-001', 'Gearbox mounting bracket', 'Drive unit', 'High', 1, 'EN8', '', 'Black oxide', 'Priya Nair'],
    ],
    STD: [
      ['5070-001-002', 'Socket head bolt M10', 'Main frame', 'Normal', 16, 'Alloy steel'],
      ['5070-004-003', 'Safety light curtain', 'Safety enclosure', 'High', 1, 'Aluminium'],
      ['5070-006-003', 'Indexing bearing', 'Indexing table', 'Normal', 2, 'Bearing steel'],
      ['5070-007-004', 'Pneumatic clamp cylinder', 'Fixture', 'Urgent', 8, 'Aluminium'],
      ['5070-008-002', 'Servo motor 750 W', 'Drive unit', 'Urgent', 1, 'Aluminium housing'],
    ],
  },
  {
    code: '5071', name: 'Hydraulic Riveting Press',
    MFG: [
      ['5071-001-001', 'C-frame side plate', 'Main frame', 'Urgent', 2, 'IS 2062 E350', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5071-001-002', 'Frame support rib', 'Main frame', 'Normal', 4, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5071-002-001', 'Power pack mounting bracket', 'Hydraulic unit', 'High', 1, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5071-002-002', 'Manifold block', 'Hydraulic unit', 'High', 1, 'Aluminium 6082', '', 'Hard anodised', 'Arjun Rao'],
      ['5071-003-001', 'Rivet punch holder block', 'Riveting head', 'Urgent', 2, 'EN24', '50–54 HRC', 'Black oxide', 'Arjun Rao'],
      ['5071-003-002', 'Riveting die spacer', 'Riveting head', 'Urgent', 4, 'D2 tool steel', '58–60 HRC', '', 'Arjun Rao'],
      ['5071-003-003', 'Ram guide rail', 'Riveting head', 'High', 2, 'EN8', '45–50 HRC', 'Hard chrome', 'Arjun Rao'],
      ['5071-004-001', 'Bed plate', 'Work table', 'High', 1, 'EN8', '', '', 'Arjun Rao'],
      ['5071-004-002', 'Component nest block', 'Work table', 'Normal', 4, 'Nylon 66', '', '', 'Arjun Rao'],
      ['5071-005-001', 'Rear guard panel', 'Safety enclosure', 'Normal', 2, 'CRCA', '', 'Powder coat RAL 2004', 'Arjun Rao'],
    ],
    STD: [
      ['5071-001-003', 'Hex bolt M16 × 60', 'Main frame', 'Normal', 16, 'Alloy steel 8.8'],
      ['5071-002-003', 'Hydraulic cylinder 63 bore', 'Hydraulic unit', 'Urgent', 1, 'Steel'],
      ['5071-002-004', 'Pressure relief valve', 'Hydraulic unit', 'High', 1, 'Steel'],
      ['5071-003-004', 'Linear guide bearing', 'Riveting head', 'High', 4, 'Bearing steel'],
      ['5071-005-002', 'Two-hand safety switch', 'Safety enclosure', 'Urgent', 1, 'Polycarbonate'],
    ],
  },
  {
    code: '5072', name: 'Conveyor Transfer Line',
    MFG: [
      ['5072-001-001', 'Conveyor side plate', 'Conveyor frame', 'High', 4, 'Aluminium 6063', '', 'Clear anodised', 'Kavya Iyer'],
      ['5072-001-002', 'Leg support', 'Conveyor frame', 'Normal', 6, 'MS square tube', '', 'Powder coat RAL 7035', 'Kavya Iyer'],
      ['5072-001-003', 'Cross member plate', 'Conveyor frame', 'Normal', 6, 'IS 2062 E250', '', 'Zinc plated', 'Kavya Iyer'],
      ['5072-002-001', 'Drive shaft spacer', 'Drive unit', 'High', 2, 'EN8', '', '', 'Kavya Iyer'],
      ['5072-002-002', 'Motor mounting bracket', 'Drive unit', 'High', 1, 'IS 2062 E250', '', 'Black oxide', 'Kavya Iyer'],
      ['5072-002-003', 'Tensioner block', 'Drive unit', 'Normal', 2, 'EN8', '', 'Zinc plated', 'Kavya Iyer'],
      ['5072-003-001', 'Stopper mounting bracket', 'Pallet stopper', 'Urgent', 4, 'Aluminium 6061', '', 'Hard anodised', 'Kavya Iyer'],
      ['5072-003-002', 'Stopper wear block', 'Pallet stopper', 'Urgent', 4, 'EN31', '58–62 HRC', '', 'Kavya Iyer'],
      ['5072-004-001', 'Side guide rail', 'Side guide', 'Normal', 8, 'UHMW-PE', '', '', 'Kavya Iyer'],
      ['5072-004-002', 'Guide rail support', 'Side guide', 'Normal', 16, 'SS 304', '', '', 'Kavya Iyer'],
    ],
    STD: [
      ['5072-001-004', 'Button head bolt M6 × 12', 'Conveyor frame', 'Normal', 120, 'Stainless steel A2'],
      ['5072-002-004', 'Geared motor 0.37 kW', 'Drive unit', 'Urgent', 1, 'Cast iron'],
      ['5072-002-005', 'Flange bearing UCF 205', 'Drive unit', 'High', 4, 'Cast iron'],
      ['5072-003-003', 'Stopper cylinder 32 × 20', 'Pallet stopper', 'Urgent', 4, 'Aluminium'],
      ['5072-005-001', 'Photoelectric sensor', 'Electrical enclosure', 'High', 6, 'ABS'],
    ],
  },
  {
    code: '5073', name: 'Leak Test Station',
    MFG: [
      ['5073-001-001', 'Machine base plate', 'Main frame', 'High', 1, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5073-001-002', 'Column support', 'Main frame', 'Normal', 2, 'IS 2062 E250', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5073-002-001', 'Fixture base plate', 'Test fixture', 'Urgent', 2, 'Aluminium 6061', '', 'Hard anodised', 'Arjun Rao'],
      ['5073-002-002', 'Locating block', 'Test fixture', 'Urgent', 4, 'EN31', '58–62 HRC', '', 'Arjun Rao'],
      ['5073-002-003', 'Clamp mounting bracket', 'Test fixture', 'High', 4, 'Aluminium 6061', '', 'Clear anodised', 'Arjun Rao'],
      ['5073-003-001', 'Sealing head block', 'Sealing head', 'Urgent', 2, 'SS 304', '', '', 'Arjun Rao'],
      ['5073-003-002', 'Seal retainer spacer', 'Sealing head', 'High', 4, 'SS 316', '', 'Electropolished', 'Arjun Rao'],
      ['5073-003-003', 'Head guide rail', 'Sealing head', 'High', 2, 'EN8', '45–50 HRC', 'Hard chrome', 'Arjun Rao'],
      ['5073-004-001', 'Valve mounting panel', 'Pneumatic panel', 'Normal', 1, 'CRCA', '', 'Powder coat RAL 7035', 'Arjun Rao'],
      ['5073-005-001', 'Front guard panel', 'Safety enclosure', 'Normal', 1, 'Polycarbonate', '', '', 'Arjun Rao'],
    ],
    STD: [
      ['5073-001-003', 'Socket head bolt M10 × 30', 'Main frame', 'Normal', 32, 'Alloy steel 12.9'],
      ['5073-002-004', 'Pneumatic clamp cylinder', 'Test fixture', 'Urgent', 4, 'Aluminium'],
      ['5073-003-004', 'O-ring 40 × 3', 'Sealing head', 'High', 20, 'Viton'],
      ['5073-004-002', 'Leak test instrument', 'Pneumatic panel', 'Urgent', 1, 'Aluminium housing'],
      ['5073-004-003', 'Solenoid valve 5/2', 'Pneumatic panel', 'High', 4, 'Aluminium'],
    ],
  },
]

const outputDir = new URL('../../client/public/', import.meta.url)

for (const machine of machines) {
  const assemblies = new Map<string, string>()
  const partNumbers = new Set<string>()
  for (const kind of ['MFG', 'STD'] as Kind[]) {
    const filename = `Denso-${machine.code}-${kind}-sample.xlsx`
    const buffer = buildSampleWorkbook(kind, machine[kind])
    const parsed = await parseWorkbook(buffer, filename, kind, machine.code)
    if (parsed.issues.length) throw new Error(`${filename} would be rejected: ${JSON.stringify(parsed.issues)}`)
    for (const { part } of parsed.rows) {
      if (partNumbers.has(part.partNo)) throw new Error(`${part.partNo} appears in both lists of ${machine.code}.`)
      partNumbers.add(part.partNo)
      const assembly = part.partNo.split('-')[1]
      if ((assemblies.get(assembly) ?? part.assemblyName) !== part.assemblyName) throw new Error(`Assembly ${machine.code}-${assembly} has two names.`)
      assemblies.set(assembly, part.assemblyName)
    }
    await writeFile(new URL(filename, outputDir), buffer)
    console.log(`${filename}: ${parsed.rows.length} parts`)
  }
  console.log(`  ${machine.code} ${machine.name}: ${partNumbers.size} parts in total`)
}
console.log(`Written to ${fileURLToPath(outputDir)}`)
