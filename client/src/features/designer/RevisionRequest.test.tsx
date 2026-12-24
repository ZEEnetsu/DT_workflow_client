// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesignerPage } from './Designer'
import { createSeedState } from '../../data/demo'
import { DemoProvider, useDemo } from '../../state/store'
import { AuthProvider, type Profile } from '../../state/auth'
import type { Attachment, Part } from '../../domain/types'

const profile: Profile = { user: { id: 'designer', loginId: 'designer', displayName: 'Designer', roles: ['designer'] }, permissions: ['parts:read', 'parts.design:write', 'drawings:download'], workspaces: [{ key: 'designer', label: 'Designer', path: '/designer' }], comingSoon: [] }
const at = '2026-12-10T06:00:00Z'
const attachment = (type: Attachment['type'], name: string, rev?: number): Attachment => ({ id: `saved:${name}`, name, type, attachedAt: at, ...(rev ? { rev } : {}) })
const locked: Part = {
  id: 'a', revision: 3, machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Precision plate', assemblyName: 'Main frame', material: 'EN8', quantity: 1, priority: 'Normal', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' },
  drawing: attachment('PDF', 'plate.pdf'), step: attachment('STEP', 'plate.STP'), drawingLock: 'PO sent', drawingStages: [{ orderCode: '5069', stage: 'PO sent', detail: '4 pcs · Apex · PO-26-00012' }],
}
const pdf = (name = '5069-001-001-rev1.pdf') => new File(['%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n'], name, { type: 'application/pdf' })
const step = () => new File(['ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'], '5069-001-001-rev1.STP')
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const pendingRevision = { id: '11111111-1111-4111-8111-111111111111', rev: 1, reason: 'Hole moved 2 mm', requestedAt: at, requestedBy: 'Designer' }

let host: HTMLDivElement, root: Root, context: ReturnType<typeof useDemo>
function Probe() { context = useDemo(); return null }
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const click = async (element: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element.click()); await flush() }
const dialog = () => document.querySelector('dialog')!
const choose = async (slot: string, file: File) => {
  const input = dialog().querySelector<HTMLInputElement>(`[data-slot="${slot}"] input[type="file"]`)!
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  await flush()
}
const write = (text: string) => act(async () => {
  const field = dialog().querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})
/** Requests go to the Director from the part's details. */
const details = () => click(button('Open 5069-001-001 details'))
const openRequest = async () => { await details(); await click(button('Request revision')) }
const panel = () => document.querySelector<HTMLElement>('[data-row-editor]')!
const submit = async () => { await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }

async function render(extra: Partial<Part> = {}, answer: () => Response = () => reply({ pendingRevision })) {
  const state = { current: { ...createSeedState(), parts: [{ ...locked, ...extra }] } }
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/workspace') return reply(state.current)
    if (url === '/api/parts/a/revisions' && init?.method === 'POST') {
      const result = answer()
      if (result.ok) state.current.parts[0] = { ...state.current.parts[0], pendingRevision }
      return result
    }
    if (url === `/api/revisions/${pendingRevision.id}/withdraw`) {
      const { pendingRevision: _gone, ...rest } = state.current.parts[0]
      state.current.parts[0] = rest
      return reply({ id: pendingRevision.id, status: 'Withdrawn' })
    }
    return reply({ error: 'Unavailable in this test.' }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={['/designer']}><AuthProvider initialProfile={profile}><DemoProvider initialState={state.current} initialReady><DesignerPage /><Probe /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return { fetcher, sent: () => fetcher.mock.calls.filter(([url]) => url === '/api/parts/a/revisions') }
}
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true } })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value() { /* jsdom */ } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); window.localStorage.clear(); window.sessionStorage.clear()
  for (const [target, key, original] of [[HTMLDialogElement.prototype, 'showModal', showModal], [HTMLElement.prototype, 'scrollIntoView', scrollIntoView]] as const) {
    if (original) Object.defineProperty(target, key, original); else delete (target as unknown as Record<string, unknown>)[key]
  }
})

describe('Request revision', () => {
  it('sends the revised drawing, STEP and reason for a locked part, then shows the request as pending', async () => {
    const { sent } = await render()
    await openRequest()
    expect(dialog().textContent).toContain('Rev 1')
    expect(dialog().textContent).toContain('PO sent')
    expect(dialog().textContent).toContain('4 pcs · Apex · PO-26-00012')
    // The vendor holds the old STEP: a later upload would not reach it.
    expect(dialog().textContent).toContain('one uploaded later is not emailed to the vendor')
    // Each file row reads from what is in use now to the new file.
    const row = (slot: string) => dialog().querySelector(`[data-slot="${slot}"] .rv-swap`)!.textContent
    expect(row('drawing')).toBe('plate.pdfChoose the new PDF')
    expect(row('step')).toBe('plate.STPRemoved on approval')
    expect(row('dxf')).toBe('none nowStays empty')
    expect(dialog().textContent).toContain('Rev 0 → Rev 1 · no files yet')
    await choose('drawing', pdf())
    await choose('step', step())
    expect(row('drawing')).toMatch(/^plate\.pdf5069-001-001-rev1\.pdf\d+ KB$/)
    expect(row('step')).toMatch(/^plate\.STP5069-001-001-rev1\.STP\d+ KB$/)
    expect(dialog().textContent).toContain('Rev 0 → Rev 1 · 2 new files')
    expect(dialog().textContent).not.toContain('is removed on approval')
    await write('Hole moved 2 mm')
    await submit()
    const form = sent()[0][1]!.body as FormData
    expect([form.get('revision'), form.get('reason'), (form.get('drawing') as File).name, (form.get('step') as File).name, form.get('dxf')]).toEqual(['3', 'Hole moved 2 mm', '5069-001-001-rev1.pdf', '5069-001-001-rev1.STP', null])
    expect(document.querySelector('dialog')).toBeNull()
    expect(context.notice?.text).toContain('Rev 1 of 5069-001-001 sent to the Director')
    // The sheet only says where the request is; the details hold it.
    expect(host.querySelector('[data-file-field="drawing"]')!.textContent).toContain('Rev 1 at Director')
    expect(panel().textContent).toContain('Rev 1 is waiting for the Director')
    expect(button('Request revision')).toBeUndefined()
  })

  it('needs a valid PDF and a reason in words before it sends anything', async () => {
    const { sent } = await render()
    await openRequest()
    await submit()
    expect(dialog().textContent).toContain('Choose the revised PDF drawing.')
    expect(dialog().textContent).toContain('Reason is required.')
    await choose('drawing', new File(['not a pdf'], '5069-001-001 plate.pdf', { type: 'application/pdf' }))
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBeTruthy()
    expect(button('Choose PDF file', dialog())).toBeTruthy()
    await choose('drawing', step())
    await write('ok')
    await submit()
    expect(sent()).toHaveLength(0)
  })

  it('keeps the files and reason when the server refuses the request', async () => {
    await render({}, () => reply({ error: '5069-001-001 changed. Refresh and try again.' }, 409))
    await openRequest()
    await choose('drawing', pdf())
    await write('Hole moved 2 mm')
    await submit()
    expect(dialog().textContent).toContain('5069-001-001 changed. Refresh and try again.')
    expect(dialog().textContent).toContain('5069-001-001-rev1.pdf')
    expect(dialog().querySelector('textarea')!.value).toBe('Hole moved 2 mm')
    expect(button('Send to the Director', dialog()).disabled).toBe(false)
  })

  it('offers no request while the drawing is still open to change', async () => {
    await render({ drawingLock: undefined, drawingStages: undefined })
    expect(button('Replace PDF for 5069-001-001')).toBeTruthy()
    await details()
    expect(panel().textContent).toContain('Drawing attached')
    expect(button('Request revision')).toBeUndefined()
  })

  it('locks every file while a request waits, and withdraws it after a second step', async () => {
    const { fetcher } = await render({ pendingRevision, lateCadUpload: ['DXF'] })
    expect(button('Upload DXF for 5069-001-001')).toBeUndefined()
    // The locked cell opens the details, where the request waits.
    await click(button('Rev 1 of 5069-001-001 is at the Director: open details'))
    expect(panel().textContent).toContain('Rev 1 is waiting for the Director')
    expect(button('Request revision')).toBeUndefined()
    await click(button('Withdraw request', panel()))
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/withdraw'))).toBe(false)
    expect(panel().textContent).toContain('Its files are deleted')
    await click(button('Keep it', panel()))
    await click(button('Withdraw request', panel()))
    await click(button('Withdraw and delete its files', panel()))
    expect(fetcher.mock.calls.some(([url]) => url.endsWith('/withdraw'))).toBe(true)
    expect(host.textContent).not.toContain('Rev 1 at Director')
    expect(panel().textContent).not.toContain('waiting for the Director')
    expect(button('Request revision', panel())).toBeTruthy()
  })

  it('shows the Rev number and the drawings it replaced', async () => {
    await render({ drawing: attachment('PDF', '5069-001-001-rev1.pdf', 1), revisions: [{ rev: 0, drawing: attachment('PDF', 'plate.pdf'), replacedAt: at, requestedBy: 'Dev Shah', approvedBy: 'Meera Iyer', reason: 'Hole moved 2 mm' }] })
    expect(host.querySelector('[data-file-field="drawing"]')!.textContent).toContain('Rev 1')
    await details()
    await click(button('Earlier drawings1'))
    const earlier = panel().querySelector('section[aria-label="Earlier drawings"]')!
    expect(earlier.textContent).toContain('Hole moved 2 mm')
    expect(earlier.textContent).toContain('Dev Shah, approved by Meera Iyer')
    expect(button('PDF', earlier)).toBeTruthy()
  })
})
