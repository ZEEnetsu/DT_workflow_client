import { describe, expect, it, vi } from 'vitest'
import type { Attachment, Part } from '../../domain/types'
import type { CellValue } from '../../state/store'
import { firstUploadIssue, pendingUploads, savedSummary, uploadAll, withoutSaved } from './upload-sequence'

const part = (id: string, partNo: string): Part => ({
  id, machineCode: '5069', kind: 'MFG', partNo, partName: 'Plate', assemblyName: 'Frame', priority: 'Normal', quantity: 1, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 3,
})
const pdf = (name: string) => new File(['%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'], name)
const columns = [
  { key: 'partName', label: 'Part name' },
  {
    key: 'drawing', label: 'PDF drawing', fileType: 'PDF' as const, get: (item: Part) => item.drawing?.name ?? '',
    attach: (item: Part, attachment: Attachment) => ({ ...item, drawing: attachment }), removeBlocked: () => null,
  },
]
const a = part('a', '5069-001-001'), b = part('b', '5069-001-002')
const rows: { original: Part; row: Record<string, CellValue> }[] = [{ original: a, row: { partName: 'Base plate', drawing: pdf('5069-001-001 a.pdf') } }, { original: b, row: { drawing: pdf('5069-001-002 b.pdf') } }]
const noRemove = vi.fn(async () => ({ revision: 0 }))

describe('Designer Save all with files', () => {
  it('lists every pending file in apply order and checks them all before the first upload', async () => {
    const uploads = pendingUploads(rows, columns)
    expect(uploads.map((item) => [item.partNo, item.label, item.file?.name])).toEqual([['5069-001-001', 'PDF drawing', '5069-001-001 a.pdf'], ['5069-001-002', 'PDF drawing', '5069-001-002 b.pdf']])
    expect(await firstUploadIssue(uploads)).toBeUndefined()
    const bad = pendingUploads([rows[0], { original: b, row: { drawing: new File(['not a pdf'], '5069-001-002 b.pdf') } }], columns)
    expect(await firstUploadIssue(bad)).toBe('5069-001-002 · PDF drawing: This file is not a PDF. Export the drawing as a PDF, then upload it.')
  })

  it('carries each new attachment and revision onto its part', async () => {
    const upload = vi.fn(async (item: { file: File }, current: Part) => ({ attachment: { id: `id-${item.file.name}`, name: item.file.name, type: 'PDF' as const, attachedAt: '' }, revision: (current.revision ?? 0) + 1 }))
    const result = await uploadAll([a, b], pendingUploads(rows, columns), columns, upload, noRemove)
    expect(result.error).toBeUndefined()
    expect(result.parts.map((item) => [item.drawing?.name, item.revision])).toEqual([['5069-001-001 a.pdf', 4], ['5069-001-002 b.pdf', 4]])
    expect(upload.mock.calls.map(([, current]) => current.revision)).toEqual([3, 3])
    expect(noRemove).not.toHaveBeenCalled()
  })

  it('deletes a saved file whose cell was cleared, and ignores a cleared cell that had none', async () => {
    const saved = { ...a, drawing: { id: 'old', name: 'old.pdf', type: 'PDF' as const, attachedAt: '' } }
    const cleared: typeof rows = [{ original: saved, row: { drawing: '' } }, { original: b, row: { drawing: '' } }]
    const uploads = pendingUploads(cleared, columns)
    expect(uploads).toEqual([{ partId: 'a', partNo: '5069-001-001', key: 'drawing', label: 'PDF drawing', type: 'PDF' }])
    expect(await firstUploadIssue(uploads)).toBeUndefined()
    const remove = vi.fn(async (_item: unknown, current: Part) => ({ revision: (current.revision ?? 0) + 1 }))
    const upload = vi.fn()
    const result = await uploadAll([a, b], uploads, columns, upload, remove)
    expect(upload).not.toHaveBeenCalled()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(result.parts.map((item) => [item.drawing, item.revision])).toEqual([[undefined, 4], [undefined, 3]])
    expect(savedSummary(result.saved)).toBe('PDF drawing for 5069-001-001')
  })

  it('reports which files went in when a later upload fails, and keeps only the rest pending', async () => {
    const upload = vi.fn(async (item: { file: File }) => {
      if (item.file.name === '5069-001-002 b.pdf') throw new Error('5069-001-002 changed after you opened it. Refresh the list.')
      return { attachment: { id: 'id-a', name: 'a.pdf', type: 'PDF' as const, attachedAt: '' }, revision: 4 }
    })
    const uploads = pendingUploads(rows, columns)
    const result = await uploadAll([a, b], uploads, columns, upload, noRemove)
    expect((result.error as Error).message).toContain('changed after you opened it')
    expect(savedSummary(result.saved)).toBe('PDF drawing for 5069-001-001')
    const patches = { a: rows[0].row, b: rows[1].row }
    // The stored file leaves the draft; the text edit and the file that failed stay for the next Save all.
    expect(withoutSaved(patches, result.saved)).toEqual({ a: { partName: 'Base plate' }, b: rows[1].row })
  })
})
