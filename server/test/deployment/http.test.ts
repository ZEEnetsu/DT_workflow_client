import type pg from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { testApp, DEV_PASSWORD } from '../support/harness.js'

describe('deployment health and proxy handling', () => {
  it('keeps liveness separate from database readiness and hides API docs', async () => {
    const { app } = await testApp({ env: { API_DOCS_ENABLED: 'false' } })
    try {
      expect((await app.inject('/api/health/live')).statusCode).toBe(200)
      expect((await app.inject('/api/health/ready')).statusCode).toBe(503)
      expect((await app.inject('/api/docs')).statusCode).toBe(404)
      expect((await app.inject('/api/openapi.json')).statusCode).toBe(404)
    } finally { await app.close() }
  })
  it('reports only availability when PostgreSQL fails or migrations are missing', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ ready: true }] })
    const { app } = await testApp({ pool: { query } as unknown as pg.Pool })
    try {
      expect((await app.inject('/api/health/ready')).statusCode).toBe(200)
      query.mockResolvedValueOnce({ rows: [{ ready: false }] })
      expect((await app.inject('/api/health/ready')).statusCode).toBe(503)
      query.mockRejectedValueOnce(new Error('secret-database-details'))
      const response = await app.inject('/api/health/ready')
      expect(response.statusCode).toBe(503)
      expect(response.body).not.toContain('secret-database-details')
      expect(response.headers['cache-control']).toBe('no-store')
    } finally { await app.close() }
  })
  it('uses forwarded client IPs only from a trusted proxy', async () => {
    const { app, accounts } = await testApp({ env: { TRUST_PROXY: '127.0.0.1' } })
    try {
      await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '203.0.113.10' }, payload: { loginId: 'designer', password: DEV_PASSWORD } })
      expect(accounts!.events.events.some(event => event.ip === '203.0.113.10')).toBe(true)
      await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '198.51.100.11', headers: { 'x-forwarded-for': '203.0.113.20' }, payload: { loginId: 'ppc', password: DEV_PASSWORD } })
      expect(accounts!.events.events.some(event => event.ip === '198.51.100.11')).toBe(true)
      expect(accounts!.events.events.some(event => event.ip === '203.0.113.20')).toBe(false)
    } finally { await app.close() }
  })
})
