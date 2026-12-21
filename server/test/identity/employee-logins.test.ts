import { describe, expect, it } from 'vitest'
import { emptyState, type EmployeeRecord, type WorkflowState } from '../../src/modules/workflow/application/state.js'
import { DEV_PASSWORD, signIn, testApp } from '../support/harness.js'
import { workflowPool } from '../support/workflow-pool.js'

const person = (id: string, empId: string, firstName: string, lastName: string, role: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord =>
  ({ id, empId, firstName, lastName, name: `${firstName} ${lastName}`, role, email: `${firstName.toLowerCase()}@denso.in`, phone: '9876543210', status: 'Active', revision: 0, addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director', ...extra }) as EmployeeRecord
const ravi = person('e1', 'DT/2026_07', 'Ravi', 'Kumar', 'ppc')
const meera = person('e2', 'EMP-002', 'Meera', 'Iyer', 'quality')
const held = person('e3', 'EMP-003', 'Hari', 'Das', 'designer', { status: 'On hold', heldAt: '2026-12-02T05:00:00.000Z' })
const fitter = person('e4', 'EMP-004', 'Imran', 'Shaikh', 'machinist')
const clash = person('e5', 'PPC', 'Pooja', 'Rao', 'ppc')
const boss = person('e6', 'EMP-006', 'Anil', 'Shah', 'director')
const fixture = (): WorkflowState => ({ ...emptyState(), employees: [ravi, meera, held, fitter, clash, boss] })

async function setup() {
  const database = workflowPool(fixture())
  const test = await testApp({ pool: database.pool })
  const developer = await signIn(test.app, 'developer')
  const create = (employeeId: string, extra: object = {}) => test.app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { kind: 'employee', employeeId, password: 'own-pass-2026', mustChangePassword: false, ...extra } })
  return { ...test, database, developer, create }
}

describe('staff logins belong to employee records', () => {
  it('lists the records a login can be made for, without phone or address, and says why one cannot', async () => {
    const { app, developer, create } = await setup()
    try {
      expect((await app.inject({ method: 'GET', url: '/api/developer/employees', headers: await signIn(app, 'director') })).statusCode).toBe(403)
      await create(meera.id)
      const listed = (await app.inject({ method: 'GET', url: '/api/developer/employees', headers: developer })).json()
      expect(listed.find((item: { id: string }) => item.id === meera.id)).toEqual({ id: 'e2', empId: 'EMP-002', name: 'Meera Iyer', email: 'meera@denso.in', role: 'quality', active: true, loginRole: 'quality', hasLogin: true, problem: null })
      expect(listed.find((item: { id: string }) => item.id === fitter.id)).toMatchObject({ loginRole: null, hasLogin: false, problem: "Imran Shaikh (EMP-004) is Machinist, a role kept on record only; it doesn't sign in." })
      expect(listed.find((item: { id: string }) => item.id === held.id).problem).toBe('Hari Das (EMP-003) is not active in the employee directory.')
      expect(JSON.stringify(listed)).not.toContain('9876543210')
    } finally { await app.close() }
  })

  it('makes a login whose ID is the EMP Id, with the name, email and one role of the record; signs in with it in any case', async () => {
    const { app, create, accounts } = await setup()
    try {
      const made = await create(ravi.id)
      expect(made.statusCode).toBe(201)
      expect(made.json()).toMatchObject({ loginId: 'dt/2026_07', displayName: 'Ravi Kumar', email: 'ravi@denso.in', roles: ['ppc'], employeeId: 'e1', mustChangePassword: false })
      const session = await signIn(app, 'dt/2026_07'.toUpperCase(), 'own-pass-2026')
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: session })).json()).toMatchObject({ user: { loginId: 'dt/2026_07', roles: ['ppc'], employeeId: expect.any(String) }, workspaces: [{ key: 'ppc' }] })
      // One login per record; records that can't sign in get none.
      expect((await create(ravi.id)).json().error).toBe('Ravi Kumar (DT/2026_07) already has a login.')
      expect((await create(held.id)).statusCode).toBe(409)
      expect((await create(fitter.id)).statusCode).toBe(409)
      expect((await create('missing')).statusCode).toBe(404)
      // An older login already holds this EMP Id as its login ID: link that one instead.
      expect((await create(clash.id)).json().error).toBe("Login ID ppc is already used by ppc user's login. Link that login to Pooja Rao instead.")
      expect((await accounts!.users.findByLoginId('dt/2026_07'))!.employeeId).toBe('e1')
    } finally { await app.close() }
  })

  it('takes name, email and role from the record only: the panel and the person cannot change them', async () => {
    const { app, developer, create } = await setup()
    try {
      const { id } = (await create(ravi.id)).json()
      const refused = [
        await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/profile`, headers: developer, payload: { loginId: 'ravi', displayName: 'Ravi K' } }),
        await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/roles`, headers: developer, payload: { roles: ['quality'] } }),
        await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/email`, headers: developer, payload: { email: 'other@denso.in' } }),
      ]
      expect(refused.map((response) => response.statusCode)).toEqual([409, 409, 409])
      expect(refused[0].json().error).toMatch(/come from the employee record/)
      const own = await signIn(app, 'dt/2026_07', 'own-pass-2026')
      expect((await app.inject({ method: 'PUT', url: '/api/auth/me/email', headers: own, payload: { email: 'mine@denso.in' } })).json().error).toBe('Your email comes from your employee record. Ask the Director to change it.')
    } finally { await app.close() }
  })

  it('follows every change the Director makes to the record, signing the person out when their access changes', async () => {
    const { app, developer, create, database } = await setup()
    try {
      const { id } = (await create(ravi.id)).json()
      const director = await signIn(app, 'director')
      const me = () => app.inject({ method: 'GET', url: '/api/auth/me', headers: session })
      let session = await signIn(app, 'dt/2026_07', 'own-pass-2026')
      const account = async () => (await app.inject({ method: 'GET', url: '/api/developer/users', headers: developer })).json().find((item: { id: string }) => item.id === id)
      const edit = (payload: object, revision: number) => app.inject({ method: 'PUT', url: `/api/employees/${ravi.id}`, headers: director, payload: { firstName: 'Ravi', middleName: 'S', lastName: 'Kumar', role: 'ppc', email: 'ravi.k@denso.in', phone: '9876543210', revision, ...payload } })
      // Name and email: copied, still signed in.
      const renamed = await edit({}, 0)
      expect(renamed.json().loginChange).toEqual({ loginId: 'dt/2026_07', status: 'active', signedOut: false })
      expect(await account()).toMatchObject({ displayName: 'Ravi S Kumar', email: 'ravi.k@denso.in', roles: ['ppc'], status: 'active' })
      expect((await me()).statusCode).toBe(200)
      // Role: replaced, signed out; the next sign-in opens the new workspace.
      expect((await edit({ role: 'quality' }, 1)).json().loginChange).toMatchObject({ signedOut: true })
      expect((await me()).statusCode).toBe(401)
      session = await signIn(app, 'dt/2026_07', 'own-pass-2026')
      expect((await me()).json().workspaces).toEqual([{ key: 'quality', label: 'Quality', path: '/quality' }])
      // On hold: disabled and signed out; the Developer can't enable it while the record is on hold.
      const status = (value: string, revision: number) => app.inject({ method: 'POST', url: `/api/employees/${ravi.id}/status`, headers: director, payload: { status: value, revision } })
      expect((await status('On hold', 2)).json().loginChange).toEqual({ loginId: 'dt/2026_07', status: 'disabled', signedOut: true })
      expect((await me()).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'dt/2026_07', password: 'own-pass-2026' } })).statusCode).toBe(401)
      const enable = await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/status`, headers: developer, payload: { status: 'active' } })
      expect([enable.statusCode, enable.json().error]).toEqual([409, 'Ravi S Kumar (DT/2026_07) is not active in the employee directory. The login follows the record, so it stays disabled.'])
      // Active again: enabled. Deleted: disabled. Restored: enabled.
      expect((await status('Active', 3)).json().loginChange).toMatchObject({ status: 'active', signedOut: false })
      expect((await app.inject({ method: 'DELETE', url: `/api/employees/${ravi.id}`, headers: director, payload: { revision: 4 } })).json().loginChange).toMatchObject({ status: 'disabled', signedOut: true })
      expect((await app.inject({ method: 'POST', url: `/api/employees/${ravi.id}/restore`, headers: director, payload: { revision: 5 } })).json().loginChange).toMatchObject({ status: 'active' })
      // A record-only role disables the login.
      expect((await edit({ role: 'stores' }, 6)).json().loginChange).toMatchObject({ status: 'disabled', signedOut: true })
      // The Director's list shows each login with its devices.
      const listed = (await app.inject({ method: 'GET', url: '/api/employees', headers: director })).json()
      expect(listed.employees.find((item: { id: string }) => item.id === ravi.id).login).toEqual({ loginId: 'dt/2026_07', status: 'disabled', devices: [] })
      expect(listed.deviceLock).toBe('watch')
      expect(listed.employees.find((item: { id: string }) => item.id === meera.id).login).toBeUndefined()
      // A record changed without reaching its login (a crash between the two): the sign-in brings the login in step first.
      expect((await edit({ role: 'quality' }, 7)).statusCode).toBe(200)
      const state = database.getState()
      database.setState({ ...state, employees: state.employees!.map((item) => item.id === ravi.id ? { ...item, status: 'On hold' } : item) })
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'dt/2026_07', password: 'own-pass-2026' } })).statusCode).toBe(401)
      expect((await account()).status).toBe('disabled')
    } finally { await app.close() }
  })

  it('keeps a login the Developer disabled: record edits and sign-ins leave it off; Make active or Restore turns it on', async () => {
    const { app, developer, create } = await setup()
    try {
      const { id } = (await create(ravi.id)).json()
      const director = await signIn(app, 'director')
      const signInStatus = async () => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'dt/2026_07', password: 'own-pass-2026' } })).statusCode
      expect((await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/status`, headers: developer, payload: { status: 'disabled' } })).statusCode).toBe(200)
      // A phone edit and a change to another role that signs in keep it disabled; so does the right password.
      const edit = (payload: object, revision: number) => app.inject({ method: 'PUT', url: `/api/employees/${ravi.id}`, headers: director, payload: { firstName: 'Ravi', lastName: 'Kumar', role: 'ppc', email: 'ravi@denso.in', phone: '9876543210', revision, ...payload } })
      expect((await edit({ phone: '9876543211' }, 0)).json().loginChange).toEqual({ loginId: 'dt/2026_07', status: 'disabled', signedOut: false })
      expect((await edit({ role: 'designer' }, 1)).json().loginChange).toMatchObject({ status: 'disabled' })
      expect(await signInStatus()).toBe(401)
      // Back from a role kept on record only: the record can sign in again, so its login is enabled.
      expect((await edit({ role: 'stores' }, 2)).json().loginChange).toMatchObject({ status: 'disabled' })
      expect((await edit({ role: 'quality' }, 3)).json().loginChange).toMatchObject({ status: 'active', signedOut: true })
      expect(await signInStatus()).toBe(200)
      // Disabled again, then on hold and active: the Director's Make active enables it.
      await app.inject({ method: 'PUT', url: `/api/developer/users/${id}/status`, headers: developer, payload: { status: 'disabled' } })
      const status = (value: string, revision: number) => app.inject({ method: 'POST', url: `/api/employees/${ravi.id}/status`, headers: director, payload: { status: value, revision } })
      expect((await status('On hold', 4)).json().loginChange).toEqual({ loginId: 'dt/2026_07', status: 'disabled', signedOut: false })
      expect((await status('Active', 5)).json().loginChange).toMatchObject({ status: 'active' })
    } finally { await app.close() }
  })

  it('links an older login to its record: the ID becomes the EMP Id, the rest follows the record, and it is signed out', async () => {
    const { app, developer, create, accounts } = await setup()
    try {
      const quality = (await accounts!.users.findByLoginId('quality'))!
      const old = await signIn(app, 'quality')
      const link = (userId: string, employeeId: string) => app.inject({ method: 'POST', url: `/api/developer/users/${userId}/link-employee`, headers: developer, payload: { employeeId } })
      const linked = await link(quality.id, meera.id)
      expect(linked.statusCode).toBe(200)
      expect(linked.json()).toMatchObject({ loginId: 'emp-002', displayName: 'Meera Iyer', email: 'meera@denso.in', roles: ['quality'], employeeId: 'e2' })
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: old })).statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { loginId: 'quality', password: DEV_PASSWORD } })).statusCode).toBe(401)
      await signIn(app, 'EMP-002')
      // The role follows the record even when the older login had another one; a login already holding the EMP Id keeps it.
      const designer = (await accounts!.users.findByLoginId('designer'))!
      expect((await link(designer.id, ravi.id)).json()).toMatchObject({ loginId: 'dt/2026_07', roles: ['ppc'] })
      const ppc = (await accounts!.users.findByLoginId('ppc'))!
      expect((await link(ppc.id, clash.id)).json()).toMatchObject({ loginId: 'ppc', displayName: 'Pooja Rao', roles: ['ppc'] })
      const log = (await app.inject({ method: 'GET', url: '/api/developer/log?type=EmployeeLinked', headers: developer })).json()
      expect(log.rows.map((row: { detail: { employeeId: string } }) => row.detail.employeeId)).toEqual(['e5', 'e1', 'e2'])
      // Refused: a Developer login, an already linked login, a record that has a login, a record that can't sign in, the screen login.
      const self = (await accounts!.users.findByLoginId('developer'))!
      const electrical = (await accounts!.users.findByLoginId('electrical'))!
      expect((await link(self.id, boss.id)).statusCode).toBe(403)
      expect((await link(ppc.id, boss.id)).json().error).toBe('ppc already belongs to an employee.')
      expect((await link(electrical.id, meera.id)).json().error).toBe('Meera Iyer (EMP-002) already has a login.')
      expect((await link(electrical.id, fitter.id)).statusCode).toBe(409)
      const screen = (await app.inject({ method: 'POST', url: '/api/developer/users', headers: developer, payload: { kind: 'screen', loginId: 'floor-2', displayName: 'Bay 2 screen' } })).json()
      expect((await link(screen.id, boss.id)).json().error).toBe('The Job floor screen login stays outside the employee directory.')
      expect((await create(boss.id)).json()).toMatchObject({ loginId: 'emp-006', roles: ['director'] })
    } finally { await app.close() }
  })

  it("keeps the Director's own login safe: an active Director always remains, and nobody changes their own role or status", async () => {
    const { app, developer, accounts } = await setup()
    try {
      // The Director's older login, not linked yet, keeps working while the directory fills.
      const older = await signIn(app, 'director')
      const status = (headers: object, id: string, value: string, revision: number) => app.inject({ method: 'POST', url: `/api/employees/${id}/status`, headers, payload: { status: value, revision } })
      expect((await status(older, boss.id, 'On hold', 0)).json().error).toBe('Anil Shah is the only active Director. Add another Director, or make one active, first.')
      const sunita = await app.inject({ method: 'POST', url: '/api/employees', headers: older, payload: { empId: 'EMP-007', firstName: 'Sunita', lastName: 'Rao', role: 'director', email: 'sunita@denso.in', phone: '9876543210' } })
      expect((await status(older, boss.id, 'On hold', 0)).statusCode).toBe(200)
      expect((await status(older, sunita.json().id, 'On hold', 0)).json().error).toMatch(/Sunita Rao is the only active Director/)
      expect((await status(older, boss.id, 'Active', 1)).statusCode).toBe(200)
      // Linked to the record: still switches into every workspace, and can't hold, delete or re-role themselves.
      const director = (await accounts!.users.findByLoginId('director'))!
      expect((await app.inject({ method: 'POST', url: `/api/developer/users/${director.id}/link-employee`, headers: developer, payload: { employeeId: boss.id } })).statusCode).toBe(200)
      const own = await signIn(app, 'EMP-006')
      expect((await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: own, payload: { role: 'ppc' } })).json().workspaces).toEqual([{ key: 'ppc', label: 'PPC', path: '/ppc' }])
      await app.inject({ method: 'PUT', url: '/api/auth/active-role', headers: own, payload: { role: 'director' } })
      expect((await status(own, boss.id, 'On hold', 2)).json().error).toBe("You can't change your own role or status. Ask another Director.")
      expect((await app.inject({ method: 'DELETE', url: `/api/employees/${boss.id}`, headers: own, payload: { revision: 2 } })).json().error).toBe("You can't change your own role or status. Ask another Director.")
      const edit = (payload: object) => app.inject({ method: 'PUT', url: `/api/employees/${boss.id}`, headers: own, payload: { firstName: 'Anil', lastName: 'Shah', role: 'director', email: 'anil@denso.in', phone: '9876543210', revision: 2, ...payload } })
      expect((await edit({ role: 'ppc' })).statusCode).toBe(409)
      expect((await edit({ phone: '9876500000' })).json().loginChange).toMatchObject({ status: 'active', signedOut: false })
      expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: own })).statusCode).toBe(200)
    } finally { await app.close() }
  })
})
