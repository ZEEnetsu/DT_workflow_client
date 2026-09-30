import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { seedParts } from '../../data/demo'
import { selectDesignerParts } from './designer-list'
import { groupPartsByAssembly } from '../../domain/grouping'
import { StatCard } from '../../shared/components/ui'

describe('Designer list views', () => {
  const parts = seedParts()

  it('combines MFG and STD within the same assembly while leaving source types intact', () => {
    const merged = selectDesignerParts(parts, '5069', 'MERGED', '', 'All priorities')
    const mfg = selectDesignerParts(parts, '5069', 'MFG', '', 'All priorities')
    const std = selectDesignerParts(parts, '5069', 'STD', '', 'All priorities')
    expect(merged.list).toHaveLength(mfg.list.length + std.list.length)
    expect(groupPartsByAssembly(merged.visible).find((group) => group.name === 'Press head')?.parts.map((part) => part.kind)).toContain('STD')
    expect(groupPartsByAssembly(merged.visible).find((group) => group.name === 'Press head')?.parts.map((part) => part.kind)).toContain('MFG')
  })

  it('applies search and priority to both source types', () => {
    const result = selectDesignerParts(parts, '5069', 'MERGED', 'press head', 'Urgent')
    expect(result.visible.map((part) => part.kind).sort()).toEqual(['MFG', 'STD'])
    expect(result.visible.every((part) => part.assemblyName === 'Press head')).toBe(true)
  })
})

describe('pending stat presentation', () => {
  it('switches from orange pending to green cleared while retaining floating dots', () => {
    const render = (value: number) => renderToStaticMarkup(<StatCard icon="!" label="Pending drawings" value={value} detail="Designer action needed" animatedPending />)
    expect(render(2)).toContain('data-attention="pending"')
    expect(render(2)).toContain('animate-particle-cross')
    expect(render(0)).toContain('data-attention="cleared"')
    expect(render(0)).toContain('animate-particle-float')
    expect(render(2).match(/<i class="/g)).toHaveLength(18)
    expect(render(0).match(/<i class="/g)).toHaveLength(18)
  })
})
