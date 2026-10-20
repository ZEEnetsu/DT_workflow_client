import { describe, expect, it } from 'vitest'
import { assertDesignInSync, normalizeState, serialLabel, suggestPrefix } from '../../src/modules/workflow/application/models.js'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'

const drawing = { id: 'pdf-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z', driveFileId: 'drive-1' }
const part = (id: string, machineCode: string, partNo: string, extra: Partial<PartRecord> = {}): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 2, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 3, ...extra,
})
const legacy = (): WorkflowState => ({
  ...emptyState(),
  machines: [
    { code: '5070', name: 'Belt Polish Machine', status: 'Active', createdAt: '2026-09-02T00:00:00Z' },
    { code: '5069', name: 'Bolt Press Machine', status: 'Active', createdAt: '2026-09-01T00:00:00Z' },
  ],
  parts: [part('a', '5069', '5069-001-001', { drawing }), part('b', '5070', '5070-001-001')],
})

describe('workspace upgrade to models', () => {
  it('turns each saved machine into a model with order #1 and makes its parts the model parts list', () => {
    const state = normalizeState(legacy())
    // Prefixes come from the names; the second BPM in code order gets a digit.
    expect(state.models).toEqual([
      { code: '5069', name: 'Bolt Press Machine', serialPrefix: 'BPM', lastSerial: 1, lastOrderNo: 1, revision: 0, createdAt: '2026-09-01T00:00:00Z' },
      { code: '5070', name: 'Belt Polish Machine', serialPrefix: 'BPM2', lastSerial: 1, lastOrderNo: 1, revision: 0, createdAt: '2026-09-02T00:00:00Z' },
    ])
    expect(state.machines.find((order) => order.code === '5069')).toMatchObject({ modelCode: '5069', orderNo: 1, serials: [1] })
    // Each copy follows a model part with its own id; Drive ids stay on the copy only.
    expect(state.parts.map((item) => item.designId)).toEqual(['a', 'b'])
    expect(state.designParts).toMatchObject([{ id: 'a', modelCode: '5069', partNo: '5069-001-001', revision: 3, drawing: { id: 'pdf-1' } }, { id: 'b', modelCode: '5070' }])
    expect(state.designParts![0].drawing).not.toHaveProperty('driveFileId')
    expect(state.parts[0].drawing?.driveFileId).toBe('drive-1')
  })

  it('is idempotent and hands back the same object once upgraded', () => {
    const once = normalizeState(legacy())
    expect(normalizeState(once)).toBe(once)
    expect(normalizeState(JSON.parse(JSON.stringify(once)))).toEqual(once)
    const empty = emptyState()
    expect(normalizeState(empty)).toBe(empty)
  })

  it('numbers a hand-made later order of a model after the first and links its copies by part number', () => {
    const state = normalizeState({
      ...emptyState(),
      machines: [{ code: '5069-2', name: 'Old name', status: 'Draft' }, { code: '5069', name: 'Bolt Press Machine', status: 'Active' }],
      parts: [part('first', '5069', '5069-001-001'), part('second', '5069-2', '5069-001-001')],
    })
    expect(state.models).toMatchObject([{ code: '5069', lastSerial: 2, lastOrderNo: 2 }])
    expect(state.machines.find((order) => order.code === '5069-2')).toMatchObject({ modelCode: '5069', orderNo: 2, serials: [2], name: 'Bolt Press Machine' })
    expect(state.designParts).toHaveLength(1)
    expect(state.parts.map((item) => item.designId)).toEqual(['first', 'first'])
  })

  it('suggests serial prefixes from the name and labels serials with three digits', () => {
    expect(suggestPrefix('Bolt Press Machine', new Set())).toBe('BPM')
    expect(suggestPrefix('Conveyor', new Set())).toBe('CON')
    expect(suggestPrefix('5 axis mill', new Set())).toBe('AM')
    expect(suggestPrefix('', new Set(), '5069')).toBe('M5069')
    expect(suggestPrefix('Bolt Press Machine', new Set(['BPM', 'BPM2']))).toBe('BPM3')
    expect(serialLabel('BPM', 7)).toBe('BPM007')
    expect(serialLabel('BPM', 1234)).toBe('BPM1234')
  })

  it('refuses a write that leaves an open order out of step with its model part', () => {
    const before = normalizeState(legacy())
    const drifted = { ...before, parts: before.parts.map((item) => item.id === 'a' ? { ...item, quantity: 9 } : item) }
    expect(() => assertDesignInSync(before, drifted)).toThrow('5069-001-001 on 5069 · #1 is out of step with its model.')
    // A completed order keeps what it was built with.
    const completed = { ...before, machines: before.machines.map((order) => ({ ...order, status: 'Completed' as const })) }
    expect(() => assertDesignInSync(completed, { ...completed, parts: drifted.parts })).not.toThrow()
    // Only the Drive id may differ.
    const shared = { ...before, parts: before.parts.map((item) => item.id === 'a' ? { ...item, drawing: { ...item.drawing!, driveFileId: 'drive-2' } } : item) }
    expect(() => assertDesignInSync(before, shared)).not.toThrow()
  })
})
