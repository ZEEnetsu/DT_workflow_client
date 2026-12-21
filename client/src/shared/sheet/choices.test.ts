import { expect, it } from 'vitest'
import type { Part } from '../../domain/types'
import { acceptsChoices, joinChoices, splitChoices, type SheetColumn } from './useSheet'

const part = { id: 'p1', codes: 'A, B' } as unknown as Part & { codes: string }
const column: SheetColumn = {
  key: 'vendors', field: 'RFQ vendors', label: 'Vendors', kind: 'select',
  get: (row) => (row as typeof part).codes, set: (row) => row,
  options: () => ['A', 'B', 'C', 'D', 'E', 'F'],
  multiple: { max: 3, locked: (_, code) => code === 'A' ? 'RFQ sent' : null },
}

it('reads and writes the choices of one cell', () => {
  expect(splitChoices(' A, B ,,C ')).toEqual(['A', 'B', 'C'])
  expect(joinChoices(['A', 'C'])).toBe('A, C')
})

it('takes known, distinct choices within the limit that keep every locked one', () => {
  expect(acceptsChoices(column, part, 'A, C')).toBe(true)
  expect(acceptsChoices(column, part, 'A, B, C')).toBe(true)
  expect(acceptsChoices(column, part, 'A, B, C, D')).toBe(false)
  expect(acceptsChoices(column, part, 'B, C')).toBe(false)
  expect(acceptsChoices(column, part, 'A, Z')).toBe(false)
  expect(acceptsChoices(column, part, 'A, A')).toBe(false)
  expect(acceptsChoices(column, part, '')).toBe(false)
})
