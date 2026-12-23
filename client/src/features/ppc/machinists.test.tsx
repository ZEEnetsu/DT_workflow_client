// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MachinistsPage } from './Machinists'
import { DemoProvider, useDemo } from '../../state/store'
import { AuthProvider } from '../../state/auth'
import { createSeedState } from '../../data/demo'
import type { Machinist } from '../../domain/types'
import { machinistStatus, skillChanges, skillsIssue } from '../../domain/machinist-fields'

const roster: Machinist[] = [
  { id: 'e1', code: 'EMP-001', name: 'Sanjay Kumar', employeeRef: 'e1', skills: ['VMC', 'CNC'], phone: '+91 98111 20001', addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'Director', revision: 2 },
  { id: 'e2', code: 'EMP-002', name: 'Imran Shaikh', employeeRef: 'e2', skills: ['Welding'], addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'Director', removedAt: '2026-10-05T09:00:00.000Z', inactive: 'On hold' },
  { id: 'm3', code: 'MCH-003', name: 'Arvind Patel', skills: ['Lathe'], email: 'arvind@example.com', addedAt: '2026-10-02T09:00:00.000Z', addedBy: 'ppc user' },
]
const history = [{ id: 'h1', machinistId: 'e1', actor: 'ppc user', role: 'PPC', at: '2026-10-05T09:00:00.000Z', reason: 'Skills changed', changes: [{ field: 'skills', before: 'VMC', after: 'VMC, CNC' }] }]
const profile = { user: { id: 'u', loginId: 'ppc', displayName: 'ppc user', roles: ['ppc' as const] }, permissions: ['parts:read', 'parts.planning:write', 'machinists:read', 'machinists:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const button = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label || item.textContent?.replace(/\d+$/, '') === label)!
const click = async (element: Element | undefined) => { await act(async () => (element as HTMLElement).click()) }
const type = async (input: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }) }
const submit = async (dialog: Element) => { await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
const field = (dialog: Element, label: string) => [...dialog.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('input')!
const table = () => host.querySelector('table')!.textContent!
/** Row actions sit in the row's menu; the menu opens over the page. */
const menuItems = async (name: string) => { await click(button(`Actions for ${name}`)); return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')] }
const action = async (name: string, label: string) => click((await menuItems(name)).find((item) => item.textContent === label))

/** Prints the bottom pop-up messages the page raised, the way App shows them. */
function Said() { return <output>{useDemo().notices.map((item) => item.text).join(' ')}</output> }

async function renderPage(reply: (url: string, init?: RequestInit) => Response | undefined) {
  // A fresh Response per call: background workspace requests must not consume the directory body.
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => reply(String(url), init) ?? (String(url).startsWith('/api/machinists') ? response({ machinists: roster, history }) : response(createSeedState())))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={createSeedState()} initialReady><MachinistsPage /><Said /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}
const sent = (fetcher: ReturnType<typeof vi.fn>, method: string) => { const call = fetcher.mock.calls.find((item) => (item[1] as RequestInit | undefined)?.method === method)!; return { url: call[0] as string, body: JSON.parse(String((call[1] as RequestInit).body ?? 'null')) } }

describe('PPC machinist directory', () => {
  it('lists the machinists from the employee directory with skills, machines and contact; inactive ones on their own tab', async () => {
    await renderPage(() => undefined)
    expect([...host.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual(['Machinist', 'Machines', 'Phone', 'Email', 'Status', 'Actions'])
    expect(table()).toContain('EMP-001')
    expect(table()).toContain('VMC')
    expect(host.querySelector('a[href="tel:+919811120001"]')?.textContent).toBe('+91 98111 20001')
    expect(host.querySelector('a[href="mailto:arvind@example.com"]')).not.toBeNull()
    expect(table()).not.toContain('Imran Shaikh')
    // An older entry the Director hasn't moved in yet says so; nobody is added here.
    expect(host.querySelector('tr[data-machinist="MCH-003"] .ui-flags')?.textContent).toBe('Not in directory yet')
    expect(host.textContent).toContain('2 machinists · 1 not in the employee directory yet')
    expect(button('Add machinist')).toBeUndefined()
    expect((await menuItems('Sanjay Kumar')).map((item) => item.textContent)).toEqual(['Edit skills'])
    await act(async () => document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await click(button('More for Machinists'))
    await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Skills history'))
    expect(document.body.textContent).toContain('Skills changed · Sanjay Kumar (EMP-001)')
    await click(button('Close skills history', document.body))
    await click(button('Inactive'))
    expect(table()).toContain('Imran Shaikh')
    expect(host.querySelector('tr[data-machinist="EMP-002"] td:nth-child(5)')?.textContent).toContain('On hold')
    const [skills] = await menuItems('Imran Shaikh')
    expect([skills.textContent, skills.disabled]).toEqual(['Edit skillsOn hold in the employee directory.', true])
  })

  it('searches by ID, phone or name and filters by skill', async () => {
    await renderPage(() => undefined)
    const search = host.querySelector<HTMLInputElement>('input[type="search"], input[placeholder^="Search"]')!
    await type(search, 'mch-003')
    expect(table()).toContain('Arvind Patel')
    expect(table()).not.toContain('Sanjay Kumar')
    await type(search, '')
    await click(button('Filter'))
    await click([...document.querySelectorAll('[role="dialog"][aria-label="Filters"] button')].find((item) => item.textContent?.startsWith('CNC')))
    expect(table()).toContain('Sanjay Kumar')
    expect(table()).not.toContain('Arvind Patel')
  })

  it('edits only the skills, with the skills added and taken away reviewed, and the record revision', async () => {
    const fetcher = await renderPage((_url, init) => init?.method === 'PUT' ? response({ ...roster[0], skills: ['VMC', 'Lathe'], revision: 3 }) : undefined)
    await action('Sanjay Kumar', 'Edit skills')
    const dialog = host.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain("EMP-001. Name, contact and status come from the Director's employee directory.")
    expect(dialog.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0)
    expect(field(dialog, 'VMC').checked).toBe(true)
    expect(dialog.textContent).toContain('No changes yet.')
    expect(button('Save skills', dialog).disabled).toBe(true)
    await click(field(dialog, 'VMC'))
    await click(field(dialog, 'CNC'))
    await submit(dialog)
    expect(dialog.textContent).toContain('Choose at least one skill.')
    expect(field(dialog, 'VMC').getAttribute('aria-invalid')).toBe('true')
    expect(fetcher.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'PUT')).toBe(false)
    await click(field(dialog, 'Lathe'))
    await click(field(dialog, 'VMC'))
    expect(dialog.textContent).toContain('2 of 8 selected')
    expect(dialog.textContent).toContain('AddedLathe')
    expect(dialog.textContent).toContain('Taken awayCNC')
    await submit(dialog)
    const put = sent(fetcher, 'PUT')
    expect(put.url).toBe('/api/machinists/e1/skills')
    expect(put.body).toEqual({ skills: ['VMC', 'Lathe'], revision: 2 })
    expect(host.textContent).toContain('Skills of Sanjay Kumar (EMP-001) saved.')
  })
})

describe('machinist skills rules', () => {
  it('needs one skill, lists only real changes and says why someone is inactive', () => {
    expect(skillsIssue([])).toBe('Choose at least one skill.')
    expect(skillsIssue(['VMC'])).toBeUndefined()
    expect(skillChanges(['CNC', 'VMC'], ['VMC', 'CNC'])).toEqual({ added: [], removed: [], changed: false })
    expect(skillChanges(['CNC', 'VMC'], ['VMC', 'Lathe'])).toEqual({ added: ['Lathe'], removed: ['CNC'], changed: true })
    expect(roster.map(machinistStatus)).toEqual(['Active', 'On hold', 'Active'])
  })
})
