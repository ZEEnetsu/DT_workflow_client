// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StdImportIssues } from './StdImportIssues'
import type { StdImportIssue } from './std-api'

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const bolt = { kind: 'row' as const, partNo: '5073-907-009', description: 'BOLT' }
const issues: StdImportIssue[] = [
  { ...bolt, row: 49, column: 'ASSEMBLY NAME', cell: 'I49', value: '', message: 'Required' },
  { ...bolt, row: 49, column: 'CATEGORY', cell: 'J49', value: 'PHNE', message: 'Use MECH, ELEC or PNEU' },
  { kind: 'row', row: 94, column: 'REQ QTY', cell: 'E94', value: '1M', message: 'Whole number, 0 or more', partNo: '5073-950-039', description: 'DRAG CHAIN' },
]

it('counts problems and rows, shows each part once per row, and marks empty cells', () => {
  const close = vi.fn()
  act(() => root.render(<StdImportIssues issues={issues} fileName="STD 5073.xlsx" onClose={close} />))
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Nothing imported · 3 problems in 2 rows')
  const groups = [...host.querySelectorAll('ol[aria-label="Problems by row"] > li')]
  expect(groups).toHaveLength(2)
  expect(groups[0].textContent?.match(/5073-907-009/g)).toHaveLength(1)
  expect(groups[0].textContent).toContain('I49')
  expect(groups[0].textContent).toContain('found empty')
  expect(groups[0].textContent).toContain('found “PHNE”')
  expect(groups[1].textContent).toContain('Row 94')
  act(() => (host.querySelector('[aria-label="Close upload problems"]') as HTMLButtonElement).click())
  expect(close).toHaveBeenCalled()
})

it('shows header mismatches as found and expected, and tab problems on their own', () => {
  act(() => root.render(<StdImportIssues layout="Numbered list" onClose={() => undefined} issues={[
    { kind: 'header', row: 1, column: 'ORDER QTY', cell: 'H1', value: 'Assembly name', expected: 'ORDER QTY', message: 'Expected ORDER QTY' },
    { kind: 'sheet', row: 2, column: '', message: 'The STD tab has no part rows.' },
  ]} />))
  const header = host.querySelector('table')!
  expect(header.textContent).toContain('H1“Assembly name”ORDER QTY')
  expect(host.textContent).toContain('compared with the Numbered list layout')
  expect(host.textContent).toContain('The STD tab has no part rows.')
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Nothing imported · 2 problems in 1 row')
})
