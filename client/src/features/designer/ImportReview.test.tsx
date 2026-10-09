import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ImportReview, type ImportPhase } from './ImportReview'
import type { ImportPreview } from '../../lib/workflow-api'

const preview: ImportPreview = { id: 'imp-1', issues: [], preview: [{ row: 2, partNo: '5071-001-001', action: 'add', changes: [] }], summary: { add: 2, update: 0, unchanged: 1, previews: 2 } } as unknown as ImportPreview
const render = (phase: ImportPhase, value: ImportPreview | null = preview) => renderToStaticMarkup(<ImportReview kind="MFG" file="Denso-5071-MFG.xlsx" phase={phase} preview={value} reason="" onReason={() => {}} onCommit={() => {}} onClose={() => {}} />)

describe('workbook import review', () => {
  it('shows a progress state with placeholder rows while the workbook is checked', () => {
    const page = render('checking', null)
    expect(page).toContain('Checking workbook')
    expect(page).toContain('role="progressbar"')
    expect(page).not.toContain('Commit reviewed import')
  })

  it('offers the commit button with its icon, then a busy and a finished state', () => {
    expect(render('review')).toMatch(/lucide-file-check[^"]*"[^>]*>.*Commit reviewed import/s)
    const committing = render('committing')
    expect(committing).toContain('Committing…')
    expect(committing).toContain('animate-spin')
    expect(committing).toContain('5071-001-001')
    expect(render('done')).toContain('Imported 2 parts')
    expect(render('idle')).toBe('')
  })
})
