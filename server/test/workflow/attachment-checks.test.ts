import { describe, expect, it, vi } from 'vitest'
import { samplePreview } from '../../src/modules/workflow/application/sample-previews.js'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { multipart, signIn, testApp } from '../support/harness.js'
import { pdfFixture } from '../support/pdf-fixture.js'
import { workflowPool } from '../support/workflow-pool.js'

const stored = vi.hoisted(() => vi.fn(async () => 'attachments/00000000-0000-4000-8000-000000000001'))
vi.mock('../../src/modules/workflow/infrastructure/private-files.js', () => ({ putPrivate: stored, getPrivate: vi.fn() }))

const part = (id: string, machineCode: string): PartRecord => ({
  id, machineCode, kind: 'MFG', partNo: `${machineCode}-001-001`, partName: 'Plate', assemblyName: 'Frame', priority: 'High', quantity: 1,
  material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', revision: 0, ppc: { route: 'Unassigned' },
})
/** Model 5069 has a published order; model 5080's only order is still a Draft. */
const world = () => ({ ...emptyState(), machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' as const }, { code: '5080', name: 'Draft press', status: 'Draft' as const }], parts: [part('p1', '5069'), part('q1', '5080')] })

async function setup() {
  stored.mockClear()
  const database = workflowPool(world())
  const { app } = await testApp({ pool: database.pool })
  const headers = await signIn(app, 'designer')
  const upload = async (id: string, query: string, name: string, content: Buffer) => {
    const form = await multipart({}, [{ field: 'file', name, content }])
    return app.inject({ method: 'POST', url: `/api/parts/${id}/attachments?${query}`, headers: { ...form.headers, ...headers }, payload: form.payload })
  }
  return { app, database, upload }
}

describe('drawing, STEP and picture uploads', () => {
  it('refuses files whose name or content is not what they claim, before storing anything', async () => {
    const { app, database, upload } = await setup()
    try {
      const refusals: [string, string, Buffer, string][] = [
        ['type=PDF&revision=0', '5069-001-001.pdf', Buffer.from('%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\n%%EOF\n'), 'This PDF contains scripts, attached files or interactive forms. Print it to a plain PDF, then upload it.'],
        ['type=PDF&revision=0', '5069-001-001.pdf', Buffer.from('%PDF-1.4\ntrailer << /Encrypt 3 0 R >>\n%%EOF\n'), 'This PDF is password-protected. Save a copy without a password, then upload it.'],
        ['type=PDF&revision=0', '5069-001-001.pdf', pdfFixture().subarray(0, 200), 'This PDF is incomplete. Export it again, then upload it.'],
        ['type=PDF&revision=0', 'plate.png', pdfFixture(), 'Choose a .pdf file.'],
        ['type=STEP&revision=0', '5069-001-001.step', Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\n'), 'This STEP file is incomplete. Export it again, then upload it.'],
        ['type=IMAGE&revision=0', 'plate.jpg', samplePreview('Plate'), 'This picture is a PNG file named .jpg. Rename it to .png, then upload it.'],
        ['type=IMAGE&revision=0', 'plate.png', Buffer.from('GIF89a not a picture'), 'This file is not a PNG or JPEG picture.'],
        ['type=PDF&revision=0&extra=1', '5069-001-001.pdf', pdfFixture(), 'Unrecognized key: "extra"'],
        ['type=DOC&revision=0', '5069-001-001.pdf', pdfFixture(), 'Choose PDF, STEP, DXF or IMAGE.'],
        ['type=PDF&revision=x', '5069-001-001.pdf', pdfFixture(), 'A current part revision is required.'],
        ['type=PDF&revision=0&reason=x', '5069-001-001.pdf', pdfFixture(), 'Write a short reason in words (at least 4 characters).'],
        ['type=PDF&revision=0', 'base plate.pdf', pdfFixture(), 'The file name must start with the part number 5069-001-001, e.g. 5069-001-001.pdf.'],
        ['type=STEP&revision=0', '5069-001-002.step', Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'), 'The file name must start with the part number 5069-001-001, e.g. 5069-001-001.step.'],
      ]
      for (const [query, name, content, error] of refusals) {
        const response = await upload('p1', query, name, content)
        expect(response.statusCode, `${query} ${name}`).toBe(400)
        expect(response.json().error).toContain(error)
      }
      expect(stored).not.toHaveBeenCalled()
      expect(database.getEvents()).toEqual([])
    } finally { await app.close() }
  })

  it('stores a clean file under its cleaned name and asks for a real reason to replace it', async () => {
    const { app, database, upload } = await setup()
    try {
      const first = await upload('p1', 'type=PDF&revision=0', ' 5069-001-001.pdf', pdfFixture())
      expect(first.statusCode, first.body).toBe(200)
      expect(first.json().attachment.name).toBe('5069-001-001.pdf')
      expect((await upload('p1', 'type=PDF&revision=1', '5069-001-001-b.pdf', pdfFixture())).json().error).toBe('Enter a reason before replacing this file.')
      expect((await upload('p1', 'type=PDF&revision=1&reason=Revision%20B%20drawing', '5069-001-001-b.pdf', pdfFixture())).statusCode).toBe(200)
      expect(database.getState().audit[0]).toMatchObject({ reason: 'Revision B drawing', changes: [{ field: 'drawing', before: '5069-001-001.pdf', after: '5069-001-001-b.pdf' }] })
    } finally { await app.close() }
  })

  it('accepts files only for models with a published order', async () => {
    const { app, upload } = await setup()
    try {
      const response = await upload('q1', 'type=PDF&revision=0', '5069-001-001.pdf', pdfFixture())
      expect(response.statusCode).toBe(404)
      expect(response.json().error).toBe('Publish the project before attaching files.')
      expect(stored).not.toHaveBeenCalled()
    } finally { await app.close() }
  })
})
