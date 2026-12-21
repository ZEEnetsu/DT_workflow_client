import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { changeType, HistoryTimeline, initialsOf, type TimelineEntry } from './HistoryChange'

const at = '2026-10-07T10:29:00.000Z'
const change = (label: string, before: string, after: string, kind: 'text' | 'file' = 'text') => ({ key: label, change: { field: label, label, kind, before, after } })
const entry = (extra: Partial<TimelineEntry> = {}): TimelineEntry => ({ id: 'e1', actor: 'Priya Nair', role: 'Designer', at, reason: 'Hole moved', rows: [change('PDF drawing', '—', 'demo-drawing.pdf', 'file')], ...extra })
const render = (entries: TimelineEntry[]) => renderToStaticMarkup(<HistoryTimeline entries={entries} scroll={false} />)

describe('history timeline', () => {
  it('names what each change did', () => {
    expect(changeType({ before: '—', after: 'a' })).toBe('added')
    expect(changeType({ before: 'a', after: 'b' })).toBe('changed')
    expect(changeType({ before: 'a', after: '—' })).toBe('cleared')
    expect(initialsOf('Priya Nair')).toBe('PN')
    expect(initialsOf('designer user')).toBe('DU')
    expect(initialsOf(' ')).toBe('?')
  })

  it('shows who, why and each field with its kind of change', () => {
    const page = render([entry({ rows: [change('PDF drawing', 'old.pdf', 'new.pdf', 'file'), change('Material', '—', 'EN8'), change('Hardening', 'HRC 45', '—')] })])
    expect(page).toContain('>PN<')
    expect(page).toContain('Priya Nair')
    expect(page).toContain('class="hs-role">Designer')
    expect(page).toContain('3 changes')
    expect(page).toMatch(/hs-why"><small>Reason<\/small><span>Hole moved/)
    // Changed: the old value struck through, then the new one.
    expect(page).toMatch(/data-type="changed">Changed<\/span><\/span><span class="hs-values" data-type="changed"><s class="hs-before">.*old\.pdf.*<\/s>.*<b class="hs-after">.*new\.pdf/)
    // Added: only the new value; Cleared: only the old one.
    expect(page).toMatch(/Added<\/span><\/span><span class="hs-values" data-type="added"><b class="hs-after"><span>EN8<\/span><\/b><\/span>/)
    expect(page).toMatch(/Cleared<\/span><\/span><span class="hs-values" data-type="cleared"><s class="hs-before"><span>HRC 45<\/span><\/s><\/span>/)
    expect(page).not.toContain('empty')
  })

  it('leaves out the count of a single change and a missing reason', () => {
    const page = render([entry({ reason: '' })])
    expect(page).not.toContain('1 change')
    expect(page).not.toContain('hs-why')
    expect(render([entry({ context: 'on 3 parts' })])).toContain('1 change on 3 parts')
  })

  it('keeps rows that find their cell as buttons', () => {
    const page = render([entry({ rows: [{ ...change('Priority', 'Normal', 'High'), part: '5069-001-001', onJump: () => undefined }] })])
    expect(page).toMatch(/<button type="button" class="hs-row" title="Show this cell in the sheet"><span class="hs-field"><b class="hs-part">5069-001-001<\/b>/)
  })
})
