// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectEditor } from './ProjectEditor'
import type { Project } from './api'
import { AuthProvider, type Profile } from '../../state/auth'

// A draft order saved months ago: its delivery date has passed since.
const project: Project = {
  projectId: 'p-1', code: '6100', modelCode: '6100', orderNo: 1, name: 'Inspection Station', status: 'Draft', revision: 1, codeLocked: false, modelOrders: 1,
  serialPrefix: 'IS', machineCount: 1, machineNames: ['1-IS6100'], expectedDeliveryDate: '2025-01-15', estimatedBudget: '125000',
  client: { name: 'Alex Rao', company: 'Acme', email: 'alex@acme.test', phone: '', gst: '', address: '' },
}
const director: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Director', roles: ['director'] }, permissions: ['projects:read', 'projects:write', 'projects:publish'], workspaces: [], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const input = (name: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"], #${name}`)!
const type = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })) })
}
const button = (label: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!
const click = async (element: HTMLElement) => { await act(async () => element.click()); await flush() }
const hint = (key: string) => host.querySelector(`#hint-${key}`)?.textContent

async function open(fetcher: ReturnType<typeof vi.fn>, onSaved = vi.fn(async () => undefined)) {
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<AuthProvider initialProfile={director}><MemoryRouter initialEntries={['/director/projects/6100/edit']}><ProjectEditor existing={project} onSaved={onSaved} /></MemoryRouter></AuthProvider>))
  await flush()
  return onSaved
}

describe('Director order editor', () => {
  it('shows the server message beside a field before saving and clears it once fixed', async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => response({ models: [] }))
    await open(fetcher)
    expect(input('expectedDeliveryDate').getAttribute('min')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    await type(input('estimatedBudget'), '12.345')
    await type(input('name'), 'I')
    await click(button('Continue'))
    expect(hint('estimatedBudget')).toBe('Enter the estimated budget as a number with up to two decimals, like 1250.50.')
    expect(hint('name')).toBe('Model name needs at least 2 characters.')
    expect(input('name').getAttribute('aria-invalid')).toBe('true')
    // The message follows the value as it is corrected.
    await type(input('estimatedBudget'), '0')
    expect(hint('estimatedBudget')).toBe('Estimated budget must be more than zero.')
    await type(input('estimatedBudget'), '1250.50')
    await type(input('name'), 'Inspection Station')
    expect(input('estimatedBudget').getAttribute('aria-invalid')).toBe('false')
    expect(input('name').getAttribute('aria-invalid')).toBe('false')
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  })

  it('asks a reason for a model code change and keeps the passed delivery date the order was saved with', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PATCH' ? response({ ...project, code: '6101', modelCode: '6101', revision: 2 }) : response({ models: [] }))
    const onSaved = await open(fetcher)
    await type(input('code'), '6101')
    await click(button('Save changes'))
    const dialog = host.querySelector('[role="alertdialog"]')!
    expect(dialog.textContent).toContain('The model code will change from 6100 to 6101.')
    const reason = dialog.querySelector('textarea')!
    await click(button('Confirm change'))
    expect(dialog.textContent).toContain('Reason for the code change is required.')
    await type(reason, 'ok')
    await click(button('Confirm change'))
    expect(dialog.textContent).toContain('Write a short reason for the code change in words (at least 4 characters).')
    expect(fetcher.mock.calls.some(([, call]) => call?.method === 'PATCH')).toBe(false)
    await type(reason, 'Client renumbered the series')
    await click(button('Confirm change'))
    const [url, init] = fetcher.mock.calls.find(([, call]) => call?.method === 'PATCH')!
    expect(url).toBe('/api/projects/6100')
    expect(JSON.parse(String(init!.body))).toMatchObject({ code: '6101', confirmCodeChange: true, reason: 'Client renumbered the series', expectedDeliveryDate: '2025-01-15', revision: 1 })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ code: '6101' }))
  })
})
