import type pg from 'pg'
import { describe, expect, it } from 'vitest'
import { emptyState, type PartRecord } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'

const part = (kind: 'MFG' | 'STD', drawn: boolean): PartRecord => ({
  id: `${kind}-${drawn}`, machineCode: '5069', kind, partNo: `5069-001-00${kind === 'MFG' ? drawn ? '1' : '2' : '3'}`,
  partName: 'Plate', assemblyName: 'Frame', priority: 'High', quantity: 1, material: 'EN8',
  hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' },
  ...(drawn ? { drawing: { id: 'file-1', name: 'plate.pdf', type: 'PDF' as const, attachedAt: '2026-10-01T00:00:00Z' } } : {}),
})

describe('workflow API access', () => {
  const pool = { query: async () => ({ rows: [{ data: { ...emptyState(), machines: [{ code: '5069', name: 'Test machine', status: 'Active' }], parts: [part('MFG', true), part('MFG', false), part('STD', false)] }, version: 1 }] }) } as unknown as pg.Pool

  it('requires a session and prevents blank roles and the Developer from reading parts', async () => {
    const { app } = await testApp({ pool })
    expect((await app.inject({ method: 'GET', url: '/api/workspace' })).statusCode).toBe(401)
    for (const role of ['developer', 'director', 'mechanist', 'quality', 'assembly', 'electrical']) {
      const response = await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, role) })
      expect(response.statusCode).toBe(403)
    }
  })

  it('filters Designer and PPC reads to their own fields and rows', async () => {
    const { app } = await testApp({ pool })
    const designer = (await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'designer') })).json()
    // The Designer reads the model's parts list, never an order's planning.
    expect(designer.parts).toEqual([])
    expect(designer.designParts).toHaveLength(2)
    expect(designer).not.toHaveProperty('stdCatalog')
    expect(designer).not.toHaveProperty('stdLines')
    expect(designer).not.toHaveProperty('stdDispatches')
    expect(designer.vendors).toEqual([])
    expect(designer.designParts[0].ppc).toEqual({ route: 'Unassigned' })
    expect(designer.models).toEqual([{ code: '5069', name: 'Test machine', serialPrefix: 'TM', status: 'Active', openOrders: ['5069'] }])
    const ppc = (await app.inject({ method: 'GET', url: '/api/workspace', headers: await signIn(app, 'ppc') })).json()
    expect(ppc.parts.map((item: PartRecord) => item.id)).toEqual(['MFG-true'])
    // The MFG part without a drawing is counted for PPC but not sent; STD parts are never counted.
    expect(ppc.awaitingDrawings).toEqual({ '5069': 1 })
  })

  it('rejects non-PPC mail and non-Designer import before touching data', async () => {
    const { app } = await testApp({ pool })
    const designer = await signIn(app, 'designer')
    const ppc = await signIn(app, 'ppc')
    expect((await app.inject({ method: 'POST', url: '/api/mail/rfq', headers: designer, payload: { partId: 'MFG-true' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/machines/5069/imports/preview?kind=MFG', headers: ppc })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/mail/rfq', headers: { ...ppc, origin: 'https://foreign.example' }, payload: { partId: 'MFG-true' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://foreign.example' }, payload: { loginId: 'ppc', password: 'incorrect' } })).statusCode).toBe(403)
  })

  it('limits sample workbook downloads to Designers', async () => {
    const { app } = await testApp({ pool })
    expect((await app.inject({ method: 'GET', url: '/api/imports/samples/5069/MFG' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/imports/samples/5069/MFG', headers: await signIn(app, 'ppc') })).statusCode).toBe(403)
    const designer = await signIn(app, 'designer')
    const response = await app.inject({ method: 'GET', url: '/api/imports/samples/5069/MFG', headers: designer })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-disposition']).toContain('Denso-5069-MFG-sample.xlsx')
    expect(response.headers['content-type']).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect((await app.inject({ method: 'GET', url: '/api/imports/samples/5071/MFG', headers: designer })).statusCode).toBe(404)
  })
})
