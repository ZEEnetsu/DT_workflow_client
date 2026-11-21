import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const existing = (partNo: string, assemblyName: string, kind: 'MFG' | 'STD' = 'MFG'): PartRecord => ({ id: partNo, machineCode: '5069', kind, partNo, partName: 'Plate', assemblyName, priority: 'Normal', quantity: 1, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' }, revision: 1 })
const state = (): WorkflowState => ({
  ...emptyState(),
  machines: [{ code: '5069', name: 'Bolt Press', status: 'Active' }, { code: '5070', name: 'Draft machine', status: 'Draft' }],
  parts: [existing('5069-001-001', 'Base frame'), existing('5069-001-004', 'Base frame', 'STD'), existing('5069-002-001', 'Press head')],
})
const body = { kind: 'MFG', partNo: '5069-001-005', partName: 'Guide pin', assemblyName: 'base frame', priority: 'Urgent', quantity: 4, material: 'EN24', hardening: 'HRC 45', surfaceTreatment: '', drawnBy: 'Priya' }

describe('adding a single part', () => {
  it('records the Director as actor when working in the Designer sheet', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      expect((await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: director, payload: { role: 'designer' } })).statusCode).toBe(200)
      const response = await app.inject({ method: 'POST', url: '/api/machines/5069/parts', headers: director, payload: body })
      expect(response.statusCode, response.body).toBe(200)
      expect(database.getState().audit[0]).toMatchObject({ actor: 'director user', role: 'Designer' })
      expect((await app.inject({ url: '/api/projects', headers: director })).statusCode).toBe(403)
    } finally { await app.close() }
  })
  it('lets Designer and Director add parts and see assemblies, nobody else', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      let next = 5
      for (const role of ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        const allowed = role === 'director' || role === 'designer'
        expect((await app.inject({ url: '/api/machines/5069/assemblies', headers })).statusCode).toBe(allowed ? 200 : 403)
        const response = await app.inject({ method: 'POST', url: '/api/machines/5069/parts', headers, payload: { ...body, partNo: `5069-001-00${next}` } })
        expect(response.statusCode).toBe(allowed ? 200 : 403)
        if (allowed) next++
      }
    } finally { await app.close() }
  })

  it('suggests the next free numbers across MFG and STD', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const list = (await app.inject({ url: '/api/machines/5069/assemblies', headers: await signIn(app, 'director') })).json()
      expect(list).toEqual({ assemblies: [{ code: '001', name: 'Base frame', nextPartNo: '5069-001-005' }, { code: '002', name: 'Press head', nextPartNo: '5069-002-002' }], nextAssemblyCode: '003' })
      expect((await app.inject({ url: '/api/machines/5070/assemblies', headers: await signIn(app, 'director') })).statusCode).toBe(404)
    } finally { await app.close() }
  })

  it('adds a part like an import row: same rules, history, notice, then normal sheet edits', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const director = await signIn(app, 'director')
      const response = await app.inject({ method: 'POST', url: '/api/machines/5069/parts', headers: director, payload: body })
      expect(response.statusCode).toBe(200)
      const part = response.json().part
      // The assembly keeps its stored spelling; the new part starts unrouted at revision 1.
      expect(part).toMatchObject({ partNo: '5069-001-005', assemblyName: 'Base frame', kind: 'MFG', hardening: 'HRC 45', ppc: { route: 'Unassigned' }, revision: 1 })
      const saved = database.getState()
      expect(saved.parts).toHaveLength(3)
      expect(saved.stdCatalog).toEqual([expect.objectContaining({ partNo: '5069-001-004' })])
      expect(saved.machines[0].codeLocked).toBe(true)
      expect(saved.importedFiles['5069']).toBeUndefined()
      expect(saved.audit[0]).toMatchObject({ partId: part.id, role: 'Director', changes: [{ field: 'Part added', after: '5069-001-005' }] })
      expect(database.getEvents()).toHaveLength(1)
      expect(database.getNotifications()).toMatchObject([{ role: 'designer', type: 'parts-added', link: '/designer', title: 'Parts added to Model 5069 · Bolt Press' }])
      expect(database.getNotifications()[0].body).toBe('director user added 1 part (5069-001-005). Attach PDF drawings to the MFG parts.')

      // A second part the same day refreshes the same notice.
      await app.inject({ method: 'POST', url: '/api/machines/5069/parts', headers: director, payload: { ...body, kind: 'MFG', partNo: '5069-003-001', assemblyName: 'Guard' } })
      expect(database.getNotifications()).toHaveLength(1)
      expect(database.getNotifications()[0].body).toContain('2 parts (5069-001-005, 5069-003-001)')
      expect(database.getState().parts.find((item) => item.partNo === '5069-003-001')).toMatchObject({ kind: 'MFG' })

      // The Designer sees the Director's addition in history and edits the part like any other.
      const designer = await signIn(app, 'designer')
      const workspace = (await app.inject({ url: '/api/workspace', headers: designer })).json()
      expect(workspace.audit.some((event: { partId: string; role: string }) => event.partId === part.id && event.role === 'Director')).toBe(true)
      // Like any saved part, overwriting its values needs a reason.
      const edit = (reason: string) => app.inject({ method: 'POST', url: '/api/parts/batch', headers: designer, payload: { sheet: 'Designer', parts: [{ ...part, partName: 'Guide pin, long' }], reason } })
      expect((await edit('')).json().error).toBe('Enter a reason before correcting partName on 5069-001-005.')
      expect((await edit('Name clarified')).statusCode).toBe(200)
      // The model's part changes, and with it the order's copy.
      expect(database.getState().designParts!.find((item) => item.id === part.id)).toMatchObject({ partName: 'Guide pin, long', revision: 2 })
      expect(database.getState().parts.find((item) => item.designId === part.id)).toMatchObject({ partName: 'Guide pin, long', revision: 2 })
    } finally { await app.close() }
  })

  it.each([
    [{ ...body, partName: '' }, 400, 'Part name is required.'],
    [{ ...body, priority: 'Low' }, 400, 'Choose Urgent, High or Normal.'],
    [{ ...body, quantity: 0 }, 400, 'Quantity must be from 1 to 1,00,000.'],
    [{ ...body, quantity: 2.5 }, 400, 'Quantity must be a whole number.'],
    [{ ...body, quantity: 100_001 }, 400, 'Quantity must be from 1 to 1,00,000.'],
    [{ ...body, partNo: '5070-001-001' }, 400, 'Part number must start with 5069, the selected model.'],
    [{ ...body, partNo: '5069-1-5' }, 400, 'Use the 5069-001-001 format'],
    [{ ...body, partName: 'x'.repeat(121) }, 400, 'Part name can be at most 120 characters.'],
    [{ ...body, material: 'EN\u200b24' }, 400, 'Material contains hidden characters. Retype it.'],
    [{ ...body, drawnBy: 'y'.repeat(81) }, 400, 'Drawn by can be at most 80 characters.'],
    [{ ...body, priority: 'urgent' }, 400, 'Choose Urgent, High or Normal.'],
    [{ ...body, partNo: '5069-001-004' }, 409, 'already exists'],
    [{ ...body, assemblyName: 'Rotor' }, 400, 'Assembly 001 is "Base frame"'],
    [{ ...body, partNo: '5069-004-001', assemblyName: 'Press head' }, 400, 'already uses assembly number 002'],
    [{ ...body, extra: 'x' }, 400, ''],
  ])('rejects invalid parts without storing them (%#)', async (payload, status, message) => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const response = await app.inject({ method: 'POST', url: '/api/machines/5069/parts', headers: await signIn(app, 'designer'), payload })
      expect(response.statusCode).toBe(status)
      expect(response.json().error).toContain(message)
      expect(database.getState().parts).toHaveLength(3)
      expect(database.getEvents()).toHaveLength(0)
    } finally { await app.close() }
  })

  it('refuses parts on an unpublished project', async () => {
    const database = workflowPool(state())
    const { app } = await testApp({ pool: database.pool })
    try {
      const response = await app.inject({ method: 'POST', url: '/api/machines/5070/parts', headers: await signIn(app, 'designer'), payload: { ...body, partNo: '5070-001-001' } })
      expect(response.statusCode).toBe(404)
      expect(response.json().error).toBe('Publish the project before adding parts.')
    } finally { await app.close() }
  })
})
