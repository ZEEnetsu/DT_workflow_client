import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSeedState, machines } from '../data/demo'
import { groupPartsByAssembly } from './grouping'
import { commitPart } from './model'
import { loadState } from '../lib/storage'
import { demoUsers } from '../data/demo'

afterEach(() => vi.unstubAllGlobals())

describe('machine part hierarchy', () => {
  it('seeds four machines with unique machine–assembly–part numbers and ordered assembly groups', () => {
    const state = createSeedState()
    expect(machines).toHaveLength(4)
    expect(new Set(machines.map((machine) => machine.code)).size).toBe(4)
    expect(machines.some((machine) => machine.status === 'Completed')).toBe(true)
    expect(new Set(state.parts.map((part) => part.partNo)).size).toBe(state.parts.length)
    for (const part of state.parts) expect(part.partNo).toMatch(new RegExp(`^${part.machineCode}-\\d{3}-\\d{3}$`))
    const groups = groupPartsByAssembly(state.parts.filter((part) => part.machineCode === '5069' && part.kind === 'MFG'))
    expect(groups.map((group) => group.code)).toEqual(['001', '002', '003', '004', '005'])
    expect(groups[0].parts.map((part) => part.partNo)).toEqual(['5069-001-001', '5069-001-002', '5069-001-003'])
  })

  it('rejects a malformed or duplicate part number', () => {
    const state = createSeedState()
    const current = state.parts.find((part) => part.id === 'mfg-08')!
    expect(() => commitPart(state, { ...current, partNo: 'DT-5069-008' }, demoUsers.designer, 'Correction')).toThrow(/format/i)
    expect(() => commitPart(state, { ...current, partNo: '5069-001-001' }, demoUsers.designer, 'Correction')).toThrow(/already used/i)
  })
})

describe('existing browser data', () => {
  it('migrates a saved v1 part without losing its file, history, or ID', () => {
    const part = createSeedState().parts.find((item) => item.id === 'mfg-08')!
    const legacyPart = { ...part, machineCode: undefined, partNo: 'DT-5069-008', drawing: { id: 'saved-file', name: 'my-drawing.pdf', type: 'PDF', attachedAt: '2026-09-29T10:00:00.000Z' } }
    const legacy = {
      version: 1, projectName: '5069 · Bolt Press Machine', importedFiles: { MFG: 'old.xlsx' },
      parts: [legacyPart], emails: [], audit: [{ id: 'old-audit', partId: part.id, actor: 'Priya Nair', role: 'Designer', at: '2026-09-29T10:00:00.000Z', reason: 'Attached drawing', changes: [] }],
    }
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(legacy) })
    const migrated = loadState()
    const restored = migrated.parts.find((item) => item.id === part.id)!
    expect(restored.machineCode).toBe('5069')
    expect(restored.partNo).toBe('5069-001-001')
    expect(restored.drawing?.id).toBe('saved-file')
    expect(migrated.audit.some((event) => event.id === 'old-audit')).toBe(true)
    expect(migrated.audit.some((event) => event.partId === part.id && event.actor === 'System migration')).toBe(true)
    expect(migrated.importedFiles['5069'].MFG).toBe('old.xlsx')
  })

  it('upgrades version 2 data: vendors move into state and existing RFQs count per vendor', () => {
    const current = createSeedState()
    const { vendors: _vendors, ...rest } = current
    const legacy = {
      ...rest, version: 2,
      parts: current.parts.map((part) => part.ppc.vendor ? { ...part, ppc: { ...part.ppc, vendor: { ...part.ppc.vendor, rfqSentTo: undefined } } } : part),
      emails: current.emails.map((email) => ({ ...email, mode: undefined })),
    }
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(legacy) })
    const upgraded = loadState()
    expect(upgraded.version).toBe(3)
    expect(upgraded.vendors.map((vendor) => vendor.code)).toEqual(current.vendors.map((vendor) => vendor.code))
    const bearing = upgraded.parts.find((part) => part.id === 'mfg-04')!
    expect(bearing.ppc.vendor?.rfqSentTo).toEqual({ 'VEN-003': '2026-09-26T11:20:00.000Z', 'VEN-005': '2026-09-26T11:20:00.000Z' })
    expect(upgraded.emails.every((email) => email.mode === 'sample')).toBe(true)
  })
})
