import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { seedParts } from '../../data/demo'
import { designerFilterFields, selectDesignerParts } from './designer-list'
import { filterOptions, matchesFilters } from '../../shared/components/Filters'
import { groupPartsByAssembly } from '../../domain/grouping'
import { StatCard } from '../../shared/components/ui'

describe('Designer list views', () => {
  const parts = seedParts()

  it('combines MFG and STD within the same assembly while leaving source types intact', () => {
    const merged = selectDesignerParts(parts, '5069', 'MERGED', '')
    const mfg = selectDesignerParts(parts, '5069', 'MFG', '')
    const std = selectDesignerParts(parts, '5069', 'STD', '')
    expect(merged.list).toHaveLength(mfg.list.length + std.list.length)
    expect(groupPartsByAssembly(merged.visible).find((group) => group.name === 'Press head')?.parts.map((part) => part.kind)).toContain('STD')
    expect(groupPartsByAssembly(merged.visible).find((group) => group.name === 'Press head')?.parts.map((part) => part.kind)).toContain('MFG')
  })

  it('applies search and the priority filter to both source types', () => {
    const fields = designerFilterFields('MERGED')
    const visible = selectDesignerParts(parts, '5069', 'MERGED', 'press head').visible.filter((part) => matchesFilters(fields, { priority: ['Urgent'] }, part))
    expect(visible.map((part) => part.kind).sort()).toEqual(['MFG', 'STD'])
    expect(visible.every((part) => part.assemblyName === 'Press head' && part.priority === 'Urgent')).toBe(true)
  })

  it('offers MFG-only filters on MFG and merged lists but not on STD', () => {
    const keys = (view: 'MFG' | 'STD' | 'MERGED') => filterOptions(designerFilterFields(view), {}, selectDesignerParts(parts, '5069', view, '').list).map((group) => group.field.key)
    expect(keys('STD')).not.toContain('drawing')
    expect(keys('STD')).not.toContain('type')
    expect(keys('MFG')).toEqual(expect.arrayContaining(['assembly', 'priority', 'material', 'drawing', 'step']))
    expect(keys('MERGED')).toContain('type')
  })
})

describe('pending stat presentation', () => {
  it('marks a number as waiting only while something waits, without moving decoration', () => {
    const render = (value: number) => renderToStaticMarkup(<StatCard icon="!" label="Pending drawings" value={value} detail="Designer action needed" animatedPending />)
    expect(render(2)).toContain('data-attention="pending"')
    expect(render(0)).toContain('data-attention="cleared"')
    expect(render(2)).toContain('<span>Pending drawings</span>')
    expect(render(2).match(/<i /g)).toHaveLength(1)
    expect(render(0)).not.toContain('<i ')
    expect(render(2)).not.toContain('animate-')
  })
})
