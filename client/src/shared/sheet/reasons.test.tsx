import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SaveSheetDialog, SheetSaveActions } from './SheetSave'
import type { SheetController } from './useSheet'

const change = (field: string, before: string, after: string, needsReason: boolean, edited = true) => ({ field, before, after, needsReason, edited })
function sheetWith({ overwrites = 0, issues = 0, cells = 2, reason = '', resets = [] as string[], choices = [] as string[] } = {}) {
  const reasonItems = Array.from({ length: overwrites }, () => ({ key: 'p::f', partNo: '5069-001-001', field: 'Name', before: 'Old', after: 'New' }))
  const changes = [{ partId: 'p', partNo: '5069-001-001', changes: [change('Route', 'Unassigned', 'Vendor', false), change('RFQ subject', '', 'Quotation request', false, false), ...(overwrites ? [change('Name', 'Old', 'New', true)] : [])] }]
  return { summary: { cells, rows: 1, issueCount: issues, reasonItems, changes, resets, choices }, reason, saving: false, uploadSteps: [], saveAll: vi.fn(), setReason: vi.fn(), discard: vi.fn(), undo: vi.fn(), canUndo: true } as unknown as SheetController
}

describe('saving a sheet from its header', () => {
  it('shows nothing without edits, then the count, Undo, Discard and Save', () => {
    expect(renderToStaticMarkup(<SheetSaveActions sheet={sheetWith({ cells: 0 })} />)).toBe('')
    const html = renderToStaticMarkup(<SheetSaveActions sheet={sheetWith()} />)
    expect(html).toContain('aria-label="Unsaved sheet changes"')
    expect(html).toContain('2 unsaved')
    expect(html).toContain('Save (2)')
    expect(html).not.toContain('disabled=""><')
  })

  it('blocks Save while cells need fixing', () => {
    const html = renderToStaticMarkup(<SheetSaveActions sheet={sheetWith({ issues: 1 })} />)
    expect(html).toContain('1 to fix')
    expect(html).toMatch(/disabled=""[^>]*title="Fix the highlighted cells first"/)
  })
})

describe('the save review dialog', () => {
  it('lists the changes and needs no reason for first entries and workflow steps', () => {
    const html = renderToStaticMarkup(<SaveSheetDialog sheet={sheetWith()} onClose={() => undefined} />)
    expect(html).toContain('Save changes')
    expect(html).toContain('<span>Route</span>')
    // Defaults that follow from an edit are counted, not listed.
    expect(html).not.toContain('<span>RFQ subject</span>')
    expect(html).toContain('+ 1 automatic update: RFQ subject')
    expect(html).toContain('No reason needed')
    expect(html).not.toContain('aria-label="Reason for changes"')
  })

  it('asks one reason for overwrites and marks them, and says what the save clears or locks', () => {
    const html = renderToStaticMarkup(<SaveSheetDialog sheet={sheetWith({ overwrites: 1, resets: ['5069-001-001'], choices: ['Apex for 5069-001-001'] })} onClose={() => undefined} />)
    expect(html.match(/aria-label="Reason for changes"/g)).toHaveLength(1)
    expect(html).toContain('Overwrite')
    expect(html).toContain('Changing the route clears')
    expect(html).toContain('Choosing <b>Apex for 5069-001-001</b> locks it')
  })
})
