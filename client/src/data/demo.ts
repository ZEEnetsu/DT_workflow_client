import type { AppState, DemoUser, Machine, Machinist, MaterialFlow, Part, Vendor, VendorFlow } from '../domain/types'

const batch = (code: string, prefix: string) => ({ modelCode: code, orderNo: 1, firstSerial: `1-${prefix}${code}`, serialNames: [`1-${prefix}${code}`], machineCount: 1 })
export const machines: Machine[] = [
  { code: '5069', name: 'Bolt Press Machine', status: 'Active', ...batch('5069', 'BPM') },
  { code: '5070', name: 'Rotary Indexing Station', status: 'Active', ...batch('5070', 'RIS') },
  { code: '5071', name: 'Conveyor Transfer Unit', status: 'Completed', ...batch('5071', 'CTU') },
  { code: '5072', name: 'Vision Inspection Cell', status: 'Active', ...batch('5072', 'VIC') },
]

export const assemblyNumber = (name: string) => ({
  'Main frame': '001', 'Linear drive': '002', 'Press head': '003',
  'Safety enclosure': '004', 'Electrical enclosure': '005',
  'Indexing table': '006', 'Conveyor drive': '007', 'Vision station': '008',
}[name] ?? '099')

export function numberParts(machineCode: string, parts: Part[]): Part[] {
  const counts = new Map<string, number>()
  return parts.map((part) => {
    const assembly = assemblyNumber(part.assemblyName)
    const sequence = (counts.get(assembly) ?? 0) + 1
    counts.set(assembly, sequence)
    const partNo = `${machineCode}-${assembly}-${String(sequence).padStart(3, '0')}`
    return {
      ...part, machineCode, partNo,
      drawing: part.drawing?.id === 'demo:pdf' ? { ...part.drawing, name: `${partNo}.pdf` } : part.drawing,
    }
  })
}

export const demoUsers: Record<'designer' | 'ppc', DemoUser> = {
  designer: { name: 'Priya Nair', role: 'Designer', initials: 'PN' },
  ppc: { name: 'Rahul Mehta', role: 'PPC', initials: 'RM' },
}

// Demo roster; in the workspace machinists come from the Director's employee directory and PPC sets their skills.
const demoSkills: Machinist['skills'][] = [['VMC', 'CNC'], ['Lathe', 'Milling M/C'], ['Welding', 'Drilling M/C', 'Tapping'], ['Surface Grinder']]
const demoMachinists: Machinist[] = ['Sanjay Kumar', 'Arvind Patel', 'Neha Joshi', 'Imran Shaikh'].map((name, index) => ({ id: `mch-${index + 1}`, code: `MCH-00${index + 1}`, name, skills: demoSkills[index], phone: `+91 98111 2000${index + 1}`, addedAt: '2026-09-20T09:00:00.000Z', addedBy: 'Rahul Mehta' }))

export const vendors: Vendor[] = [
  { code: 'VEN-001', name: 'Apex Precision Works', email: 'quotes@apexprecision.example', phone: '+91 98765 10001', gstNumber: '27AAACA1001A1Z5', city: 'Pune', address: '18 Industrial Estate, Bhosari, Pune', categories: ['Job work'], contactPerson: 'Balwinder', preferenceRank: 1, machines: { VMC: 1, Milling: 1, Lathe: 3 }, qualityRating: 7, deliveryRating: 8 },
  { code: 'VEN-002', name: 'Meridian Toolcraft', email: 'sales@meridiantoolcraft.example', phone: '+91 98765 10002', gstNumber: '29AAACM2002B1Z2', city: 'Bengaluru', address: '42 Peenya Industrial Area, Bengaluru', categories: ['Job work'], contactPerson: 'Bunty', preferenceRank: 1, machines: { VMC: 1, Milling: 2, Lathe: 2 }, qualityRating: 8, deliveryRating: 7 },
  { code: 'VEN-003', name: 'Northstar Machining', email: 'rfq@northstarmachining.example', phone: '+91 98765 10003', gstNumber: '', city: 'Faridabad', address: 'Plot 7, Sector 24, Faridabad', categories: ['Job work'], contactPerson: 'Gurmeet', preferenceRank: 2, machines: { VMC: 5, CNC: 1, Lathe: 1 }, qualityRating: 9, deliveryRating: 8 },
  { code: 'VEN-004', name: 'Kinetic Surface Tech', email: 'enquiry@kineticsurface.example', phone: '+91 98765 10004', gstNumber: '24AAACK4004C1Z8', city: 'Ahmedabad', address: '11 GIDC Phase II, Ahmedabad', categories: ['Other job work'], areaOfWork: 'Powder coating, zinc and nickel plating' },
  { code: 'VEN-005', name: 'Blueforge Components', email: 'orders@blueforge.example', phone: '+91 98765 10005', gstNumber: '', city: 'Chennai', address: '63 Ambattur Estate, Chennai', categories: ['Job work', 'Hardware'], contactPerson: 'Sanjay', preferenceRank: 3, machines: { Lathe: 2, 'Big lathe': 1 }, qualityRating: 7, deliveryRating: 6 },
  { code: 'VEN-006', name: 'Sierra Industrial Fabrication', email: 'quotes@sierrafab.example', phone: '+91 98765 10006', gstNumber: '36AAACS6006D1Z3', city: 'Hyderabad', address: '5 IDA Uppal, Hyderabad', categories: ['Other job work'], areaOfWork: 'CNC laser cutting, CNC bending, steel fabrication', machines: { 'Sheet metal': 1 }, remarks: 'With laser' },
  { code: 'VEN-007', name: 'Prism Motion Parts', email: 'hello@prismmotion.example', phone: '+91 98765 10007', gstNumber: '33AAACP7007E1Z9', city: 'Coimbatore', address: '29 SIDCO Industrial Estate, Coimbatore', categories: ['Raw material'], contactPerson: 'Mr. Vishal', areaOfWork: 'SS sheets, rods, hex and flat; tool alloy steel' },
]

export const defaultVendorFlow = (): VendorFlow => ({
  selectedVendorCodes: [],
  rfqSubject: 'Quotation request · {partNo} · {partName}',
  rfqBody: 'Dear {vendorName},\n\nPlease provide your quotation for {quantity} × {partName} ({partNo}) for Denso Tech. The PDF drawing is attached for reference.\n\nPlease include your price and expected delivery date.\n\nRegards,\nDenso Tech PPC',
  quotes: [],
  orderDate: '',
  deliveryStatus: 'Not ordered',
})

export const defaultMaterialFlow = (): MaterialFlow => ({
  supplier: '', price: '', orderDate: '', expectedDate: '', status: 'Needed', assignedMachinist: '',
})

const sampleDrawing = (name: string) => ({
  id: 'demo:pdf', name: `${name}.pdf`, type: 'PDF' as const, attachedAt: '2026-09-29T08:30:00.000Z',
})

const mfg = (id: string, partNo: string, partName: string, assemblyName: string, quantity: number, material: string, priority: Part['priority'], options: Partial<Part> = {}): Part => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName, assemblyName, priority, quantity, material,
  hardening: '—', surfaceTreatment: '—', drawnBy: 'Priya Nair', ppc: { route: 'Unassigned' }, ...options,
})

const std = (id: string, partNo: string, partName: string, assemblyName: string, quantity: number, material: string, priority: Part['priority']): Part => ({
  id, machineCode: '5069', kind: 'STD', partNo, partName, assemblyName, priority, quantity, material,
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' },
})

export function seedParts(): Part[] {
  const primary = [
    mfg('mfg-01', 'DT-5069-001', 'Base frame plate', 'Main frame', 2, 'IS 2062 E250', 'Urgent', { drawing: sampleDrawing('DT-5069-001'), surfaceTreatment: 'Powder coat RAL 7035', ppc: { route: 'In-house', material: { supplier: 'Shree Steel Traders', price: '12800', orderDate: '2026-09-22', expectedDate: '2026-09-30', status: 'Ordered', assignedMachinist: '' } } }),
    mfg('mfg-02', 'DT-5069-002', 'Guide rail support', 'Linear drive', 4, 'EN8', 'High', { drawing: sampleDrawing('DT-5069-002'), hardening: '45–50 HRC', ppc: { route: 'In-house', material: { supplier: 'Metal Source Co.', price: '6600', orderDate: '2026-09-18', expectedDate: '2026-09-24', status: 'Received', assignedMachinist: 'Sanjay Kumar' } } }),
    mfg('mfg-03', 'DT-5069-003', 'Punch mounting block', 'Press head', 2, 'EN24', 'Urgent', { drawing: sampleDrawing('DT-5069-003'), hardening: '52–56 HRC', surfaceTreatment: 'Black oxide', ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001', 'VEN-002'] } } }),
    mfg('mfg-04', 'DT-5069-004', 'Bearing housing', 'Linear drive', 2, 'Aluminium 6061', 'High', { drawing: sampleDrawing('DT-5069-004'), ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-003', 'VEN-005'], rfqSentAt: '2026-09-26T11:20:00.000Z', rfqSentTo: { 'VEN-003': '2026-09-26T11:20:00.000Z', 'VEN-005': '2026-09-26T11:20:00.000Z' }, quotes: [{ vendorCode: 'VEN-003', price: '9700', expectedDate: '2026-10-08' }, { vendorCode: 'VEN-005', price: '10400', expectedDate: '2026-10-05' }] } } }),
    mfg('mfg-05', 'DT-5069-005', 'Tooling spacer', 'Press head', 8, 'EN31', 'Normal', { drawing: sampleDrawing('DT-5069-005'), hardening: '58–62 HRC', ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-002', 'VEN-007'], rfqSentAt: '2026-09-24T09:40:00.000Z', rfqSentTo: { 'VEN-002': '2026-09-24T09:40:00.000Z', 'VEN-007': '2026-09-24T09:40:00.000Z' }, quotes: [{ vendorCode: 'VEN-002', price: '5200', expectedDate: '2026-10-02' }, { vendorCode: 'VEN-007', price: '5600', expectedDate: '2026-10-01' }], winningVendorCode: 'VEN-002' } } }),
    mfg('mfg-06', 'DT-5069-006', 'Guard bracket', 'Safety enclosure', 6, 'CRCA', 'Normal', { drawing: sampleDrawing('DT-5069-006'), surfaceTreatment: 'Zinc plated', ppc: { route: 'In-house', material: defaultMaterialFlow() } }),
    mfg('mfg-07', 'DT-5069-007', 'Slide block', 'Linear drive', 4, 'EN24', 'High', { drawing: sampleDrawing('DT-5069-007'), ppc: { route: 'Unassigned' } }),
    mfg('mfg-08', 'DT-5069-008', 'Motor mounting plate', 'Main frame', 1, 'IS 2062 E250', 'Normal'),
    mfg('mfg-09', 'DT-5069-009', 'Control cabinet support', 'Electrical enclosure', 2, 'CRCA', 'Normal'),
    mfg('mfg-10', 'DT-5069-010', 'Pneumatic manifold bracket', 'Press head', 2, 'Aluminium 6061', 'High'),
    mfg('mfg-11', 'DT-5069-011', 'Sensor flag', 'Safety enclosure', 4, 'SS 304', 'Normal'),
    mfg('mfg-12', 'DT-5069-012', 'Inspection cover', 'Main frame', 2, 'CRCA', 'Normal'),
    std('std-01', 'STD-6204', 'Deep groove bearing 6204', 'Linear drive', 4, 'Bearing steel', 'High'),
    std('std-02', 'STD-M8X25', 'Socket head bolt M8 × 25', 'Main frame', 24, 'Alloy steel', 'Normal'),
    std('std-03', 'STD-SMC-01', 'Pneumatic cylinder', 'Press head', 2, 'Aluminium', 'Urgent'),
    std('std-04', 'STD-OMRON-04', 'Proximity sensor', 'Safety enclosure', 4, 'Electrical', 'High'),
    std('std-05', 'STD-M12', 'Hex nut M12', 'Main frame', 16, 'Steel', 'Normal'),
    std('std-06', 'STD-24V', '24V DC power supply', 'Electrical enclosure', 1, 'Electrical', 'Normal'),
  ]
  const second = [
    mfg('mfg-5070-01', '', 'Indexing table plate', 'Indexing table', 1, 'EN8', 'High', { drawing: sampleDrawing('5070'), ppc: { route: 'Unassigned' } }),
    mfg('mfg-5070-02', '', 'Cam follower bracket', 'Indexing table', 4, 'EN24', 'Normal'),
    mfg('mfg-5070-03', '', 'Drive motor mount', 'Main frame', 1, 'IS 2062 E250', 'High', { drawing: sampleDrawing('5070') }),
    mfg('mfg-5070-04', '', 'Guard panel', 'Safety enclosure', 2, 'CRCA', 'Normal'),
    std('std-5070-01', '', 'Indexing bearing', 'Indexing table', 2, 'Bearing steel', 'Normal'),
    std('std-5070-02', '', 'Socket head bolt M10', 'Main frame', 16, 'Alloy steel', 'Normal'),
  ]
  const third = [
    mfg('mfg-5071-01', '', 'Conveyor side frame', 'Main frame', 2, 'IS 2062 E250', 'Normal', { drawing: sampleDrawing('5071'), ppc: { route: 'In-house', material: { supplier: 'Shree Steel Traders', price: '8500', orderDate: '2026-07-08', expectedDate: '2026-07-18', status: 'Received', assignedMachinist: 'Arvind Patel' } } }),
    mfg('mfg-5071-02', '', 'Drive roller shaft', 'Conveyor drive', 2, 'EN8', 'High', { drawing: sampleDrawing('5071'), ppc: { route: 'In-house', material: { supplier: 'Metal Source Co.', price: '4200', orderDate: '2026-07-10', expectedDate: '2026-07-20', status: 'Received', assignedMachinist: 'Neha Joshi' } } }),
    mfg('mfg-5071-03', '', 'Motor tension plate', 'Conveyor drive', 1, 'IS 2062 E250', 'Normal', { drawing: sampleDrawing('5071'), ppc: { route: 'In-house', material: { supplier: 'Shree Steel Traders', price: '2900', orderDate: '2026-07-10', expectedDate: '2026-07-20', status: 'Received', assignedMachinist: 'Sanjay Kumar' } } }),
    std('std-5071-01', '', 'Conveyor belt', 'Conveyor drive', 1, 'PU', 'Normal'),
    std('std-5071-02', '', 'Bearing unit', 'Conveyor drive', 4, 'Bearing steel', 'Normal'),
  ]
  const fourth = [
    mfg('mfg-5072-01', '', 'Camera mounting arm', 'Vision station', 2, 'Aluminium 6061', 'High', { drawing: sampleDrawing('5072') }),
    mfg('mfg-5072-02', '', 'Lighting frame', 'Vision station', 1, 'Aluminium 6061', 'Normal'),
    mfg('mfg-5072-03', '', 'Control enclosure plate', 'Electrical enclosure', 2, 'CRCA', 'Normal'),
    mfg('mfg-5072-04', '', 'Inspection fixture base', 'Main frame', 1, 'EN8', 'Urgent'),
    std('std-5072-01', '', 'Industrial camera', 'Vision station', 2, 'Electronics', 'High'),
    std('std-5072-02', '', 'LED ring light', 'Vision station', 2, 'Electronics', 'Normal'),
  ]
  return [
    ...numberParts('5069', primary), ...numberParts('5070', second),
    ...numberParts('5071', third), ...numberParts('5072', fourth),
  ]
}

export function createSeedState(): AppState {
  return {
    version: 3,
    selectedMachineCode: '5069',
    machines: machines.map((machine) => ({ ...machine })),
    vendors: vendors.map((vendor) => ({ ...vendor })),
    machinists: demoMachinists.map((person) => ({ ...person })),
    importedFiles: { '5069': { MFG: '5069_MFG_LIST.xlsx', STD: '5069_STD_LIST.xlsx' } },
    parts: seedParts(),
    audit: [],
    emails: [
      { id: 'sample-rfq-1', partId: 'mfg-04', vendorCode: 'VEN-003', kind: 'RFQ', subject: 'Quotation request · 5069-002-002', body: 'Please quote for the bearing housing.', attachmentNames: ['5069-002-002.pdf'], actor: 'Rahul Mehta', mode: 'sample', to: vendors.find((vendor) => vendor.code === 'VEN-003')!.email, at: '2026-09-26T11:20:00.000Z' },
      { id: 'sample-rfq-2', partId: 'mfg-04', vendorCode: 'VEN-005', kind: 'RFQ', subject: 'Quotation request · 5069-002-002', body: 'Please quote for the bearing housing.', attachmentNames: ['5069-002-002.pdf'], actor: 'Rahul Mehta', mode: 'sample', to: vendors.find((vendor) => vendor.code === 'VEN-005')!.email, at: '2026-09-26T11:20:00.000Z' },
      { id: 'sample-rfq-3', partId: 'mfg-05', vendorCode: 'VEN-002', kind: 'RFQ', subject: 'Quotation request · 5069-003-002', body: 'Please quote for the tooling spacer.', attachmentNames: ['5069-003-002.pdf'], actor: 'Rahul Mehta', mode: 'sample', to: vendors.find((vendor) => vendor.code === 'VEN-002')!.email, at: '2026-09-24T09:40:00.000Z' },
      { id: 'sample-rfq-4', partId: 'mfg-05', vendorCode: 'VEN-007', kind: 'RFQ', subject: 'Quotation request · 5069-003-002', body: 'Please quote for the tooling spacer.', attachmentNames: ['5069-003-002.pdf'], actor: 'Rahul Mehta', mode: 'sample', to: vendors.find((vendor) => vendor.code === 'VEN-007')!.email, at: '2026-09-24T09:40:00.000Z' },
    ],
  }
}
