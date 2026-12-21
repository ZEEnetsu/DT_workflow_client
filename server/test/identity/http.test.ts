import { describe, expect, it } from 'vitest'
import { APP_ORIGIN, DEV_PASSWORD, signIn, testApp } from '../support/harness.js'

describe('auth routes', () => {
  it('limits Director role switching to the selected workspace and persists it in the session', async () => {
    const { app } = await testApp()
    const director = await signIn(app, 'director')
    const ppc = await signIn(app, 'ppc')
    const put = (headers: Record<string, string>, role: string) => app.inject({ method: 'PUT', url: '/api/auth/active-role', headers, payload: { role } })
    expect((await put(ppc, 'designer')).statusCode).toBe(403)
    expect((await put(director, 'developer')).statusCode).toBe(400)
    const switched = await put(director, 'ppc')
    expect(switched.statusCode, switched.body).toBe(200)
    expect(switched.json()).toMatchObject({ user: { loginId: 'director', roles: ['director'] }, activeRole: 'ppc', workspaces: [{ key: 'ppc' }] })
    expect(switched.json().permissions).not.toContain('projects:read')
    expect((await app.inject({ url: '/api/auth/me', headers: director })).json().activeRole).toBe('ppc')
    expect((await put(director, 'director')).json().permissions).toContain('projects:read')
    await app.close()
  })
  it('accepts the shared demo password for all eight seeded roles', async () => {
    const { app } = await testApp()
    for (const role of ['developer', 'director', 'designer', 'ppc', 'mechanist', 'quality', 'assembly', 'electrical']) {
      const response = await app.inject({ method: 'GET', url: '/api/auth/me', headers: await signIn(app, role) })
      expect(response.statusCode).toBe(200)
      expect(response.json().workspaces).toContainEqual(expect.objectContaining({ path: role === 'mechanist' ? '/floor' : `/${role}` }))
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

  it('gives Mechanist the shared Job Floor route', async () => {
    const { app } = await testApp()
    const mechanist = await signIn(app, 'mechanist')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: mechanist })).json()).toMatchObject({ permissions: ['drawings:read', 'shopfloor:read', 'shopfloor:write'], workspaces: [{ path: '/floor' }], comingSoon: [] })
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

  it('takes changes from the dev app on another localhost port, but not from look-alike hosts', async () => {
    // Vite moves to 5174 when another project already holds 5173.
    const { app } = await testApp()
    const ppc = await signIn(app, 'ppc')
    for (const origin of ['http://localhost.evil.example:5174', 'http://evil.example']) {
      expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...ppc, origin } })).statusCode).toBe(403)
    }
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...ppc, origin: 'http://localhost:5174' } })).statusCode).toBe(204)
  })
})

describe('developer account routes', () => {
  it('lets the Developer manage business accounts and keeps Designer and PPC out', async () => {
    const { app } = await testApp()
    for (const loginId of ['designer', 'ppc']) {
      const session = await signIn(app, loginId)
      const response = await app.inject({ method: 'GET', url: '/api/developer/users', headers: session })
      expect([response.statusCode, response.json().error]).toEqual([403, 'Missing permission: users:read.'])
    }
    const developer = await signIn(app, 'developer')
    expect((await app.inject({ method: 'GET', url: '/api/developer/users', headers: developer })).json()).toHaveLength(8)
    // Staff logins are made for employees (employee-logins.test.ts); the panel makes only the Job floor screen login itself.
    expect((await app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { loginId: 'neha', displayName: 'Neha Joshi', roles: ['ppc'] } })).statusCode).toBe(400)
    const created = await app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { kind: 'screen', loginId: 'neha', displayName: 'Bay 2 screen' } })
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ roles: ['shopfloor'], employeeId: null, mustChangePassword: true, allowedIps: [], allowedHours: null })
    const { id } = created.json()
    const roles = await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/roles`, headers: developer, payload: { roles: ['ppc'] } })
    expect([roles.statusCode, roles.json().error]).toEqual([409, 'Roles come from the employee record. Link this login to its employee instead.'])
    // A new account chooses its own password before it sees anything.
    const neha = await signIn(app, 'neha')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: neha })).json()).toMatchObject({ mustChangePassword: true, workspaces: [], permissions: [] })
    expect((await app.inject({ method: 'GET', url: '/api/developer/users', headers: neha })).json().code).toBe('password_change_required')
    expect((await app.inject({ method: 'POST', url: '/api/auth/password', headers: neha, payload: { currentPassword: DEV_PASSWORD, newPassword: 'neha-own-2026' } })).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: neha })).json()).toMatchObject({ mustChangePassword: false, workspaces: [{ key: 'shopfloor', label: 'Job floor', path: '/floor' }] })
    const disabled = await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/status`, headers: developer, payload: { status: 'disabled' } })
    expect(disabled.json().status).toBe('disabled')
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: neha })).statusCode).toBe(401)
    const reset = await app.inject({ method: 'POST', url: `/api/developer/users/${id}/reset-password`, headers: developer })
    expect(reset.json()).toMatchObject({ mustChangePassword: true })
  })

  it('leaves Developer accounts to the server command line', async () => {
    const { app, accounts } = await testApp()
    const developer = await signIn(app, 'developer')
    const self = (await accounts!.users.findByLoginId('developer'))!
    const designer = (await accounts!.users.findByLoginId('designer'))!
    const refused = [
      await app.inject({ method: 'PUT', url: `/api/developer/users/${designer.id}/roles`, headers: developer, payload: { roles: ['developer'] } }),
      await app.inject({ method: 'PUT', url: `/api/developer/users/${self.id}/roles`, headers: developer, payload: { roles: ['director'] } }),
      await app.inject({ method: 'POST', url: `/api/developer/users/${self.id}/reset-password`, headers: developer }),
      await app.inject({ method: 'PUT', url: `/api/developer/users/${self.id}/status`, headers: developer, payload: { status: 'disabled' } }),
      await app.inject({ method: 'PUT', url: `/api/developer/users/${self.id}/profile`, headers: developer, payload: { loginId: 'root', displayName: 'Root' } }),
      await app.inject({ method: 'DELETE', url: `/api/developer/users/${self.id}`, headers: developer }),
    ]
    expect(refused.map((response) => [response.statusCode, response.json().error])).toEqual(Array(6).fill([403, 'Developer accounts are managed on the server (SSH).']))
  })

  it('renames, sets a lasting password and deletes a business account', async () => {
    const { app } = await testApp()
    const developer = await signIn(app, 'developer')
    const created = await app.inject({
      method: 'POST', url: '/api/developer/users', headers: developer,
      payload: { kind: 'screen', loginId: 'kiran', displayName: 'Kiran', password: 'kiran-start-2026', mustChangePassword: false },
    })
    expect(created.json()).toMatchObject({ mustChangePassword: false })
    const { id } = created.json()
    const taken = await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/profile`, headers: developer, payload: { loginId: 'ppc', displayName: 'Kiran' } })
    expect(taken.statusCode).toBe(409)
    const renamed = await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/profile`, headers: developer, payload: { loginId: 'kiran.s', displayName: 'Kiran Shah' } })
    expect(renamed.json()).toMatchObject({ loginId: 'kiran.s', displayName: 'Kiran Shah' })
    const reset = await app.inject({ method: 'POST', url: `/api/developer/users/${id}/reset-password`, headers: developer, payload: { password: 'kiran-fixed-2026', mustChangePassword: false } })
    expect(reset.json()).toMatchObject({ mustChangePassword: false })
    const active = await app.inject({ method: 'DELETE', url: `/api/developer/users/${id}`, headers: developer })
    expect([active.statusCode, active.json().error]).toEqual([409, 'Disable the account before deleting it.'])
    await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/status`, headers: developer, payload: { status: 'disabled' } })
    const ppc = await signIn(app, 'ppc')
    expect((await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/profile`, headers: ppc, payload: { loginId: 'unauthorized', displayName: 'No' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: `/api/developer/users/${id}`, headers: ppc })).statusCode).toBe(403)
    expect((await app.inject({ method: 'DELETE', url: `/api/developer/users/${id}`, headers: developer })).statusCode).toBe(204)
    const list = (await app.inject({ method: 'GET', url: '/api/developer/users', headers: developer })).json() as { id: string }[]
    expect(list.some((account) => account.id === id)).toBe(false)
    const log = (await app.inject({ method: 'GET', url: '/api/developer/log?type=UserDeleted', headers: developer })).json()
    expect(log.rows[0]).toMatchObject({ type: 'UserDeleted', loginId: 'kiran.s', user: null, actor: { loginId: 'developer' } })
    const reused = await app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { kind: 'screen', loginId: 'kiran.s', displayName: 'Replacement' } })
    expect(reused.statusCode).toBe(201)
    expect(reused.json().mustChangePassword).toBe(true)
    const forced = await app.inject({ method: 'POST', url: `/api/developer/users/${reused.json().id}/reset-password`, headers: developer, payload: { password: 'forced-change-2026', mustChangePassword: true } })
    expect(forced.json().mustChangePassword).toBe(true)
  })

  it('publishes the role matrix and rejects unknown roles', async () => {
    const { app } = await testApp()
    const developer = await signIn(app, 'developer')
    const matrix = (await app.inject({ method: 'GET', url: '/api/developer/roles', headers: developer })).json()
    expect(matrix.find((row: { role: string }) => row.role === 'ppc').permissions).toContain('orders:send')
    expect(matrix.find((row: { role: string }) => row.role === 'developer').permissions).toEqual(['users:read', 'users:manage', 'devices:manage', 'security:read', 'security:manage'])
    const bad = await app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { loginId: 'x-user', displayName: 'X', roles: ['owner'] } })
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
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(['/api/auth/login', '/api/auth/me', '/api/developer/users', '/api/developer/devices', '/api/device/hello', '/api/mail/rfq']))
    expect(spec.components.securitySchemes.session).toMatchObject({ type: 'apiKey', in: 'cookie', name: 'dt_session' })
  })
})
