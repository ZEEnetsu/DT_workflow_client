// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { AccountsPage } from './AccountsPage'
import { SecurityLogPage } from './SecurityLogPage'
import type { Account, EmployeeChoice, LogRow } from './developer-api'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const account = (patch: Partial<Account> = {}): Account => ({ id: 'u1', loginId: 'ravi.ppc', displayName: 'Ravi Kumar', email: null, roles: ['ppc'], status: 'active', lockedUntil: null, mustChangePassword: false, allowedIps: [], allowedHours: null, createdAt: '2026-11-13T08:00:00Z', deviceIds: [], employeeId: null, ...patch })
const staff: EmployeeChoice[] = [
  { id: 'e1', empId: 'EMP-014', name: 'Ravi Kumar', email: 'ravi@denso.in', role: 'quality', active: true, loginRole: 'quality', hasLogin: false, problem: null },
  { id: 'e2', empId: 'EMP-015', name: 'Imran Shaikh', email: 'imran@denso.in', role: 'machinist', active: true, loginRole: null, hasLogin: false, problem: "Imran Shaikh (EMP-015) is Machinist, a role kept on record only; it doesn't sign in." },
  { id: 'e3', empId: 'EMP-016', name: 'Meera Iyer', email: 'meera@denso.in', role: 'ppc', active: true, loginRole: 'ppc', hasLogin: true, problem: null },
]
const developer: Profile = { user: { id: 'dev', loginId: 'developer', displayName: 'Developer', roles: ['developer'] }, permissions: ['users:read', 'users:manage', 'devices:manage', 'security:read'], workspaces: [], comingSoon: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let host: HTMLDivElement, root: Root
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
  notify.mockClear()
  sessionStorage.clear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.unstubAllGlobals()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})
const click = async (element: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element.click()) }
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === label || item.getAttribute('aria-label') === label)!
const field = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('label')].find((item) => item.querySelector('span')?.textContent === label)!.querySelector<HTMLInputElement>('input')!
const choice = (scope: ParentNode = document.body) => [...scope.querySelectorAll('label')].find((item) => item.textContent === 'Must choose a new password at next sign-in')!.querySelector<HTMLInputElement>('input')!
const section = (title: string) => [...document.querySelectorAll('section')].find((item) => item.querySelector('h3')?.textContent === title)!

async function render(rows = [account()], options: { deleteFails?: boolean; profileFails?: boolean; log?: LogRow[]; securityLog?: boolean } = {}) {
  let accounts = rows.map((row) => ({ ...row }))
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/developer/users' && (!init?.method || init.method === 'GET')) return json(accounts)
    if (url === '/api/developer/devices') return json({ mode: 'watch', currentDeviceId: null, devices: [], accounts })
    if (url === '/api/developer/employees') return json(staff)
    if (url.startsWith('/api/developer/log')) return json({ total: options.log?.length ?? 0, rows: options.log ?? [] })
    if (url === '/api/developer/users' && init?.method === 'POST') {
      const { kind, employeeId, password: _password, ...body } = JSON.parse(String(init.body))
      const person = staff.find((item) => item.id === employeeId)
      const created = account({ id: 'created', ...body, ...kind === 'employee' && person ? { loginId: person.empId.toLowerCase(), displayName: person.name, email: person.email, roles: [person.loginRole!], employeeId } : { roles: ['shopfloor'] } })
      accounts.push(created); return json(created, 201)
    }
    const link = url.match(/^\/api\/developer\/users\/([^/]+)\/link-employee$/)
    if (link) {
      const current = accounts.find((row) => row.id === link[1])!
      const person = staff.find((item) => item.id === JSON.parse(String(init!.body)).employeeId)!
      Object.assign(current, { loginId: person.empId.toLowerCase(), displayName: person.name, email: person.email, roles: [person.loginRole!], employeeId: person.id })
      return json(current)
    }
    const match = url.match(/^\/api\/developer\/users\/([^/]+)(?:\/(profile|status|reset-password))?$/)
    if (match) {
      const current = accounts.find((row) => row.id === match[1])!
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (init?.method === 'DELETE') {
        if (options.deleteFails) return json({ error: 'Disable the account before deleting it.' }, 409)
        accounts = accounts.filter((row) => row.id !== current.id)
        return new Response(null, { status: 204 })
      }
      if (match[2] === 'profile' && options.profileFails) return json({ error: 'Login ID "taken" is already taken.' }, 409)
      Object.assign(current, match[2] === 'reset-password' ? { mustChangePassword: body.mustChangePassword } : body)
      return json(current)
    }
    throw new Error(`Unexpected ${init?.method} ${url}`)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={developer}>{options.securityLog ? <SecurityLogPage /> : <AccountsPage />}</AuthProvider></MemoryRouter>))
  return fetcher
}

describe('Developer accounts', () => {
  it('saves the profile with PUT and keeps failed edits available to correct', async () => {
    const fetcher = await render()
    await click(button('Open ravi.ppc'))
    await type(field('Name'), 'Ravi Shah')
    await type(field('Login ID'), 'ravi.shah')
    await click(button('Save', section('Profile')))
    const call = fetcher.mock.calls.find(([url]) => url.endsWith('/u1/profile'))!
    expect(call[1]?.method).toBe('PUT')
    expect(JSON.parse(String(call[1]?.body))).toEqual({ loginId: 'ravi.shah', displayName: 'Ravi Shah' })
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Account ravi.shah')
    expect(said()).toContain('tell them the new login ID')
  })

  it('shows profile errors without losing the drafts', async () => {
    await render(undefined, { profileFails: true })
    await click(button('Open ravi.ppc')); await type(field('Login ID'), 'taken')
    await click(button('Save', section('Profile')))
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('already taken')
    expect(field('Login ID').value).toBe('taken')
    expect(button('Save', section('Profile')).disabled).toBe(false)
  })

  it('requires disabling first, then an exact typed login ID; handles an empty 204 and closes the drawer', async () => {
    const fetcher = await render()
    await click(button('Open ravi.ppc'))
    expect(button('Delete account')).toBeUndefined()
    expect(section('Danger zone').textContent).toContain('Disable the account first')
    await click(button('Disable account'))
    await click(button('Delete account'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    expect(dialog.textContent).toContain('Business history and the security log stay')
    const confirm = field('Type ravi.ppc to confirm', dialog)
    expect(button('Delete account', dialog).disabled).toBe(true)
    await type(confirm, 'RAVI.PPC'); expect(button('Delete account', dialog).disabled).toBe(true)
    await type(confirm, 'ravi.ppc'); expect(button('Delete account', dialog).disabled).toBe(false)
    await click(button('Delete account', dialog))
    expect(fetcher.mock.calls.some(([url, init]) => url.endsWith('/users/u1') && init?.method === 'DELETE')).toBe(true)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(said()).toContain('ravi.ppc deleted.')
  })

  it('keeps a failed deletion open and does not report success', async () => {
    await render([account({ status: 'disabled' })], { deleteFails: true })
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith('Disabled'))!)
    await click(button('Open ravi.ppc')); await click(button('Delete account'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    await type(field('Type ravi.ppc to confirm', dialog), 'ravi.ppc')
    await click(button('Delete account', dialog))
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('Disable the account before deleting it.')
    expect(button('Delete account', dialog).disabled).toBe(false)
    expect(said()).not.toContain('ravi.ppc deleted.')
  })

  it.each(['dev', 'other-dev'])('keeps Developer %s profile, password and deletion CLI-only', async (id) => {
    await render([account({ id, loginId: 'developer', displayName: 'Developer', roles: ['developer'] })])
    await click(button('Open developer'))
    expect(section('Profile')).toBeUndefined()
    expect(section('Password and access')).toBeUndefined()
    expect(section('Danger zone')).toBeUndefined()
    expect(button('Delete account')).toBeUndefined()
  })

  it.each([true, false])('creates a login for an employee with mustChangePassword=%s, showing what it takes from the record', async (mustChangePassword) => {
    const fetcher = await render()
    await click(button('New account'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    expect(choice(dialog).checked).toBe(true)
    expect([...dialog.querySelectorAll('label')].some((label) => label.textContent?.startsWith('Developer'))).toBe(false)
    await click(button('Create account', dialog))
    expect(dialog.textContent).toContain('Choose the employee this login is for.')
    expect(fetcher.mock.calls.some(([url, init]) => url === '/api/developer/users' && init?.method === 'POST')).toBe(false)
    // Records that can't get a login are listed, but can't be chosen, and say why.
    const picker = dialog.querySelector('select')!
    expect([...picker.querySelectorAll('option')].map((option) => [option.textContent, option.disabled, option.title])).toEqual([
      ['Choose an employee', true, ''], ['Ravi Kumar · EMP-014', false, ''],
      ['Imran Shaikh · EMP-015', true, "Imran Shaikh (EMP-015) is Machinist, a role kept on record only; it doesn't sign in."], ['Meera Iyer · EMP-016', true, 'Already has a login.']])
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(picker, 'e1'); picker.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(dialog.textContent).toContain('EMP-014Their EMP Id, in any case')
    expect(dialog.textContent).toContain('Quality · opens Quality')
    await type(field('Password', dialog), 'ravi-pass-2026')
    if (!mustChangePassword) await click(choice(dialog))
    await click(button('Create account', dialog))
    const call = fetcher.mock.calls.find(([url, init]) => url === '/api/developer/users' && init?.method === 'POST')!
    expect(JSON.parse(String(call[1]?.body))).toEqual({ kind: 'employee', employeeId: 'e1', password: 'ravi-pass-2026', mustChangePassword })
    expect(said()).toContain(`Login EMP-014 for Ravi Kumar created. ${mustChangePassword ? 'They choose their own password at first sign-in.' : 'They can keep the password provided.'}`)
  })

  it('creates the Job floor screen login with its own login ID', async () => {
    const fetcher = await render()
    await click(button('New account'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    await click([...dialog.querySelectorAll('label')].find((label) => label.textContent?.startsWith('Job floor screen'))!.querySelector('input')!)
    await click(button('Create account', dialog))
    expect(dialog.textContent).toContain('Enter a login ID.')
    await type(field('Login ID', dialog), 'floor'); await type(field('Name', dialog), 'Job floor')
    await click(button('Create account', dialog))
    const call = fetcher.mock.calls.find(([url, init]) => url === '/api/developer/users' && init?.method === 'POST')!
    expect(JSON.parse(String(call[1]?.body))).toEqual({ kind: 'screen', loginId: 'floor', displayName: 'Job floor', mustChangePassword: true })
  })

  it('links an older login to its employee after a review, and shows a linked login read-only', async () => {
    const fetcher = await render([account(), account({ id: 'u2', loginId: 'emp-016', displayName: 'Meera Iyer', email: 'meera@denso.in', employeeId: 'e3' })])
    // The older login is flagged and has its own tab.
    const row = [...document.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes('ravi.ppc'))!
    expect(row.textContent).toContain('Not linked')
    expect([...document.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes('emp-016'))!.textContent).toContain('EMP-016')
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith('Not linked'))!)
    expect(document.querySelectorAll('tbody tr')).toHaveLength(1)
    await click(button('Link ravi.ppc to an employee'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    await click(button('Link and sign out', dialog))
    expect(dialog.textContent).toContain('Choose the employee this login belongs to.')
    const picker = dialog.querySelector('select')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(picker, 'e1'); picker.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(dialog.textContent).toContain('Login IDravi.ppcEMP-014')
    expect(dialog.textContent).toContain('Email—ravi@denso.in')
    expect(dialog.textContent).toContain('RolesPPCQuality')
    expect(dialog.textContent).toContain('They are signed out everywhere. Tell them to sign in with EMP-014; the password stays the same.')
    await click(button('Link and sign out', dialog))
    const call = fetcher.mock.calls.find(([url]) => url.endsWith('/u1/link-employee'))!
    expect([call[1]?.method, JSON.parse(String(call[1]?.body))]).toEqual(['POST', { employeeId: 'e1' }])
    expect(said()).toContain('ravi.ppc now belongs to Ravi Kumar and signs in as EMP-014.')
    // Linked: the record's name, email and role show; nothing of them can be edited here.
    const drawer = document.querySelector('[role="dialog"][aria-label="Account emp-014"]')!
    expect(section('Employee record').textContent).toContain('Ravi Kumar (EMP-014)')
    expect(section('Profile')).toBeUndefined()
    expect(section('Roles')).toBeUndefined()
    expect(section('Email')).toBeUndefined()
    expect(drawer.textContent).toContain('Password and access')
  })

  it('keeps roles read-only on a login not linked yet', async () => {
    await render()
    await click(button('Open ravi.ppc'))
    expect(section('Roles').querySelectorAll('input')).toHaveLength(0)
    expect(section('Roles').textContent).toContain('Link this login to its employee to change them.')
    expect(button('Link to employee', section('Profile'))).toBeTruthy()
  })

  it.each([true, false])('resets with mustChangePassword=%s and matching notice', async (mustChangePassword) => {
    const fetcher = await render()
    await click(button('Open ravi.ppc'))
    expect(choice().checked).toBe(true)
    await type(field('Password'), 'ravi-next-2026')
    if (!mustChangePassword) await click(choice())
    await click(button('Reset password'))
    const call = fetcher.mock.calls.find(([url]) => url.endsWith('/reset-password'))!
    expect(JSON.parse(String(call[1]?.body))).toEqual({ password: 'ravi-next-2026', mustChangePassword })
    expect(said()).toContain(mustChangePassword ? 'chooses a new password at the next sign-in' : 'They can keep this password at the next sign-in')
    expect(field('Password').value).toBe('')
  })

  it('shows profile and deletion details in the accounts security-log filter', async () => {
    const base: LogRow = { id: 'log', type: 'UserDeleted', at: '2026-11-13T08:00:00Z', loginId: 'ravi.shah', ip: null, userAgent: null, detail: { displayName: 'Ravi Shah', roles: ['ppc'] }, user: null, actor: null, device: null }
    const fetcher = await render(undefined, { securityLog: true, log: [base, { ...base, id: 'profile', type: 'UserProfileChanged', detail: { from: { loginId: 'ravi.ppc', displayName: 'Ravi Kumar' }, to: { loginId: 'ravi.shah', displayName: 'Ravi Shah' } } }] })
    await click(button('Accounts & settings'))
    const url = fetcher.mock.calls.filter(([url]) => url.startsWith('/api/developer/log')).at(-1)![0]
    expect(new URL(url, 'http://test').searchParams.getAll('type')).toEqual(expect.arrayContaining(['UserProfileChanged', 'UserDeleted']))
    expect(document.body.textContent).toContain('Account deleted')
    expect(document.body.textContent).toContain('Ravi Shah · PPC')
    expect(document.body.textContent).toContain('Profile changed')
    expect(document.body.textContent).toContain('ravi.ppc → ravi.shah · Name: Ravi Kumar → Ravi Shah')
    expect(new URL(url, 'http://test').searchParams.getAll('type')).toContain('EmployeeLinked')
  })
})
