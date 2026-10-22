// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MachinistsPage } from './Machinists'
import { ppcColumns } from './columns'
import { DemoProvider } from '../../state/store'
import { AuthProvider } from '../../state/auth'
import { createSeedState } from '../../data/demo'
import type { Machinist } from '../../domain/types'

const roster: Machinist[] = [
  { id: 'm1', employeeId: 'DT-101', name: 'Sanjay Kumar', addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'ppc user' },
  { id: 'm2', employeeId: 'DT-102', name: 'Imran Shaikh', addedAt: '2026-10-01T09:00:00.000Z', addedBy: 'ppc user', removedAt: '2026-10-05T09:00:00.000Z', removedBy: 'ppc user' },
]
const history = [{ id: 'e1', machinistId: 'm2', actor: 'ppc user', role: 'PPC', at: '2026-10-05T09:00:00.000Z', reason: 'Machinist removed', changes: [{ field: 'status', before: 'Active', after: 'Removed' }] }]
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
const button = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.includes(label) || item.getAttribute('aria-label') === label)!

describe('PPC machinist roster', () => {
  it('lists active machinists, shows removed ones separately with history, and adds new ones', async () => {
    // A fresh Response per call: background workspace requests must not consume the roster body.
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => init?.method === 'POST' ? response({ ...roster[0], id: 'm3', name: 'Neha Joshi', employeeId: 'DT-103' }) : String(url).startsWith('/api/machinists') ? response({ machinists: roster, history }) : response(createSeedState()))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={createSeedState()} initialReady><MachinistsPage /></DemoProvider></AuthProvider></MemoryRouter>))
    await flush()
    const table = () => host.querySelector('table')!.textContent!
    expect(table()).toContain('DT-101')
    expect(table()).not.toContain('Imran Shaikh')
    expect(host.textContent).toContain('Machinist removed · Imran Shaikh')
    await act(async () => button('Removed').click())
    expect(table()).toContain('Imran Shaikh')
    await act(async () => button('Add machinist').click())
    const dialog = host.querySelector('dialog[aria-labelledby="add-machinist-title"]')!
    const [name, employeeId] = dialog.querySelectorAll('input')
    const type = async (input: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }) }
    await type(name, ' Neha Joshi '); await type(employeeId, 'DT-103')
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const post = fetcher.mock.calls.find((call) => call[1]?.method === 'POST')!
    expect(post[0]).toBe('/api/machinists')
    expect(JSON.parse(String(post[1]!.body))).toEqual({ name: 'Neha Joshi', employeeId: 'DT-103' })
    expect(host.textContent).toContain('Neha Joshi added')
  })

  it('offers only active machinists on the PPC sheet and marks a removed one on existing parts', () => {
    const column = ppcColumns(roster).find((item) => item.key === 'material.assignedMachinist')!
    const part = createSeedState().parts[0]
    expect(column.options!(part)).toEqual(['', 'Sanjay Kumar'])
    expect(column.optionLabel!('Sanjay Kumar')).toBe('Sanjay Kumar · DT-101')
    expect(renderToStaticMarkup(<>{column.renderOption!('Imran Shaikh', part)}</>)).toContain('· removed')
  })
})
