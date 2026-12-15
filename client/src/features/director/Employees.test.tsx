// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { employeeChanges, employeeFieldsOf, employeeIssues, type Employee } from '../../domain/employee-fields'
import { EmployeesPage } from './Employees'

const records: Employee[] = [
  { id: 'e1', empId: 'EMP-001', name: 'Asha Patil', role: 'Stores', phone: '+91 98200 11111', email: 'asha@example.com', address: 'Plot 4, MIDC\nPune 411019', status: 'Active', revision: 2, addedAt: '2026-12-01T05:00:00.000Z', addedBy: 'Director' },
  { id: 'e2', empId: 'EMP-002', name: 'Ravi Kumar', role: 'Helper', status: 'On hold', revision: 1, addedAt: '2026-11-01T05:00:00.000Z', addedBy: 'Director', heldAt: '2026-12-03T05:00:00.000Z', heldBy: 'Director' },
  { id: 'e3', empId: 'EMP-003', name: 'Meena Joshi', role: 'Quality', status: 'Active', revision: 4, addedAt: '2026-11-01T05:00:00.000Z', addedBy: 'Director', removedAt: '2026-12-04T05:00:00.000Z', removedBy: 'Director' },
]
const history = [{ id: 'h1', employeeId: 'e2', actor: 'Director', role: 'Director', at: '2026-12-03T05:00:00.000Z', reason: 'Employee put on hold', changes: [{ field: 'Status', before: 'Active', after: 'On hold' }] }]
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const buttonIn = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const click = async (element: Element | undefined) => { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); await flush() }
const type = async (input: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const dialog = () => document.querySelector('dialog[open]')!
const submit = async () => { await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
const input = (label: string) => [...dialog().querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('input')!
const rows = () => [...host.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-employee'))
const menuFor = async (name: string) => { await click(buttonIn(host, `Actions for ${name}`)); return document.querySelector<HTMLElement>('[role="menu"]')! }
const calls = () => vi.mocked(fetch).mock.calls.filter(([url, init]) => String(url).startsWith('/api/employees') && init?.method && init.method !== 'GET')
async function renderPage(reply: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => reply(String(url), init) ?? response({ employees: records, history })))
  await act(async () => root.render(<MemoryRouter><EmployeesPage /></MemoryRouter>))
  await flush()
}

describe('employee fields', () => {
  it('requires EMP Id, name and role, refuses a used EMP Id in any case and lists edits', () => {
    expect(employeeIssues({ empId: '', name: '', role: 'x', email: 'bad', phone: '12', address: '' })).toEqual({
      empId: 'EMP Id is required.', name: 'Name is required.', role: 'Role needs at least 2 characters.', email: expect.stringContaining('email'), phone: 'Enter a valid phone number (7 to 15 digits).' })
    expect(employeeIssues({ empId: 'emp-003', name: 'New', role: 'Helper', email: '', phone: '', address: '' }, records).empId).toBe('EMP Id EMP-003 already belongs to Meena Joshi (deleted). Each EMP Id is used once.')
    expect(employeeIssues(employeeFieldsOf(records[0]), records, 'e1')).toEqual({})
    expect(employeeChanges(employeeFieldsOf(records[0]), { ...employeeFieldsOf(records[0]), role: ' Stores  lead ', phone: '' })).toEqual([
      { field: 'role', label: 'Role', before: 'Stores', after: 'Stores lead' }, { field: 'phone', label: 'Phone', before: '+91 98200 11111', after: '' }])
  })
})

describe('employee records page', () => {
  it('shows the sheet headers, the Active, On hold and Deleted tabs, and one action button per row', async () => {
    await renderPage()
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['EMP Id', 'Name', 'Role', 'Email', 'Phone no.', 'Address', 'Status', 'ActionsActions'])
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Active 1', 'On hold 1', 'Deleted 1'])
    expect(rows()).toEqual(['EMP-001'])
    const row = host.querySelector('tbody tr')!
    expect(row.querySelector('a[href="mailto:asha@example.com"]')).not.toBeNull()
    expect(row.querySelector('a[href="tel:+919820011111"]')).not.toBeNull()
    expect(row.querySelector('.line-clamp-2')?.getAttribute('title')).toBe('Plot 4, MIDC\nPune 411019')
    expect(row.querySelectorAll('td:last-child button')).toHaveLength(1)
    const menu = await menuFor('Asha Patil')
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['View details', 'Edit', 'Put on hold', 'Delete'])
    await act(async () => menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await click(buttonIn(host, 'Deleted 1'))
    expect(rows()).toEqual(['EMP-003'])
    expect([...(await menuFor('Meena Joshi')).querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['View details', 'Restore'])
  })

  it('adds an employee: checks beside each field, a used EMP Id, then saves the cleaned record', async () => {
    const added: Employee = { id: 'e4', empId: 'EMP-010', name: 'Nisha Rao', role: 'Machinist', status: 'Active', revision: 0, addedAt: '2026-12-14T05:00:00.000Z', addedBy: 'Director' }
    await renderPage((_url, init) => init?.method === 'POST' ? response(added) : undefined)
    await click(buttonIn(host, 'Add employee'))
    expect(dialog().getAttribute('aria-labelledby')).toBeTruthy()
    await submit()
    expect(input('EMP Id').getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input('EMP Id').getAttribute('aria-describedby')!)?.textContent).toBe('EMP Id is required.')
    expect(dialog().textContent).toContain('Name is required.')
    expect(dialog().textContent).toContain('Role is required.')
    expect(calls()).toHaveLength(0)
    await type(input('EMP Id'), 'emp-001')
    expect(dialog().textContent).toContain('EMP Id EMP-001 already belongs to Asha Patil.')
    await type(input('EMP Id'), 'EMP-010')
    await type(input('Full name'), '  Nisha   Rao ')
    await click(buttonIn(dialog(), 'Machinist'))
    expect(input('Role').value).toBe('Machinist')
    await type(input('Email'), 'nope')
    await submit()
    expect(dialog().textContent).toContain('Enter a valid email')
    await type(input('Email'), '')
    await type(dialog().querySelector('textarea')!, 'Flat 2\nKothrud')
    await submit()
    expect(JSON.parse(String(calls()[0][1]!.body))).toEqual({ empId: 'EMP-010', name: 'Nisha Rao', role: 'Machinist', email: '', phone: '', address: 'Flat 2\nKothrud' })
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(host.textContent).toContain('Nisha Rao added as EMP-010.')
  })

  it('edits with the EMP Id read-only, lists the changes and never sends the EMP Id', async () => {
    await renderPage((_url, init) => init?.method === 'PUT' ? response({ ...records[0], role: 'Stores lead', revision: 3 }) : undefined)
    await click([...(await menuFor('Asha Patil')).querySelectorAll('button')].find((item) => item.textContent === 'Edit'))
    expect(input('EMP Id').readOnly).toBe(true)
    expect(input('EMP Id').value).toBe('EMP-001')
    expect(buttonIn(dialog(), 'Save changes').disabled).toBe(true)
    await type(input('Role'), 'Stores lead')
    expect(dialog().textContent).toContain('1 change to save')
    expect(dialog().textContent).toContain('RoleStoresStores lead')
    await submit()
    const [url, init] = calls()[0]
    expect(url).toBe('/api/employees/e1')
    expect(JSON.parse(String(init!.body))).toEqual({ name: 'Asha Patil', role: 'Stores lead', email: 'asha@example.com', phone: '+91 98200 11111', address: 'Plot 4, MIDC\nPune 411019', revision: 2 })
  })

  it('puts an employee on hold and deletes one after a confirm with the person shown, then opens the On hold tab', async () => {
    await renderPage((url, init) => url.endsWith('/status') ? response({ ...records[0], status: 'On hold', revision: 3 }) : init?.method === 'DELETE' ? response({ ...records[1], removedAt: '2026-12-14T05:00:00.000Z', revision: 2 }) : undefined)
    await click([...(await menuFor('Asha Patil')).querySelectorAll('button')].find((item) => item.textContent === 'Put on hold'))
    expect(dialog().textContent).toContain('Put Asha Patil on hold?')
    expect(dialog().textContent).toContain('EMP-001')
    expect(dialog().querySelector('textarea')).toBeNull()
    await click(buttonIn(dialog(), 'Put on hold'))
    expect(JSON.parse(String(calls()[0][1]!.body))).toEqual({ status: 'On hold', revision: 2 })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('On hold')
    await click([...(await menuFor('Ravi Kumar')).querySelectorAll('button')].find((item) => item.textContent === 'Delete'))
    expect(dialog().textContent).toContain('Delete Ravi Kumar?')
    await click(buttonIn(dialog(), 'Delete employee'))
    expect(calls()[1][0]).toBe('/api/employees/e2')
    expect(calls()[1][1]).toMatchObject({ method: 'DELETE', body: JSON.stringify({ revision: 1 }) })
    expect(host.textContent).toContain('Ravi Kumar deleted.')
  })

  it('shows every detail and the history of one employee in a side panel', async () => {
    await renderPage()
    await click(buttonIn(host, 'On hold 1'))
    await click([...(await menuFor('Ravi Kumar')).querySelectorAll('button')].find((item) => item.textContent === 'View details'))
    const panel = document.querySelector('[role="dialog"][aria-label="Ravi Kumar details"]')!
    expect(panel.textContent).toContain('EMP-002')
    expect(panel.textContent).toContain('On hold since')
    expect(panel.textContent).toContain('Employee put on hold')
    expect(buttonIn(panel, 'Make active')).toBeTruthy()
  })
})
