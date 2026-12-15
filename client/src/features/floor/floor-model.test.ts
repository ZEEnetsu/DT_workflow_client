import { describe, expect, it } from 'vitest'
import { plannedJob } from '../ppc/machine-plan-fixtures'
import { floorView } from './floor-fixtures'
import { doneBlocker, machineBlocks, machinesOf, nextStep, quickBlocks } from './floor-model'

describe('shop-floor model', () => {
  it('gives every planned machine a block with only the parts that have reached it, in the plan order', () => {
    const blocks = machineBlocks(floorView())
    expect(blocks.map((block) => [block.title, block.jobs.map((job) => job.key), block.off])).toEqual([
      // The rib waits for material: not here yet.
      ['CNC-1', ['p/op-1', 'a/op-1'], undefined],
      // The flange is still at tapping.
      ['CNC-2', [], undefined],
      // The base plate's OP 2 waits for OP 1, still running on CNC-1.
      ['VMC-1', ['z/op-2'], undefined],
      ['LATHE-1', ['l/op-1'], 'No machinist'],
      ['MILL-1', [], 'Out of service'],
    ])
  })

  it('gives each quick machine type a block, whoever is free does the work', () => {
    expect(quickBlocks(floorView()).map((block) => [block.title, block.quick, block.jobs.map((job) => job.key)])).toEqual([
      ['Surface Grinder', true, []], ['Drilling M/C', true, ['k/op-1']], ['Welding', true, []], ['Tapping', true, ['m/op-2']],
    ])
  })

  it('turns the thumbs-up off only for blockers that stop the work, as the server does', () => {
    expect(doneBlocker(plannedJob('x/op-1', '1', 0, 1))).toBeUndefined()
    expect(doneBlocker(plannedJob('x/op-1', '1', 0, 1, { blocker: 'Enter time per part' }))).toBeUndefined()
    expect(doneBlocker(plannedJob('x/op-1', '1', 0, 1, { blocker: 'Priority order conflicts with another operation' }))).toBeUndefined()
    expect(doneBlocker(plannedJob('x/op-1', '1', 0, 1, { blocker: 'Order is on hold' }))).toBe('Order is on hold')
    expect(doneBlocker(plannedJob('x/op-1', '1', 0, 1, { blocker: 'Machine is out of service' }))).toBe('Machine is out of service')
  })

  it('says where a part goes next, and who runs the machines on the face pickers', () => {
    const view = floorView(), job = (key: string) => view.jobs.find((item) => item.key === key)!
    expect(nextStep(view, job('p/op-1'))).toEqual({ text: 'OP 2 on VMC-1 · Meera', quality: false })
    expect(nextStep(view, job('m/op-1'))).toEqual({ text: 'Tapping (quick job)', quality: false })
    expect(nextStep(view, job('m/op-2'))).toEqual({ text: 'OP 3 on CNC-2 · Rohan', quality: false })
    expect(nextStep(view, job('a/op-1'))).toEqual({ text: 'Quality', quality: true })
    expect(['ar', 'ro', 'sa'].map((id) => machinesOf(view, id))).toEqual(['CNC-1', 'CNC-2, MILL-1', 'Quick jobs'])
  })
})
