import { describe, expect, it, vi } from 'vitest'
import { MAX_DRAWING_BYTES } from '../../src/shared/http/attachment-upload.js'
import { MAX_WORKBOOK_BYTES, MAX_PICTURE_BYTES } from '../../src/modules/workflow/application/import-workbook.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const stored = vi.hoisted(() => vi.fn(async () => 'attachments/00000000-0000-4000-8000-000000000001'))
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: stored, getPrivate: vi.fn() }))

const part: PartRecord = {
  id: 'test-part', machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Plate',
  assemblyName: 'Frame', priority: 'High', quantity: 1, material: 'EN8', hardening: '',
  surfaceTreatment: '', drawnBy: '', revision: 0, ppc: { route: 'Unassigned' },
}
/** A file of exactly `size` bytes that opens and closes like a real PDF or STEP file. */
function content(type: string, size: number) {
  const buffer = Buffer.alloc(size, 32)
  buffer.write(type === 'PDF' ? '%PDF-1.4\n' : 'ISO-10303-21;\n')
  const end = type === 'PDF' ? '%%EOF\n' : 'END-ISO-10303-21;\n'
  buffer.write(end, size - end.length)
  return buffer
}

describe('server drawing upload limits', () => {
  it.each(['PDF', 'STEP'] as const)('enforces %s size before storage and accepts exactly 50 KB', async (type) => {
    stored.mockClear()
    const db = workflowPool({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }], parts: [part] })
    const { app } = await testApp({ pool: db.pool })
    try {
      const auth = await signIn(app, 'designer')
      const send = async (size: number) => {
        const form = await multipart({}, [{ field: 'file', name: type === 'PDF' ? 'plate.pdf' : 'plate.stp', content: content(type, size) }])
        return app.inject({ method: 'POST', url: `/api/parts/test-part/attachments?type=${type}&reason=Drawing&revision=0`, ...form, headers: { ...form.headers, ...auth } })
      }
      const rejected = await send(MAX_DRAWING_BYTES + 1)
      expect(rejected.statusCode).toBe(400)
      expect(rejected.json().error).toContain('50 KB')
      expect(stored).not.toHaveBeenCalled()
      expect(db.getState().parts[0].revision).toBe(0)
      const accepted = await send(MAX_DRAWING_BYTES)
      expect(accepted.statusCode).toBe(200)
      expect(stored).toHaveBeenCalledOnce()
      expect(stored.mock.calls[0]).toEqual([expect.any(Buffer), 'attachments', type === 'PDF' ? 'pdf' : 'stp'])
      // The file lands on the model's part and on the open order's copy.
      expect(db.getState().parts[0].revision).toBe(1)
      expect(db.getState().designParts![0]).toMatchObject({ id: 'test-part', revision: 1, [type === 'PDF' ? 'drawing' : 'step']: { name: type === 'PDF' ? 'plate.pdf' : 'plate.stp' } })
    } finally { await app.close() }
  })

  it('blocks oversized legacy migration files', async () => {
    stored.mockClear()
    const db = workflowPool(emptyState())
    const { app } = await testApp({ pool: db.pool })
    try {
      const form = await multipart({ payload: '{}' }, [{ field: 'file:test-part:PDF', name: 'plate.pdf', content: content('PDF', MAX_DRAWING_BYTES + 1) }])
      const response = await app.inject({ method: 'POST', url: '/api/setup/migration/preview', ...form, headers: { ...form.headers, ...await signIn(app, 'admin') } })
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toContain('50 KB')
      expect(stored).not.toHaveBeenCalled()
    } finally { await app.close() }
  })

  it('retains independent Excel and image limits', () => {
    expect(MAX_WORKBOOK_BYTES).toBe(25 * 1024 * 1024)
    expect(MAX_PICTURE_BYTES).toBe(5 * 1024 * 1024)
  })
})
