// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSeedState } from '../../data/demo'
import { changesBetween, partPriority, requiresReason } from '../../domain/model'
import type { Part } from '../../domain/types'
import { ppcColumns } from './columns'

const state = createSeedState()
const column = ppcColumns([]).find((item) => item.key === 'batchPriority')!
const part: Part = { ...state.parts.find((item) => item.kind === 'MFG')!, priority: 'Normal' }

describe('PPC priority for one batch', () => {
  it("sets the batch's own priority and clears it when PPC picks the Designer's value", () => {
    const urgent = column.set(part, 'Urgent')
    expect(urgent).toMatchObject({ priority: 'Normal', batchPriority: 'Urgent' })
    expect(column.get(urgent)).toBe('Urgent')
    expect(partPriority(urgent)).toBe('Urgent')
    const back = column.set(urgent, 'Normal')
    expect(back).not.toHaveProperty('batchPriority')
    expect(column.get(back)).toBe('Normal')
  })

  it('marks PPC\'s choice and names the Designer value', () => {
    const html = renderToStaticMarkup(<>{column.display!(column.set(part, 'High'))}</>)
    expect(html).toContain('High')
    expect(html).toContain('>PPC<')
    expect(html).toContain('Designer: Normal · changed by PPC for this batch')
    expect(renderToStaticMarkup(<>{column.display!(part)}</>)).not.toContain('PPC')
  })

  it('records the change as Priority, which needs a reason like any overwrite', () => {
    const changes = changesBetween(part, column.set(part, 'Urgent'))
    expect(changes).toEqual([expect.objectContaining({ field: 'Priority', before: 'Normal', after: 'Urgent' })])
    expect(requiresReason(changes[0])).toBe(true)
  })
})
