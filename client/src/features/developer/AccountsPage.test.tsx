// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, type Profile } from '../../state/auth'
import { AccountsPage } from './AccountsPage'
import { SecurityLogPage } from './SecurityLogPage'
import type { Account, LogRow } from './developer-api'

const account = (patch: Partial<Account> = {}): Account => ({ id: 'u1', loginId: 'ravi.ppc', displayName: 'Ravi Kumar', email: null, roles: ['ppc'], status: 'active', lockedUntil: null, mustChangePassword: false, allowedIps: [], allowedHours: null, createdAt: '2026-11-13T08:00:00Z', deviceIds: [], ...patch })
const developer: Profile = { user: { id: 'dev', loginId: 'developer', displayName: 'Developer', roles: ['developer'] }, permissions: ['users:read', 'users:manage', 'devices:manage', 'security:read'], workspaces: [], comingSoon: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let host: HTMLDivElement, root: Root
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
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
    if (url.startsWith('/api/developer/log')) return json({ total: options.log?.length ?? 0, rows: options.log ?? [] })
    if (url === '/api/developer/users' && init?.method === 'POST') {
      const created = account({ id: 'created', ...JSON.parse(String(init.body)) }); accounts.push(created); return json(created, 201)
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
    expect(document.body.textContent).toContain('tell them the new login ID')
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
    expect(document.body.textContent).toContain('ravi.ppc deleted.')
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
    expect(document.body.textContent).not.toContain('ravi.ppc deleted.')
  })

  it.each(['dev', 'other-dev'])('keeps Developer %s profile, password and deletion CLI-only', async (id) => {
    await render([account({ id, loginId: 'developer', displayName: 'Developer', roles: ['developer'] })])
    await click(button('Open developer'))
    expect(section('Profile')).toBeUndefined()
    expect(section('Password and access')).toBeUndefined()
    expect(section('Danger zone')).toBeUndefined()
    expect(button('Delete account')).toBeUndefined()
  })

  it.each([true, false])('creates with mustChangePassword=%s and matching notice', async (mustChangePassword) => {
    const fetcher = await render()
    await click(button('New account'))
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!
    expect(choice(dialog).checked).toBe(true)
    await type(field('Login ID', dialog), 'new.user'); await type(field('Name', dialog), 'New User')
    await type(field('Password', dialog), 'new-user-2026')
    await click([...dialog.querySelectorAll('label')].find((label) => label.textContent === 'PPC')!.querySelector('input')!)
    expect([...dialog.querySelectorAll('label')].some((label) => label.textContent === 'Developer')).toBe(false)
    if (!mustChangePassword) await click(choice(dialog))
    await click(button('Create account', dialog))
    const call = fetcher.mock.calls.find(([url, init]) => url === '/api/developer/users' && init?.method === 'POST')!
    expect(JSON.parse(String(call[1]?.body)).mustChangePassword).toBe(mustChangePassword)
    expect(document.body.textContent).toContain(mustChangePassword ? 'They choose their own password at first sign-in.' : 'They can keep the password provided.')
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
    expect(document.body.textContent).toContain(mustChangePassword ? 'chooses a new password at the next sign-in' : 'They can keep this password at the next sign-in')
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
  })
})
