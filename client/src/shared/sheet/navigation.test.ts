import { describe, expect, it } from 'vitest'
import { scrollEdges } from '../components/useScrollEdges'
import { stepToEditable } from './useSheet'

describe('keyboard navigation over cells the role cannot edit', () => {
  // 3 × 5 grid; column 2 is locked on every row, row 1 has nothing editable.
  const editable = ({ row, column }: { row: number; column: number }) => column !== 2 && row !== 1
  const size = { rows: 3, columns: 5 }

  it('jumps over locked cells in the direction of travel', () => {
    expect(stepToEditable({ row: 0, column: 1 }, { row: 0, column: 1 }, size, editable)).toEqual({ row: 0, column: 3 })
    expect(stepToEditable({ row: 0, column: 3 }, { row: 0, column: -1 }, size, editable)).toEqual({ row: 0, column: 1 })
    expect(stepToEditable({ row: 0, column: 0 }, { row: 1, column: 0 }, size, editable)).toEqual({ row: 2, column: 0 })
  })

  it('stays put when only locked cells remain before the edge', () => {
    expect(stepToEditable({ row: 0, column: 4 }, { row: 0, column: 1 }, size, editable)).toBeNull()
    expect(stepToEditable({ row: 2, column: 2 }, { row: 1, column: 0 }, size, editable)).toBeNull()
    expect(stepToEditable({ row: 0, column: 0 }, { row: 0, column: 0 }, size, editable)).toBeNull()
  })
})

describe('sidebar scroll fades', () => {
  it('shows only the end fade at the top, both in between, and only the start fade at the bottom', () => {
    expect(scrollEdges(0, 400, 900)).toEqual({ start: false, end: true })
    expect(scrollEdges(250, 400, 900)).toEqual({ start: true, end: true })
    expect(scrollEdges(500, 400, 900)).toEqual({ start: true, end: false })
  })

  it('shows no fade when everything fits, allowing a pixel of rounding', () => {
    expect(scrollEdges(0, 400, 400)).toEqual({ start: false, end: false })
    expect(scrollEdges(0.5, 400, 401)).toEqual({ start: false, end: false })
  })
})
