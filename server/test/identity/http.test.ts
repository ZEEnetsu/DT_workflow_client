import { describe, expect, it } from 'vitest'
import { APP_ORIGIN, DEV_PASSWORD, signIn, testApp } from '../support/harness.js'

describe('auth routes', () => {
  it('accepts the shared demo password for all eight seeded roles', async () => {
    const { app } = await testApp()
    for (const role of ['admin', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
      const response = await app.inject({ method: 'GET', url: '/api/auth/me', headers: await signIn(app, role) })
      expect(response.statusCode).toBe(200)
      expect(response.json().workspaces).toContainEqual(expect.objectContaining({ path: `/${role}` }))
    }
  })
  it('signs in with a secure session cookie and returns the role dashboard', async () => {
    const { app } = await testApp()
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'designer', password: DEV_PASSWORD } })
    expect(response.statusCode).toBe(200)
    const cookie = response.cookies.find((item) => item.name === 'dt_session')!
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' })
    expect(response.json()).toMatchObject({ user: { loginId: 'designer', roles: ['designer'] }, workspaces: [{ key: 'designer', path: '/designer' }], comingSoon: [] })
    expect(response.json().permissions).toContain('parts.design:write')
  })

  it('answers /me with the cookie, 401 without it, and logout ends the session', async () => {
    const { app } = await testApp()
    expect((await app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401)
    const ppc = await signIn(app, 'ppc')
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: ppc })
    expect(me.json()).toMatchObject({ user: { loginId: 'ppc' }, workspaces: [{ key: 'ppc', path: '/ppc' }] })
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: ppc })).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: ppc })).statusCode).toBe(401)
  })

  it('does not renew the session for reads a hidden tab makes on its own', async () => {
    const { app, accounts } = await testApp()
    const ppc = await signIn(app, 'ppc')
    accounts!.clock.advanceMinutes(7 * 60)
    const background = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { ...ppc, 'x-background': '1' } })
    expect(background.statusCode).toBe(200)
    expect(background.cookies.find((item) => item.name === 'dt_session')).toBeUndefined()
    // Any other value, or a person's own read, renews as before.
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { ...ppc, 'x-background': 'yes' } })).cookies.find((item) => item.name === 'dt_session')?.expires).toBeInstanceOf(Date)
  })

  it('gives unfinished roles a protected blank route', async () => {
    const { app } = await testApp()
    const mechanist = await signIn(app, 'mechanist')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: mechanist })).json()).toMatchObject({ permissions: [], workspaces: [{ path: '/mechanist' }], comingSoon: [{ role: 'mechanist', label: 'Mechanist' }] })
  })

  it('returns 423 once the account is locked', async () => {
    const { app } = await testApp()
    const statuses = []
    for (let attempt = 0; attempt < 6; attempt++) {
      statuses.push((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'ppc', password: 'wrong-password' } })).statusCode)
    }
    expect(statuses).toEqual([401, 401, 401, 401, 423, 423])
  })

  it('validates the request body', async () => {
    const { app } = await testApp()
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'ppc' } })
    expect(response.statusCode).toBe(400)
    expect(response.json().code).toBe('invalid')
  })

  it('rejects signed-in changes from a foreign origin', async () => {
    const { app } = await testApp()
    const ppc = await signIn(app, 'ppc')
    const foreign = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...ppc, origin: 'https://evil.example' } })
    expect([foreign.statusCode, foreign.json().error]).toEqual([403, 'Request origin is not allowed.'])
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...ppc, origin: APP_ORIGIN } })).statusCode).toBe(204)
  })
})

describe('admin routes', () => {
  it('lets Admin manage users and keeps Designer and PPC out', async () => {
    const { app } = await testApp()
    for (const loginId of ['designer', 'ppc']) {
      const session = await signIn(app, loginId)
      const response = await app.inject({ method: 'GET', url: '/api/admin/users', headers: session })
      expect([response.statusCode, response.json().error]).toEqual([403, 'Missing permission: users:read.'])
    }
    const admin = await signIn(app, 'admin')
    expect((await app.inject({ method: 'GET', url: '/api/admin/users', headers: admin })).json()).toHaveLength(8)
    const created = await app.inject({ method: 'POST', url: '/api/admin/users', headers: admin, payload: { loginId: 'neha', displayName: 'Neha Joshi', roles: ['mechanist'] } })
    expect(created.statusCode).toBe(201)
    const { id } = created.json()
    const roles = await app.inject({ method: 'PUT', url: `/api/admin/users/${id}/roles`, headers: admin, payload: { roles: ['ppc'] } })
    expect(roles.json().roles).toEqual(['ppc'])
    const neha = await signIn(app, 'neha')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: neha })).json().workspaces).toEqual([{ key: 'ppc', label: 'PPC', path: '/ppc' }])
    const disabled = await app.inject({ method: 'PUT', url: `/api/admin/users/${id}/status`, headers: admin, payload: { status: 'disabled' } })
    expect(disabled.json().status).toBe('disabled')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: neha })).statusCode).toBe(401)
    const reset = await app.inject({ method: 'POST', url: `/api/admin/users/${id}/reset-password`, headers: admin })
    expect(reset.statusCode).toBe(200)
  })

  it('publishes the role matrix and rejects unknown roles', async () => {
    const { app } = await testApp()
    const admin = await signIn(app, 'admin')
    const matrix = (await app.inject({ method: 'GET', url: '/api/admin/roles', headers: admin })).json()
    expect(matrix.find((row: { role: string }) => row.role === 'ppc').permissions).toContain('orders:send')
    const bad = await app.inject({ method: 'POST', url: '/api/admin/users', headers: admin, payload: { loginId: 'x-user', displayName: 'X', roles: ['owner'] } })
    expect(bad.statusCode).toBe(400)
  })
})

describe('without a database', () => {
  it('answers account routes with 503 while mail keeps working', async () => {
    const { app } = await testApp({ withIdentity: false })
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'ppc', password: DEV_PASSWORD } })
    expect(response.statusCode).toBe(503)
    expect(response.json().error).toMatch(/DATABASE_URL/)
    expect((await app.inject({ method: 'GET', url: '/api/mail/status' })).statusCode).toBe(200)
  })
})

describe('API documentation', () => {
  it('serves the OpenAPI description used for typed client hooks', async () => {
    const { app } = await testApp()
    const spec = (await app.inject({ method: 'GET', url: '/api/openapi.json' })).json()
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(['/api/auth/login', '/api/auth/me', '/api/admin/users', '/api/mail/rfq']))
    expect(spec.components.securitySchemes.session).toMatchObject({ type: 'apiKey', in: 'cookie', name: 'dt_session' })
  })
})
