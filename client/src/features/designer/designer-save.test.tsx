// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesignerPage } from './Designer'
import { DemoProvider, useDemo } from '../../state/store'
import { AuthProvider, type Profile } from '../../state/auth'
import { createSeedState } from '../../data/demo'

const profile: Profile = { user: { id: 'd', loginId: 'designer', displayName: 'designer user', roles: ['designer'] }, permissions: ['parts:read', 'parts.design:write', 'drawings:upload'], workspaces: [{ key: 'designer', label: 'Designer', path: '/designer' }], comingSoon: [] }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
// File checks read the file asynchronously, so a busy machine needs a few more turns before the page settles.
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await flush() }
const pdf = (name: string, content = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n') => new File([content], name, { type: 'application/pdf' })
let host: HTMLDivElement, root: Root
// jsdom has no modal dialogs; the save review opens as one.
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})

function Notice() {
  const { notice } = useDemo()
  return <p id="notice">{notice?.text}</p>
}
/** Part numbers of the MFG rows still waiting for their first PDF drawing. */
const waitingForPdf = () => [...host.querySelectorAll('button[aria-label^="Upload PDF for "]')].map((button) => button.getAttribute('aria-label')!.slice('Upload PDF for '.length))
const pick = async (partNo: string, file: File) => {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="Choose PDF for ${partNo}"]`)!
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  await settle()
}
/** Save in the sheet header, then Save changes in the review dialog. */
const saveAll = async () => {
  await act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent?.trim().startsWith('Save ('))!.click())
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('dialog[aria-labelledby="save-sheet-title"] button')].find((button) => button.textContent?.includes('Save changes'))!.click())
  await settle()
}

async function render(upload: (count: number) => Response, save: () => Response = () => response({ error: 'Unexpected save' }, 500)) {
  const seed = createSeedState()
  let uploads = 0
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/attachments?')) return upload(++uploads)
    if (url === '/api/workspace') return response(seed)
    if (url === '/api/parts/batch') return save()
    return response({ error: `Unexpected ${url}` }, 500)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={['/designer']}><AuthProvider initialProfile={profile}><DemoProvider initialState={seed} initialReady><DesignerPage /><Notice /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}

describe('Designer Save all', () => {
  it('refuses a file the server would refuse as soon as it is chosen', async () => {
    await render(() => response({}))
    const [first] = waitingForPdf()
    await pick(first, pdf(`${first} plate.pdf`, 'Hello, not a drawing'))
    expect(host.textContent).toContain('This file is not a PDF. Export the drawing as a PDF, then upload it.')
    expect(host.querySelector('[aria-label="Unsaved sheet changes"]')).toBeNull()
  })

  it('refuses a drawing whose name does not start with the part number, and takes it once renamed', async () => {
    const fetcher = await render(() => response({}))
    const [first] = waitingForPdf()
    await pick(first, pdf('base plate.pdf'))
    expect(host.textContent).toContain(`The file name must start with the part number ${first}, e.g. ${first}.pdf. This file is named "base plate.pdf".`)
    expect(host.querySelector('[aria-label="Unsaved sheet changes"]')).toBeNull()
    await pick(first, pdf(`${first} base plate.pdf`))
    expect(host.textContent).not.toContain('The file name must start with the part number')
    expect(host.textContent).toContain('1 unsaved')
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/attachments?'))).toBe(false)
  })

  it('keeps the files stored before a failed upload, reloads, and says what was saved', async () => {
    const fetcher = await render((count) => count === 1
      ? response({ attachment: { id: 'stored-1', name: 'first.pdf', type: 'PDF', attachedAt: '2026-10-22T00:00:00Z' }, revision: 2 })
      : response({ error: 'The part changed after you opened it. Refresh the list.' }, 409))
    const [first, second] = waitingForPdf()
    await pick(first, pdf(`${first} first.pdf`))
    await pick(second, pdf(`${second} second.pdf`))
    expect(host.textContent).toContain('2 unsaved')
    const reloads = () => fetcher.mock.calls.filter(([url]) => url === '/api/workspace').length
    const loaded = reloads()
    await saveAll()
    const calls = fetcher.mock.calls.map(([url]) => String(url))
    expect(calls.filter((url) => url.includes('/attachments?'))).toHaveLength(2)
    // The workspace reloads so revisions match the stored file; nothing else is saved.
    expect(reloads()).toBe(loaded + 1)
    expect(calls).not.toContain('/api/parts/batch')
    expect(host.querySelector('#notice')!.textContent).toBe(`The part changed after you opened it. Refresh the list. Saved: Drawing PDF for ${first}. Your other edits are still pending.`)
    // Only the file that failed is still waiting to be saved.
    expect(host.textContent).toContain('1 unsaved')
    expect(host.querySelector(`[title="${second} second.pdf"]`)).not.toBeNull()
    expect(host.querySelector(`[title="${first} first.pdf"]`)).toBeNull()
  })

  it('reloads and names the stored files when the sheet save after them fails', async () => {
    const fetcher = await render(() => response({ attachment: { id: 'stored-1', name: 'first.pdf', type: 'PDF', attachedAt: '2026-10-22T00:00:00Z' }, revision: 2 }), () => response({ error: 'Parts changed meanwhile. Refresh the list.' }, 409))
    const [first] = waitingForPdf()
    await pick(first, pdf(`${first} first.pdf`))
    await saveAll()
    const calls = fetcher.mock.calls.map(([url]) => String(url))
    expect(calls.lastIndexOf('/api/workspace')).toBeGreaterThan(calls.indexOf('/api/parts/batch'))
    expect(host.querySelector('#notice')!.textContent).toBe(`Parts changed meanwhile. Refresh the list. Saved: Drawing PDF for ${first}. Your other edits are still pending.`)
    // The stored file is no longer pending, so a retry does not upload it again.
    expect(host.querySelector('[aria-label="Unsaved sheet changes"]')).toBeNull()
  })
})
