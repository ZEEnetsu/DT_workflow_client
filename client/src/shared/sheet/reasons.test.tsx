import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SheetFooter } from './SheetParts'
import type { SheetController } from './useSheet'

function render(overwrites: number, reason = '') {
  const sheet = { summary: { cells: 2, rows: 1, issueCount: 0, reasonItems: Array.from({ length: overwrites }, () => ({ key: 'p:f', partNo: '5069-001-001', field: 'Name', before: 'Old', after: 'New', owned: true })) }, reason, saving: false, notes: {}, saveAll: vi.fn(), setReason: vi.fn(), discard: vi.fn(), undo: vi.fn(), canUndo: true } as unknown as SheetController
  return renderToStaticMarkup(<SheetFooter sheet={sheet}>No edits</SheetFooter>)
}
describe('conditional reason controls', () => {
  it('hides reasons and enables saving for initial entries or progress', () => {
    const html = render(0)
    expect(html).not.toContain('aria-label="Reason for changes"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('initial entry or workflow progress')
  })
  it('asks once for mixed bulk corrections and blocks saving until supplied', () => {
    const html = render(2)
    expect(html.match(/aria-label="Reason for changes"/g)).toHaveLength(1)
    expect(html).toContain('disabled=""')
    expect(render(2, 'Corrected from drawing')).not.toContain('disabled=""')
  })
})
