import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

/** Parts of the old design. A page that was rebuilt uses SheetPage, SheetTable, GroupRow and CountTabs instead. */
const OLD: Record<string, RegExp> = {
  'number cards': /<StatCard\b/,
  'the old page heading': /<PageHeading\b/,
  'the old list heading': /<ListHeader\b/,
  'a table of its own': /<ScrollableTable\b/,
  'old group rows': /assembly-group-row|po-group-row/,
}
/** Pages that are not rebuilt yet, by the step that rebuilds them. A rebuilt page leaves this list for good. */
const WAITING = new Set([
  // Step 6 PPC
  'ppc/Machining.tsx',
  'ppc/Machinists.tsx',
  'ppc/OperationRouteSheet.tsx',
  'ppc/Orders.tsx',
  'ppc/QualityReturns.tsx',
  'ppc/Quotations.tsx',
  'ppc/Receiving.tsx',
  'ppc/Vendors.tsx',
  // Step 7 Director
  'director/Director.tsx',
  'director/Employees.tsx',
  'director/Machines.tsx',
  'director/PartJourney.tsx',
  'director/Revisions.tsx',
  'director/Vendors.tsx',
  // Step 8 Designer
  'designer/Designer.tsx',
  'std/StdSheet.tsx',
  'std/StdWorkspace.tsx',
  // Step 9 Purchase
  'std/StdCancellation.tsx',
  'std/StdMajorMain.tsx',
  'std/StdOrders.tsx',
  'std/StdPurchase.tsx',
  'std/StdPurchaseMinor.tsx',
  'std/StdQuotation.tsx',
  'std/StdReceiving.tsx',
  'vendors/PurchaseVendorProfile.tsx',
  // Step 10 Quality, Assembly
  'assembly/AssemblyPage.tsx',
  'assembly/BuildMatrix.tsx',
  'quality/QualityPage.tsx',
  'quality/QualitySheet.tsx',
  // Step 11 Developer, shared
  'batches/AllBatchesPage.tsx',
  'developer/AccountsPage.tsx',
  'developer/MatrixPage.tsx',
  'developer/SecurityLogPage.tsx',
  'developer/SettingsPage.tsx',
])

const root = join(__dirname, '../features')
const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile() && /\.tsx$/.test(file.name) && !file.name.endsWith('.test.tsx'))
  .map((file) => ({ name: relative(root, join(file.parentPath, file.name)).replaceAll('\\', '/'), text: readFileSync(join(file.parentPath, file.name), 'utf8') }))
const oldIn = (text: string) => Object.entries(OLD).filter(([, part]) => part.test(text)).map(([name]) => name)

it('uses no old parts on a page that was rebuilt', () => {
  expect(files.length).toBeGreaterThan(80)
  expect(files.filter((file) => !WAITING.has(file.name) && oldIn(file.text).length).map((file) => `${file.name}: ${oldIn(file.text).join(', ')}`)).toEqual([])
})

it('takes a page off the waiting list once it is rebuilt', () => {
  expect([...WAITING].filter((name) => !oldIn(files.find((file) => file.name === name)?.text ?? '').length)).toEqual([])
})

it('draws every icon from the mockup set in shared/ui/icons', () => {
  const all = readdirSync(join(__dirname, '..'), { recursive: true, withFileTypes: true }).filter((file) => file.isFile() && /\.tsx?$/.test(file.name))
  expect(all.filter((file) => readFileSync(join(file.parentPath, file.name), 'utf8').includes(['lucide', 'react'].join('-'))).map((file) => file.name)).toEqual([])
})
