import { expect, it } from 'vitest'
import { addMachinePlanningDemo, linkMachinePlanningDemoAccounts } from '../../src/modules/workflow/application/machine-plan-demo.js'
import { machinePlan } from '../../src/modules/workflow/application/machine-plan.js'
import { assertDesignInSync, normalizeState } from '../../src/modules/workflow/application/models.js'
import { emptyState } from '../../src/modules/workflow/application/state.js'

it('seeds isolated, schedulable cross-order jobs and preserves model design', () => {
  const before = normalizeState(emptyState())
  const after = normalizeState(linkMachinePlanningDemoAccounts(addMachinePlanningDemo(before, new Date('2026-12-07T08:00:00.000Z'))))
  expect(() => assertDesignInSync(before, after)).not.toThrow()
  expect(after.machines.map((order) => order.code)).toEqual(['9900', '9900-2'])
  expect(after.parts).toHaveLength(10)
  expect(after.designParts).toHaveLength(5)
  expect(after.machinists?.find((person) => person.accountLoginId === 'demo-meera')?.name).toBe('Demo Meera Operator')
  const plan = machinePlan(after)
  expect(plan.issue).toBeUndefined()
  expect(plan.jobs).toHaveLength(22)
  expect(plan.jobs.filter((job) => job.status === 'Paused')).toHaveLength(1)
  expect(plan.jobs.filter((job) => job.status === 'Stopped')).toHaveLength(1)
  expect(plan.jobs.filter((job) => job.status === 'Finished')).toHaveLength(1)
  expect(plan.machines.find((machine) => machine.code === 'VMC-1')?.workedMinutes).toBe(70)
  // Quick machines' jobs have no fixed person; every planned job has its machinist.
  expect(plan.jobs.every((job) => !!job.machineId && (job.quick || !!job.machinistId))).toBe(true)
  expect(addMachinePlanningDemo(after)).toBe(after)
  expect(linkMachinePlanningDemoAccounts(after)).toBe(after)
})

it('refuses to replace an unrelated order with the demo model code', () => {
  const state = emptyState()
  state.machines.push({ code: '9900', name: 'Real order', status: 'Active' })
  expect(() => addMachinePlanningDemo(state)).toThrow('already in use')
  expect(state.parts).toHaveLength(0)
})

it('relinks a demo worker without changing an existing real machinist', () => {
  const seeded = addMachinePlanningDemo(emptyState())
  const meera = seeded.machinists!.find((person) => person.name === 'Demo Meera Operator')!
  const state = { ...seeded, machinists: [
    { id: 'real-worker', code: 'MCH-999', name: 'zeeshan', skills: ['VMC'], addedAt: '', addedBy: '' },
    ...seeded.machinists!.map((person) => person.id === meera.id ? { ...person, accountLoginId: 'mechanist' } : person),
  ] }
  const linked = linkMachinePlanningDemoAccounts(state)
  expect(linked.machinists?.find((person) => person.id === meera.id)?.accountLoginId).toBe('demo-meera')
  expect(linked.machinists?.find((person) => person.id === 'real-worker')?.accountLoginId).toBeUndefined()
})
