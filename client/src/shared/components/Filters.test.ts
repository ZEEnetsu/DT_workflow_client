import { describe, expect, it } from 'vitest'
import { filterOptions, matchesFilters, type FilterField } from './Filters'
import { followOffset } from './ScrollableTable'

interface Row { assembly: string; priority: string; vendors: string[]; hardening: string }
const rows: Row[] = [
  { assembly: 'Base', priority: 'Urgent', vendors: ['VEN-001', 'VEN-002'], hardening: '—' },
  { assembly: 'Base', priority: 'Normal', vendors: [], hardening: 'HRC 45' },
  { assembly: 'Frame', priority: 'Urgent', vendors: ['VEN-002'], hardening: '' },
  { assembly: 'Head', priority: 'High', vendors: ['VEN-003'], hardening: 'HRC 45' },
]
const fields: FilterField<Row>[] = [
  { key: 'assembly', label: 'Assembly', values: (row) => row.assembly },
  { key: 'priority', label: 'Priority', values: (row) => row.priority, order: ['Urgent', 'High', 'Normal'] },
  { key: 'vendor', label: 'Vendor', values: (row) => row.vendors, format: (code) => `Vendor ${code.slice(-1)}` },
  { key: 'hardening', label: 'Hardening', values: (row) => row.hardening },
]
const pick = (selected: Record<string, string[]>) => rows.filter((row) => matchesFilters(fields, selected, row)).map((row) => `${row.assembly}/${row.priority}`)

describe('list filters', () => {
  it('ORs values within a field and ANDs across fields', () => {
    expect(pick({ assembly: ['Base', 'Frame'] })).toEqual(['Base/Urgent', 'Base/Normal', 'Frame/Urgent'])
    expect(pick({ assembly: ['Base', 'Frame'], priority: ['Urgent'] })).toEqual(['Base/Urgent', 'Frame/Urgent'])
    expect(pick({ assembly: ['Head'], priority: ['Urgent'] })).toEqual([])
    expect(pick({ assembly: [] })).toHaveLength(4)
  })

  it('matches array fields on any value and groups blanks and dashes as Not set', () => {
    expect(pick({ vendor: ['VEN-002'] })).toEqual(['Base/Urgent', 'Frame/Urgent'])
    expect(pick({ vendor: [''] })).toEqual(['Base/Normal'])
    expect(pick({ hardening: [''] })).toEqual(['Base/Urgent', 'Frame/Urgent'])
  })

  it('lists options in the given order with counts that respect the other fields', () => {
    const groups = filterOptions(fields, { assembly: ['Base'] }, rows)
    const priority = groups.find((group) => group.field.key === 'priority')!.options
    expect(priority).toEqual([{ value: 'Urgent', label: 'Urgent', count: 1 }, { value: 'High', label: 'High', count: 0 }, { value: 'Normal', label: 'Normal', count: 1 }])
    // A field's own picks do not shrink its counts, so every assembly still shows its size.
    expect(groups.find((group) => group.field.key === 'assembly')!.options.map((option) => [option.value, option.count])).toEqual([['Base', 2], ['Frame', 1], ['Head', 1]])
    expect(groups.find((group) => group.field.key === 'vendor')!.options.map((option) => option.label)).toEqual(['Vendor 1', 'Vendor 2', 'Vendor 3', 'Not set'])
  })

  it('ignores hidden fields and keeps a picked value listed after its rows are gone', () => {
    const hidden = fields.map((field) => field.key === 'priority' ? { ...field, hidden: true } : field)
    expect(rows.filter((row) => matchesFilters(hidden, { priority: ['High'] }, row))).toHaveLength(4)
    expect(filterOptions(hidden, {}, rows).map((group) => group.field.key)).not.toContain('priority')
    expect(filterOptions(fields, { assembly: ['Guard'] }, rows)[0].options.find((option) => option.value === 'Guard')).toEqual({ value: 'Guard', label: 'Guard', count: 0 })
  })
})

describe('column titles following the page', () => {
  it('stays put until the table reaches the top, follows it, and stops at the last row', () => {
    // Scroller top at 78px; a 1000px table with a 38px header.
    expect(followOffset(78, 300, 1000, 38)).toBe(0)
    expect(followOffset(78, 78, 1000, 38)).toBe(0)
    expect(followOffset(78, -200, 1000, 38)).toBe(278)
    expect(followOffset(78, -2000, 1000, 38)).toBe(962)
  })
})
