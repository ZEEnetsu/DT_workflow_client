// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { employeeChanges, employeeFieldsOf, employeeFormIssues, emptyEmployee, fieldsFromMachinist, nextOf, saveEffects, type Employee, type LegacyMachinist } from '../../domain/employee-fields'
import { AuthProvider, type Profile } from '../../state/auth'
import { EmployeesPage } from './Employees'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const added = { addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director' }
const records: Employee[] = [
  { id: 'e1', empId: 'EMP-001', name: 'Asha Patil', firstName: 'Asha', lastName: 'Patil', role: 'ppc', phone: '+91 98200 11111', email: 'asha@example.com', address: 'Plot 4, MIDC\nPune 411019', status: 'Active', revision: 2, ...added,
    login: { loginId: 'emp-001', status: 'active', devices: [{ name: 'PPC desk', status: 'approved' }] } },
  { id: 'e2', empId: 'EMP-002', name: 'Ravi Kumar', firstName: 'Ravi', lastName: 'Kumar', role: 'machinist', phone: '98200 22222', email: 'ravi@example.com', status: 'Active', revision: 1, ...added,
    machinist: { id: 'e2', skills: ['CNC', 'Lathe'], machines: ['CNC-1'] } },
  { id: 'e3', empId: 'EMP-003', name: 'Meena Joshi', firstName: 'Meena', lastName: 'Joshi', role: 'quality', phone: '98200 33333', email: 'meena@example.com', status: 'Active', revision: 4, ...added, removedAt: '2026-12-04T05:00:00.000Z', removedBy: 'Director' },
  { id: 'e4', empId: 'EMP-004', name: 'Sunil', firstName: 'Sunil', legacyRole: 'Stores lead', status: 'On hold', revision: 0, ...added, heldAt: '2026-12-03T05:00:00.000Z', heldBy: 'Director' },
  { id: 'e5', empId: 'EMP-005', name: 'Kiran Rao', firstName: 'Kiran', lastName: 'Rao', role: 'quality', phone: '98200 55555', email: 'kiran@example.com', status: 'Active', revision: 0, ...added, login: { loginId: 'emp-005', status: 'active', devices: [] } },
  { id: 'e6', empId: 'EMP-006', name: 'Anil Shah', firstName: 'Anil', lastName: 'Shah', role: 'director', phone: '98200 66666', email: 'anil@example.com', status: 'Active', revision: 0, ...added, login: { loginId: 'emp-006', status: 'active', devices: [] } },
  { id: 'e7', empId: 'EMP-007', name: 'Pooja Nair', firstName: 'Pooja', lastName: 'Nair', role: 'designer', phone: '98200 77777', email: 'pooja@example.com', status: 'Active', revision: 0, ...added },
]
const older: LegacyMachinist = { id: 'm1', code: 'MCH-001', name: 'Imran Ali Shaikh', skills: ['VMC'], phone: '98200 88888', typedId: 'E-77', machines: ['VMC-2'] }
const history = [{ id: 'h1', employeeId: 'e4', actor: 'Director', role: 'Director', at: '2026-12-03T05:00:00.000Z', reason: 'Employee put on hold', changes: [{ field: 'Status', before: 'Active', after: 'On hold' }] }]
const listed = { employees: records, legacyMachinists: [older], deviceLock: 'enforce', history }
const me: Profile = { user: { id: 'u6', loginId: 'emp-006', displayName: 'Anil Shah', roles: ['director'], employeeId: 'e6' }, permissions: ['employees:read', 'employees:write'], workspaces: [], comingSoon: [] }

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const buttonIn = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const click = async (element: Element | undefined) => { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); await flush() }
const setValue = async (control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(control, value); control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const dialog = () => document.querySelector('dialog[open]')!
const submit = async () => { await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
const label = (text: string) => [...dialog().querySelectorAll('label')].find((item) => item.textContent?.startsWith(text))!
const input = (text: string) => label(text).querySelector('input')!
const select = (text: string) => label(text).querySelector('select')!
const errorOf = (control: Element) => document.getElementById(control.getAttribute('aria-describedby')!.split(' ').pop()!)?.textContent
const rows = () => [...host.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-employee') ?? row.getAttribute('data-machinist'))
const rowOf = (empId: string) => host.querySelector(`tr[data-employee="${empId}"]`)!
const menuFor = async (name: string) => { await click(buttonIn(host, `Actions for ${name}`)); return document.querySelector<HTMLElement>('[role="menu"]')! }
const choose = async (name: string, action: string) => click([...(await menuFor(name)).querySelectorAll('button')].find((item) => item.textContent?.startsWith(action)))
const calls = () => vi.mocked(fetch).mock.calls.filter(([url, init]) => String(url).startsWith('/api/employees') && init?.method && init.method !== 'GET')
const sent = (index = 0) => JSON.parse(String(calls()[index][1]!.body))
async function renderPage(reply: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => reply(String(url), init) ?? response(listed)))
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={me}><EmployeesPage /></AuthProvider></MemoryRouter>))
  await flush()
}

describe('employee fields', () => {
  it('requires first and last name, email, phone and a listed role; an EMP Id is used once', () => {
    expect(employeeFormIssues(emptyEmployee())).toEqual({
      empId: 'EMP Id is required.', firstName: 'First name is required.', lastName: 'Last name is required.', role: 'Choose a role from the list.', email: 'Email is required.', phone: 'Phone number is required.' })
    expect(employeeFormIssues({ ...employeeFieldsOf(records[0]), empId: 'emp-003' }, { others: records }).empId).toBe('EMP Id EMP-003 already belongs to Meena Joshi (deleted). Each EMP Id is used once.')
    expect(employeeFormIssues(employeeFieldsOf(records[0]), { others: records, employee: records[0] })).toEqual({})
  })

  it('keeps a Director: no one changes their own role, and the only active Director keeps the role', () => {
    const asQuality = { ...employeeFieldsOf(records[5]), role: 'quality' }
    expect(employeeFormIssues(asQuality, { others: records, employee: records[5], me: 'e6' }).role).toBe("You can't change your own role. Ask another Director.")
    expect(employeeFormIssues(asQuality, { others: records, employee: records[5], me: 'e1' }).role).toBe('Anil Shah is the only active Director. Add another Director, or make one active, first.')
  })

  it('lists the edits with the role by its label, and splits an older machinist into a new record', () => {
    expect(employeeChanges(employeeFieldsOf(records[3]), { ...employeeFieldsOf(records[3]), lastName: 'Rane', role: 'stores' }, 'Stores lead')).toEqual([
      { field: 'lastName', label: 'Last name', before: '', after: 'Rane' }, { field: 'role', label: 'Role', before: 'Stores lead', after: 'Stores' }])
    expect(fieldsFromMachinist(older)).toEqual({ empId: 'E-77', firstName: 'Imran', middleName: 'Ali', lastName: 'Shaikh', role: 'machinist', email: '', phone: '98200 88888', address: '' })
  })

  it('says what a save does to the login and to the machinist list', () => {
    const texts = (...args: Parameters<typeof saveEffects>) => saveEffects(...args).map((effect) => effect.text)
    expect(texts(records[0], nextOf(records[0], { role: 'quality' }))).toEqual(['Their login EMP-001 now opens Quality instead of PPC. They are signed out and sign in again.'])
    expect(texts(records[0], nextOf(records[0], { role: 'stores' }))).toEqual(['Their login EMP-001 is disabled, because Stores is kept on record only. They are signed out at once.'])
    expect(texts(records[0], nextOf(records[0], { status: 'On hold' }))).toEqual(['Their login EMP-001 is disabled, because the record is on hold. They are signed out at once.'])
    expect(texts({ ...records[0], status: 'On hold', login: { ...records[0].login!, status: 'disabled' } }, nextOf(records[0]))).toEqual(['Their login EMP-001 is enabled again.'])
    expect(texts(records[0], nextOf(records[0], { email: 'asha.p@example.com' }))).toEqual(['Their daily reminder email goes to asha.p@example.com.'])
    expect(texts(records[6], nextOf(records[6]))).toEqual([])
    expect(texts(undefined, { role: 'ppc', status: 'Active', removed: false, name: 'New Person', email: '' }, 'EMP-010')).toEqual(['No login yet. Ask the Developer to create one; its login ID will be EMP-010.'])
    expect(texts(records[1], nextOf(records[1], { status: 'On hold' }))).toEqual(['They are no longer offered as a machinist in Machine settings or on the Job floor. They run CNC-1: PPC picks someone else for it.'])
    expect(texts(records[6], nextOf(records[6], { role: 'machinist' }))).toEqual(["They join PPC's machinists with no skills yet; PPC sets their skills."])
  })
})

describe('employee directory page', () => {
  it('lists people with their role, login and devices, flags what is missing, and keeps the Director safe', async () => {
    await renderPage()
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Employee', 'Role', 'Phone', 'Email', 'Login', 'Devices', 'Status', 'Actions'])
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Active5', 'On hold1', 'Deleted1', 'Not in directory yet1'])
    expect(rows()).toEqual(['EMP-001', 'EMP-002', 'EMP-005', 'EMP-006', 'EMP-007'])
    const asha = rowOf('EMP-001')
    expect(asha.querySelector('a[href="mailto:asha@example.com"]')).not.toBeNull()
    expect(asha.querySelector('a[href="tel:+919820011111"]')).not.toBeNull()
    expect([...asha.querySelectorAll('td')].slice(1, 7).map((cell) => cell.textContent)).toEqual(['PPC', '+91 98200 11111', 'asha@example.com', 'Signs in', 'PPC desk', 'Active'])
    // Device lock enforced: a login with no device shows None as a flag; a machinist doesn't sign in; Pooja has no login yet.
    expect(rowOf('EMP-005').querySelector('.ui-flags [data-s="todo"]')?.textContent).toBe('None')
    expect(rowOf('EMP-002').textContent).toContain("Doesn't sign in")
    expect(rowOf('EMP-007').querySelector('.ui-flags')?.textContent).toBe('No login')
    expect(host.textContent).toContain('5 employees · 1 without a login · 1 with details missing')
    // The signed-in Director can't hold or delete their own record.
    const own = await menuFor('Anil Shah')
    expect([...own.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((item) => [item.textContent, item.disabled])).toEqual([
      ['View details', false], ['Edit', false], [expect.stringContaining('Put on hold'), true], [expect.stringContaining('Delete'), true]])
    expect(own.textContent).toContain("You can't change your own status. Ask another Director.")
    await act(async () => own.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await click(buttonIn(host, 'On hold1'))
    const sunil = rowOf('EMP-004')
    expect([...sunil.querySelectorAll('.ui-flags')].map((flag) => flag.textContent)).toEqual(['Details missing', 'Pick a role'])
    await click(buttonIn(host, 'Deleted1'))
    expect([...(await menuFor('Meena Joshi')).querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['View details', 'Restore'])
  })

  it('adds an employee: checks beside each field, the full name live, the role hint, then the cleaned record', async () => {
    const made: Employee = { id: 'e9', empId: 'EMP-010', name: 'Nisha K Rao', firstName: 'Nisha', middleName: 'K', lastName: 'Rao', role: 'quality', phone: '98200 99999', email: 'nisha@example.com', status: 'Active', revision: 0, ...added }
    await renderPage((_url, init) => init?.method === 'POST' ? response(made, 201) : undefined)
    await click(buttonIn(host, 'Add employee'))
    expect(dialog().getAttribute('aria-labelledby')).toBeTruthy()
    expect([...dialog().querySelectorAll('.ui-group h3')].map((heading) => heading.firstChild?.textContent)).toEqual(['Identity', 'Contact', 'Role and login'])
    await submit()
    expect(input('EMP Id').getAttribute('aria-invalid')).toBe('true')
    expect(errorOf(input('EMP Id'))).toBe('EMP Id is required.')
    expect(errorOf(input('First name'))).toBe('First name is required.')
    expect(errorOf(input('Phone number'))).toBe('Phone number is required.')
    expect(errorOf(select('Role'))).toBe('Choose a role from the list.')
    expect(calls()).toHaveLength(0)
    await setValue(input('EMP Id'), 'emp-001')
    expect(errorOf(input('EMP Id'))).toBe('EMP Id EMP-001 already belongs to Asha Patil. Each EMP Id is used once.')
    await setValue(input('EMP Id'), 'EMP-010')
    await setValue(input('First name'), '  Nisha ')
    await setValue(input('Middle name'), 'K')
    await setValue(input('Last name'), 'Rao')
    expect(dialog().querySelector('output')?.textContent).toBe('Full name: Nisha K Rao')
    await setValue(input('Phone number'), '98200 99999')
    await setValue(input('Email'), 'nisha@example.com')
    await setValue(select('Role'), 'quality')
    expect(dialog().textContent).toContain('Signs in as EMP-010 and opens Quality.')
    expect(dialog().textContent).toContain('No login yet. Ask the Developer to create one; its login ID will be EMP-010.')
    await submit()
    expect(sent()).toEqual({ empId: 'EMP-010', firstName: 'Nisha', middleName: 'K', lastName: 'Rao', role: 'quality', email: 'nisha@example.com', phone: '98200 99999', address: '' })
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(said()).toContain('Nisha K Rao added as EMP-010. Ask the Developer to create their login.')
  })

  it('edits with the EMP Id read-only, reviews the changes and the login effect, and never sends the EMP Id', async () => {
    await renderPage((_url, init) => init?.method === 'PUT' ? response({ ...records[0], role: 'quality', revision: 3, loginChange: { loginId: 'emp-001', status: 'active', signedOut: true } }) : undefined)
    await choose('Asha Patil', 'Edit')
    expect(input('EMP Id').readOnly).toBe(true)
    expect(buttonIn(dialog(), 'Save changes').disabled).toBe(true)
    await setValue(select('Role'), 'quality')
    expect(dialog().textContent).toContain('1 change to save')
    expect(dialog().textContent).toContain('RolePPCQuality')
    expect(dialog().textContent).toContain('Their login EMP-001 now opens Quality instead of PPC. They are signed out and sign in again.')
    await submit()
    const [url] = calls()[0]
    expect(url).toBe('/api/employees/e1')
    expect(sent()).toEqual({ firstName: 'Asha', middleName: '', lastName: 'Patil', role: 'quality', email: 'asha@example.com', phone: '+91 98200 11111', address: 'Plot 4, MIDC\nPune 411019', revision: 2 })
    expect(said()).toContain('Asha Patil (EMP-001) saved. They were signed out and sign in again to open their new workspace.')
  })

  it('asks for the missing details of an older record and a role from the list', async () => {
    await renderPage()
    await click(buttonIn(host, 'On hold1'))
    await choose('Sunil', 'Edit')
    expect(dialog().textContent).toContain('Add the last name, email, phone number.')
    expect(dialog().textContent).toContain('Pick a role from the list: it was written as “Stores lead”.')
    expect(select('Role').value).toBe('')
    await setValue(input('Last name'), 'Rane')
    await submit()
    expect(errorOf(input('Email'))).toBe('Email is required.')
    expect(errorOf(select('Role'))).toBe('Choose a role from the list.')
    expect(calls()).toHaveLength(0)
  })

  it('puts a machinist on hold after a question that names their machines, and deletes one with the login effect', async () => {
    await renderPage((url, init) => url.endsWith('/status') ? response({ ...records[1], status: 'On hold', revision: 2, loginChange: null })
      : init?.method === 'DELETE' ? response({ ...records[0], removedAt: '2026-12-14T05:00:00.000Z', revision: 3, loginChange: { loginId: 'emp-001', status: 'disabled', signedOut: true } }) : undefined)
    await choose('Ravi Kumar', 'Put on hold')
    expect(dialog().textContent).toContain('Put Ravi Kumar on hold?')
    expect(dialog().textContent).toContain('They run CNC-1: PPC picks someone else for it.')
    await click(buttonIn(dialog(), 'Put on hold'))
    expect(sent()).toEqual({ status: 'On hold', revision: 1 })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('On hold')
    await click(buttonIn(host, 'Active5'))
    await choose('Asha Patil', 'Delete')
    expect(dialog().textContent).toContain('Their login EMP-001 is disabled, because the record is deleted. They are signed out at once.')
    await click(buttonIn(dialog(), 'Delete employee'))
    expect(calls()[1]).toEqual(['/api/employees/e1', expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ revision: 2 }) })])
    expect(said()).toContain('Asha Patil deleted. Restore them from the Deleted tab if needed. Their login is disabled and they were signed out.')
  })

  it('shows one person in a drawer: contact, login, devices view only, machinist skills from PPC, history', async () => {
    await renderPage()
    await click(buttonIn(host, 'View details of Kiran Rao'))
    let panel = document.querySelector('[role="dialog"][aria-label="Kiran Rao details"]')!
    expect(panel.textContent).toContain('EMP-005 · Signs in')
    expect(panel.textContent).toContain('View only')
    expect(panel.textContent).toContain('None assigned.')
    expect(panel.textContent).toContain("The device lock is on: they can't sign in until the Developer approves a device for their login.")
    await click(buttonIn(panel, 'Close details'))
    await click(rowOf('EMP-002'))
    panel = document.querySelector('[role="dialog"][aria-label="Ravi Kumar details"]')!
    expect(panel.textContent).toContain('Set by PPC')
    expect(panel.textContent).toContain('CNC, Lathe')
    expect(panel.textContent).toContain('CNC-1')
    expect(panel.textContent).toContain("Doesn't sign in")
    await click(buttonIn(panel, 'Close details'))
    await click(buttonIn(host, 'On hold1'))
    await click(buttonIn(host, 'View details of Sunil'))
    panel = document.querySelector('[role="dialog"][aria-label="Sunil details"]')!
    expect(panel.textContent).toContain('On hold since')
    expect(panel.textContent).toContain('Employee put on hold')
    expect(panel.textContent).toContain('Pick a role from the list (written as “Stores lead”). Add the last name, email, phone number.')
    expect(buttonIn(panel, 'Make active')).toBeTruthy()
  })

  it("won't join an older machinist to a Machinist who already runs a machine", async () => {
    await renderPage()
    await click(buttonIn(host, 'Not in directory yet1'))
    await choose('Imran Ali Shaikh', 'Same person as')
    await setValue(select('Same person as'), 'e2')
    expect(dialog().textContent).toContain("Ravi Kumar already runs CNC-1, so the two can't be joined. Ask PPC to give it to someone else in Machine settings first, or use Add to directory.")
    expect(buttonIn(dialog(), 'Join records').disabled).toBe(true)
  })

  it("moves PPC's older machinists in: Add to directory prefilled, or Same person as a Machinist", async () => {
    // Ravi runs no machine here, so the older entry can be joined to him.
    const free = { ...listed, employees: records.map((person) => person.id === 'e2' ? { ...person, machinist: { id: 'e2', skills: ['CNC', 'Lathe'], machines: [] } } : person) }
    await renderPage((url, init) => url.includes('/from-machinist/') ? response({ ...records[1], revision: 2 }) : (init?.method ?? 'GET') === 'GET' ? response(free) : undefined)
    await click(buttonIn(host, 'Not in directory yet1'))
    expect(rows()).toEqual(['MCH-001'])
    await choose('Imran Ali Shaikh', 'Add to directory')
    expect(dialog().textContent).toContain('Add Imran Ali Shaikh to the directory')
    expect([input('EMP Id').value, input('First name').value, input('Middle name').value, input('Last name').value, input('Phone number').value, input('Role').value])
      .toEqual(['E-77', 'Imran', 'Ali', 'Shaikh', '98200 88888', 'Machinist'])
    await submit()
    expect(errorOf(input('Email'))).toBe('Email is required.')
    await setValue(input('Email'), 'imran@example.com')
    await submit()
    expect(calls()[0][0]).toBe('/api/employees/from-machinist/m1')
    expect(sent()).toEqual({ mode: 'new', empId: 'E-77', firstName: 'Imran', middleName: 'Ali', lastName: 'Shaikh', role: 'machinist', email: 'imran@example.com', phone: '98200 88888', address: '' })
    // The last one moved in: back to the Active tab. (This test's server still lists them, so the tab stays.)
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Active')
    await click(buttonIn(host, 'Not in directory yet1'))
    await choose('Imran Ali Shaikh', 'Same person as')
    await submit()
    expect(errorOf(select('Same person as'))).toBe('Choose who they are in the directory.')
    await setValue(select('Same person as'), 'e2')
    expect(dialog().textContent).toContain('MachinistImran Ali Shaikh (MCH-001)Ravi Kumar (EMP-002)')
    expect(dialog().textContent).toContain('SkillsVMC, CNC, Lathe')
    expect(dialog().textContent).toContain('Parts PPC assigned to Imran Ali Shaikh show Ravi Kumar.')
    await click(buttonIn(dialog(), 'Join records'))
    expect(sent(1)).toEqual({ mode: 'link', employeeId: 'e2', revision: 1 })
    expect(said()).toContain('Imran Ali Shaikh (MCH-001) joined to Ravi Kumar (EMP-002).')
  })
})
