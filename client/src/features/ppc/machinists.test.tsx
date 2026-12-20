// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MachinistsPage } from './Machinists'
import { DemoProvider } from '../../state/store'
import { AuthProvider } from '../../state/auth'
import { createSeedState } from '../../data/demo'
import type { Machinist } from '../../domain/types'
import { machinistChanges, machinistIssues } from '../../domain/machinist-fields'

const roster: Machinist[] = [
  { id: 'm1', code: 'MCH-001', name: 'Sanjay Kumar', skills: ['VMC', 'CNC'], phone: '+91 98111 20001', addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'ppc user', revision: 2 },
  { id: 'm2', code: 'MCH-002', name: 'Imran Shaikh', skills: ['Welding'], addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'ppc user', removedAt: '2026-10-05T09:00:00.000Z', removedBy: 'ppc user' },
  { id: 'm3', code: 'MCH-003', name: 'Arvind Patel', skills: ['Lathe'], email: 'arvind@example.com', addedAt: '2026-10-02T09:00:00.000Z', addedBy: 'ppc user' },
]
const history = [{ id: 'e1', machinistId: 'm2', actor: 'ppc user', role: 'PPC', at: '2026-10-05T09:00:00.000Z', reason: 'Machinist deleted', changes: [{ field: 'status', before: 'Active', after: 'Deleted' }] }]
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

async function renderPage(reply: (url: string, init?: RequestInit) => Response | undefined) {
  // A fresh Response per call: background workspace requests must not consume the directory body.
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => reply(String(url), init) ?? (String(url).startsWith('/api/machinists') ? response({ machinists: roster, history }) : response(createSeedState())))
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={createSeedState()} initialReady><MachinistsPage /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}
const sent = (fetcher: ReturnType<typeof vi.fn>, method: string) => { const call = fetcher.mock.calls.find((item) => (item[1] as RequestInit | undefined)?.method === method)!; return { url: call[0] as string, body: JSON.parse(String((call[1] as RequestInit).body ?? 'null')) } }

describe('PPC machinist directory', () => {
  it('lists active machinists with ID, skills and contact, and keeps deleted ones on their own tab with history', async () => {
    await renderPage(() => undefined)
    expect(table()).toContain('MCH-001')
    expect(table()).toContain('VMC')
    expect(host.querySelector('a[href="tel:+919811120001"]')?.textContent).toBe('+91 98111 20001')
    expect(host.querySelector('a[href="mailto:arvind@example.com"]')).not.toBeNull()
    expect(table()).not.toContain('Imran Shaikh')
    expect((await menuItems('Sanjay Kumar')).map((item) => item.textContent)).toEqual(['Edit', 'Delete'])
    await act(async () => document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    // The history is one press away, beside Download.
    await click(button('More for Machinists'))
    await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Directory history'))
    expect(document.body.textContent).toContain('Machinist deleted · Imran Shaikh (MCH-002)')
    await click(button('Close directory history', document.body))
    await click(button('Deleted'))
    expect(table()).toContain('Imran Shaikh')
    expect((await menuItems('Imran Shaikh')).map((item) => item.textContent)).toEqual(['Restore'])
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

  it('adds a machinist only once name and a skill are given, showing errors beside the fields', async () => {
    const fetcher = await renderPage((_url, init) => init?.method === 'POST' ? response({ ...roster[0], id: 'm4', code: 'MCH-004', name: 'Neha Joshi', skills: ['Tapping', 'Welding'] }) : undefined)
    await click(button('Add machinist'))
    const dialog = host.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('A machinist ID (MCH-…) is assigned when you save.')
    await type(field(dialog, 'Phone'), '12')
    await submit(dialog)
    expect(fetcher.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'POST')).toBe(false)
    expect(field(dialog, 'Full name').getAttribute('aria-invalid')).toBe('true')
    expect(dialog.textContent).toContain('Name is required.')
    expect(dialog.textContent).toContain('Choose at least one skill.')
    expect(dialog.textContent).toMatch(/valid phone number/)
    expect(dialog.querySelector('.ui-msg')?.textContent).toBe('Correct the highlighted fields.')
    await type(field(dialog, 'Full name'), ' Neha Joshi ')
    await click(field(dialog, 'Welding'))
    await click(field(dialog, 'Tapping'))
    expect(dialog.textContent).toContain('2 of 8 selected')
    await type(field(dialog, 'Phone'), '')
    await submit(dialog)
    const post = sent(fetcher, 'POST')
    expect(post.url).toBe('/api/machinists')
    expect(post.body).toEqual({ name: 'Neha Joshi', skills: ['Welding', 'Tapping'], phone: '', email: '', accountLoginId: '' })
    expect(host.textContent).toContain('Neha Joshi added as MCH-004.')
  })

  it('edits a machinist with a live review of the changes and the record revision', async () => {
    const fetcher = await renderPage((_url, init) => init?.method === 'PUT' ? response({ ...roster[0], skills: ['VMC', 'CNC', 'Lathe'], email: 'sanjay@example.com', revision: 3 }) : undefined)
    await action('Sanjay Kumar', 'Edit')
    const dialog = host.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('MCH-001')
    expect(field(dialog, 'Full name').value).toBe('Sanjay Kumar')
    expect(field(dialog, 'VMC').checked).toBe(true)
    expect(dialog.textContent).toContain('No changes yet.')
    expect(button('Save changes', dialog).disabled).toBe(true)
    await click(field(dialog, 'Lathe'))
    await type(field(dialog, 'Email'), 'sanjay@example.com')
    expect(dialog.textContent).toContain('2 changes to save')
    expect(dialog.textContent).toContain('VMC, CNC, Lathe')
    await submit(dialog)
    const put = sent(fetcher, 'PUT')
    expect(put.url).toBe('/api/machinists/m1')
    expect(put.body).toEqual({ name: 'Sanjay Kumar', skills: ['VMC', 'CNC', 'Lathe'], phone: '+91 98111 20001', email: 'sanjay@example.com', accountLoginId: '', revision: 2 })
    expect(host.textContent).toContain('Sanjay Kumar (MCH-001) saved.')
  })

  it('deletes after a confirmation and restores from the Deleted tab', async () => {
    const fetcher = await renderPage((_url, init) => init?.method === 'DELETE' ? response({ ...roster[0], removedAt: '2026-11-01' }) : init?.method === 'POST' ? response({ ...roster[1], removedAt: undefined }) : undefined)
    await action('Sanjay Kumar', 'Delete')
    let dialog = host.querySelector('dialog[open]')!
    expect(dialog.textContent).toContain('can be restored later')
    await click(button('Delete machinist', dialog)); await flush()
    expect(sent(fetcher, 'DELETE').url).toBe('/api/machinists/m1')
    expect(host.textContent).toContain('Sanjay Kumar deleted.')
    await click(button('Deleted'))
    await action('Imran Shaikh', 'Restore')
    dialog = host.querySelector('dialog[open]')!
    await click(button('Restore machinist', dialog)); await flush()
    expect(sent(fetcher, 'POST').url).toBe('/api/machinists/m2/restore')
    expect(host.textContent).toContain('Imran Shaikh restored.')
  })
})

describe('machinist form rules', () => {
  it('requires a name and a skill, checks optional contact details and lists only real changes', () => {
    expect(machinistIssues({ name: 'A', skills: ['VMC'], phone: '', email: '', accountLoginId: '' })).toEqual({})
    expect(Object.keys(machinistIssues({ name: ' ', skills: [], phone: 'abc', email: 'x@', accountLoginId: '' }))).toEqual(['name', 'skills', 'phone', 'email'])
    const before = { name: 'Sanjay', skills: ['CNC', 'VMC'] as const, phone: '', email: '', accountLoginId: '' }
    expect(machinistChanges({ ...before, skills: [...before.skills] }, { name: ' Sanjay ', skills: ['VMC', 'CNC'], phone: '', email: '', accountLoginId: '' })).toEqual([])
    expect(machinistChanges({ ...before, skills: [...before.skills] }, { ...before, skills: ['VMC'], phone: '98765 43210' }).map((change) => change.label)).toEqual(['Skills', 'Phone'])
  })
})
