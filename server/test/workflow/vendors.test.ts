import { describe, expect, it } from 'vitest'
import { emptyState } from '../../src/modules/workflow/application/state.js'
import { signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const fields = { name: 'Precision Works', email: 'sales@precision.example', phone: '+91 98765 43210', city: 'Pune', address: 'Industrial Estate', gstNumber: '' }

describe('Director vendor management', () => {
  it('enforces permissions for all eight roles, including direct requests and foreign origins', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      expect((await app.inject({ method: 'GET', url: '/api/vendors' })).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', payload: fields })).statusCode).toBe(401)
      for (const role of ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
        const headers = await signIn(app, role)
        expect((await app.inject({ method: 'GET', url: '/api/vendors', headers })).statusCode).toBe(['director', 'ppc'].includes(role) ? 200 : 403)
        expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: fields })).statusCode).toBe(role === 'director' ? 200 : 403)
        expect((await app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers, payload: { email: 'new@vendor.example', phone: '', revision: 0, reason: 'Contact correction' } })).statusCode).toBe(role === 'director' ? 200 : 403)
      }
      const director = await signIn(app, 'director')
      expect((await app.inject({ method: 'GET', url: '/api/workspace', headers: director })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers: { ...director, origin: 'https://foreign.example' }, payload: fields })).statusCode).toBe(403)
    } finally { await app.close() }
  })

  it('generates unique immutable codes concurrently and exposes new vendors to PPC without seeding machines', async () => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const results = await Promise.all(['One', 'Two'].map((name) => app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, name } })))
      expect(results.map((response) => response.statusCode)).toEqual([200, 200])
      expect(new Set(results.map((response) => response.json().code)).size).toBe(2)
      expect(results.map((response) => response.json().code).sort()).toEqual(['VEN-008', 'VEN-009'])
      expect(database.getState().machines).toEqual([])
      expect(database.getEvents()).toHaveLength(2)
      expect(database.getState().audit[0]).toMatchObject({ actor: 'director user', role: 'Director', reason: '' })
      const directorList = (await app.inject({ method: 'GET', url: '/api/vendors', headers })).json()
      expect(directorList.history).toHaveLength(2)
      const ppcList = (await app.inject({ method: 'GET', url: '/api/vendors', headers: await signIn(app, 'ppc') })).json()
      expect(ppcList.vendors).toHaveLength(9)
      expect(ppcList.history).toEqual([])
      expect((await app.inject({ method: 'POST', url: '/api/vendors', headers, payload: { ...fields, code: 'VEN-008' } })).statusCode).toBe(400)
    } finally { await app.close() }
  })

  it('allows initial contacts, requires reasons for overwrites and clearing, and rejects stale edits', async () => {
    const initial = emptyState()
    initial.emails = [{ id: 'old', vendorCode: 'VEN-001', to: 'original@example.com', body: 'Historical message' }]
    const database = workflowPool(initial)
    const { app } = await testApp({ pool: database.pool })
    try {
      const headers = await signIn(app, 'director')
      const email = String(initial.vendors[0].email)
      const patch = (payload: unknown) => app.inject({ method: 'PATCH', url: '/api/vendors/VEN-001', headers, payload: payload as object })
      expect((await patch({ email, phone: fields.phone, revision: 0 })).statusCode).toBe(200)
      expect((await patch({ email: fields.email, phone: fields.phone, revision: 1 })).statusCode).toBe(400)
      expect((await patch({ email, phone: '', revision: 1 })).statusCode).toBe(400)
      expect((await patch({ email: fields.email, phone: fields.phone, revision: 1, reason: 'Correct recipient' })).statusCode).toBe(200)
      expect((await patch({ email, phone: fields.phone, revision: 1, reason: 'Stale copy' })).statusCode).toBe(409)
      expect(database.getState().emails).toEqual(initial.emails)
      expect(database.getState().audit).toHaveLength(2)
    } finally { await app.close() }
  })

  it.each([{ ...fields, name: '' }, { ...fields, email: 'bad' }, { ...fields, phone: 'abc' }, { ...fields, address: 'a'.repeat(501) }])('validates vendor input without storing invalid records', async (payload) => {
    const database = workflowPool(emptyState())
    const { app } = await testApp({ pool: database.pool })
    try {
      const response = await app.inject({ method: 'POST', url: '/api/vendors', headers: await signIn(app, 'director'), payload })
      expect(response.statusCode).toBe(400)
      expect(database.getState().vendors).toHaveLength(7)
      expect(database.getEvents()).toHaveLength(0)
    } finally { await app.close() }
  })
})
