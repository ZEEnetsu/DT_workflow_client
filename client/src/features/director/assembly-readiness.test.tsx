// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssemblyReadiness } from './AssemblyReadiness'
import { DirectorPage } from './Director'
import { AuthProvider, type Profile } from '../../state/auth'
import type { Project } from './api'
import type { ProjectAssembly } from '../../domain/types'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const row = (code: string, name: string, extra: Partial<ProjectAssembly>): ProjectAssembly => ({ code, name, parts: 3, pieces: 8, ok: 0, awaiting: 0, rework: 0, rejected: 0, reordered: 0, notDelivered: 0, status: 'Collecting parts', issue: false, units: 1, kits: 0, started: 0, completed: 0, ...extra })
const assemblies: ProjectAssembly[] = [
  row('001', 'Base frame', { ok: 3, awaiting: 2, rework: 1, rejected: 1, reordered: 1, notDelivered: 1 }),
  row('002', 'Head', { parts: 2, pieces: 4, ok: 4, status: 'Ready to build' }),
  row('003', 'Clamp', { parts: 1, pieces: 4, ok: 2, awaiting: 2, status: 'In build', issue: true }),
]
const project = (code: string, status: Project['status']): Project => ({ code, name: `Machine ${code}`, status, revision: 1, codeLocked: status !== 'Draft', client: { name: 'Contact', company: 'Company', email: 'contact@example.com', phone: '', gst: '', address: '' } })

const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Director', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish', 'parts:create'], workspaces: [], comingSoon: [] }
const page = (path: string) => <AuthProvider initialProfile={director}><MemoryRouter initialEntries={[path]}><Routes><Route path="/director/projects/:code" element={<DirectorPage />} /></Routes></MemoryRouter></AuthProvider>
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const serve = (answer: (url: string) => Response) => { const fetcher = vi.fn(async (url: string) => answer(url)); vi.stubGlobal('fetch', fetcher); return fetcher }

describe('Director assembly readiness', () => {
  it('shows the machine ring, status counts and a piece bar, status and issue flag per assembly', async () => {
    const fetcher = serve(() => response({ assemblies }))
    await act(async () => root.render(<AssemblyReadiness machineCode="5069" />))
    await flush()
    expect(fetcher).toHaveBeenCalledWith('/api/projects/5069/assemblies', expect.anything())
    expect(host.querySelector('[role="img"][aria-label="9 of 16 pieces OK"]')?.textContent).toBe('56%OK')
    const counts = host.querySelector('[aria-label="Assemblies by status"]')!.textContent
    expect(counts).toContain('Pieces OK9 of 16')
    expect(counts).toContain('Collecting1')
    expect(counts).toContain('Ready1')
    expect(counts).toContain('In build1')
    expect(counts).toContain('Completed0')
    expect(counts).toContain('With an issue1')
    const rows = [...host.querySelectorAll('li[data-issue]')]
    expect(rows.map((item) => item.querySelector('small')?.textContent)).toEqual(['5069-001', '5069-002', '5069-003'])
    expect(rows[0].textContent).toContain('3 OK2 Awaiting inspection1 In rework1 Rejected · awaiting PPC1 Re-ordered1 Not received')
    expect(rows[0].querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('OK 3, Awaiting inspection 2, In rework 1, Rejected · awaiting PPC 1, Re-ordered 1, Not received 1')
    expect(rows[1].textContent).toContain('Ready')
    expect(rows[2].getAttribute('data-issue')).toBe('true')
    expect(rows[2].textContent).toContain('Issue')
    expect(rows[2].textContent).toContain('In build')
  })

  it('explains an empty machine and a failed load', async () => {
    serve(() => response({ assemblies: [] }))
    await act(async () => root.render(<AssemblyReadiness machineCode="5069" />))
    await flush()
    expect(host.textContent).toContain('No MFG parts on this machine yet.')
    await act(async () => root.unmount())
    root = createRoot(host)
    serve(() => response({ error: 'Project not found.' }, 404))
    await act(async () => root.render(<AssemblyReadiness machineCode="5099" />))
    await flush()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Project not found.Try again')
  })

  it('sits under the project details of published projects only', async () => {
    const fetcher = serve((url) => url === '/api/projects' ? response({ projects: [project('5069', 'Active'), project('5071', 'Draft')], history: [] }) : response({ assemblies }))
    const open = async (code: string) => {
      await act(async () => root.render(page(`/director/projects/${code}`)))
      await flush()
    }
    await open('5069')
    // Details, then the order's machines, then how ready its assemblies are.
    expect(host.querySelector('[aria-label="Project details"]')?.nextElementSibling?.getAttribute('aria-labelledby')).toBe('machines-title')
    expect(host.querySelector('#machines-title')?.closest('section')?.nextElementSibling?.getAttribute('aria-labelledby')).toBe('dir-readiness-title')
    expect(fetcher.mock.calls.map(([url]) => url)).toContain('/api/projects/5069/assemblies')
    expect(host.querySelector('[aria-label="Project actions"] a[href="/director/projects/5069/journey"]')?.textContent?.trim()).toBe('Part journey')
    await act(async () => root.unmount())
    root = createRoot(host)
    fetcher.mockClear()
    await open('5071')
    expect(host.textContent).toContain('Machine 5071')
    expect(host.querySelector('#dir-readiness-title')).toBeNull()
    // A Draft has no journey yet.
    expect(host.querySelector('a[href$="/journey"]')).toBeNull()
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/projects', '/api/projects/5071/machines'])
  })

  it('reloads the counts as soon as the Director adds a part', async () => {
    const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
    try {
      let added = false
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/projects') return response({ projects: [project('5069', 'Active')], history: [] })
        if (url === '/api/models/5069/assemblies') return response({ assemblies: [{ code: '002', name: 'Head', nextPartNo: '5069-002-003' }], nextAssemblyCode: '004' })
        if (init?.method === 'POST') { added = true; return response({ part: { id: 'new', partNo: '5069-002-003' } }) }
        return response({ assemblies: added ? [{ ...assemblies[1], parts: 3, pieces: 5, notDelivered: 1, status: 'Collecting parts' }] : [assemblies[1]] })
      })
      vi.stubGlobal('fetch', fetcher)
      await act(async () => root.render(page('/director/projects/5069')))
      await flush()
      const head = () => host.querySelector('li[data-issue]')!.textContent
      expect(head()).toContain('2 parts · 4 pcs')
      await act(async () => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Add part')!.click())
      await flush()
      const field = (label: string) => [...host.querySelectorAll('label')].find((item) => item.textContent?.trim().startsWith(label))!.querySelector('input')!
      for (const [label, value] of [['Part name', 'Guide pin'], ['Material', 'EN24']]) await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(label), value)
        field(label).dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => host.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
      await flush()
      expect(said()).toContain('5069-002-003 added.')
      expect(fetcher.mock.calls.filter(([url]) => url === '/api/projects/5069/assemblies')).toHaveLength(2)
      expect(head()).toContain('3 parts · 5 pcs')
      expect(head()).toContain('Collecting')
    } finally {
      if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    }
  })
})
