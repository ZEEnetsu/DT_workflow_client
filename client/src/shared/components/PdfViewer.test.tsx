// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfViewer } from './PdfViewer'
import { AttachmentButton } from './ui'
import { AuthProvider, type Profile } from '../../state/auth'
import type { Attachment } from '../../domain/types'

const originalPreview = vi.hoisted(() => vi.fn())
vi.mock('../../lib/storage', () => ({ attachmentPreviewUrl: originalPreview, attachmentUrl: (file: Attachment) => `/api/attachments/${file.id}` }))
const attachment: Attachment = { id: 'drawing.pdf', name: 'Machine drawing.pdf', type: 'PDF', attachedAt: '' }
const profile = (designer = false): Profile => ({ user: { id: 'viewer', loginId: 'viewer', displayName: 'Drawing reviewer', roles: [designer ? 'designer' : 'ppc'] }, permissions: ['drawings:read', ...(designer ? ['drawings:download'] : [])], workspaces: [], comingSoon: [] })
const png = () => new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { headers: { 'content-type': 'image/png' } })
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
let createUrl: ReturnType<typeof vi.fn>
let revokeUrl: ReturnType<typeof vi.fn>
const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true })
const button = (name: string) => {
  const value = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.getAttribute('aria-label') === name || item.textContent?.trim() === name)
  if (!value) throw new Error(`Missing button: ${name}`)
  return value
}
const flush = () => act(async () => {})
const click = async (name: string) => { await act(async () => { const target = button(name); target.focus(); target.click() }); await flush() }
const image = () => document.querySelector<HTMLImageElement>('[role="dialog"] img')
async function mountViewer(onClose = vi.fn()) {
  await act(async () => root.render(<PdfViewer attachment={attachment} onClose={onClose} />))
  await flush()
  return onClose
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: showModal })
  document.body.innerHTML = '<button id="opener">Open drawing</button><div id="test-root"></div>'
  document.getElementById('opener')!.focus()
  root = createRoot(document.getElementById('test-root')!)
  let next = 0
  createUrl = vi.fn(() => `blob:page-${++next}`); revokeUrl = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: createUrl, revokeObjectURL: revokeUrl })
  fetchMock = vi.fn(async (url: string) => url.endsWith('/pages') ? Response.json({ pageCount: 2 }) : png())
  vi.stubGlobal('fetch', fetchMock)
  originalPreview.mockResolvedValue('blob:original-pdf')
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.unstubAllGlobals(); vi.clearAllMocks()
})

describe('DXF attachment previews', () => {
  it('previews ASCII source as text and keeps the original download available', async () => {
    const dxf: Attachment = { id: 'outline', name: 'precision-outline.DXF', type: 'DXF', attachedAt: '' }
    const source = '0\nSECTION\n2\nENTITIES\n999\n<script>window.injected = true</script>\n0\nENDSEC\n0\nEOF\n'
    fetchMock.mockResolvedValue(new Response(source))
    await act(async () => root.render(<AuthProvider initialProfile={profile(true)}><AttachmentButton attachment={dxf} /></AuthProvider>))
    await click('DXF file')
    expect(originalPreview).toHaveBeenCalledWith(dxf)
    expect(document.querySelector('[role="dialog"] pre')?.textContent).toBe(source)
    expect(document.querySelector('[role="dialog"] script, [role="dialog"] canvas, [role="dialog"] iframe')).toBeNull()
    expect(document.querySelector('a[download]')?.getAttribute('download')).toBe(dxf.name)
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('DXF source preview · first 64 KB')
    await click('Close file preview')
    expect(document.activeElement?.textContent).toBe('DXF file')
  })

  it('offers a safe original download for binary DXF without rendering binary as text', async () => {
    const dxf: Attachment = { id: 'binary', name: 'precision-binary.dxf', type: 'DXF', attachedAt: '' }
    fetchMock.mockResolvedValue(new Response('AutoCAD Binary DXF\r\n\u001a\u0000binary-data'))
    await act(async () => root.render(<AuthProvider initialProfile={profile(true)}><AttachmentButton attachment={dxf} /></AuthProvider>))
    await click('DXF file')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Binary DXF file. Download and open it in CAD software')
    expect(document.querySelector('[role="dialog"] pre, [role="dialog"] canvas, [role="dialog"] iframe')).toBeNull()
    expect(document.querySelector('a[download]')?.getAttribute('download')).toBe(dxf.name)
  })
})

describe('view-only drawing interactions', () => {
  it('acknowledges a replacement only after a PDF page image loads', async () => {
    const onViewed = vi.fn()
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Preview unavailable.' }, { status: 503 }))
    await act(async () => root.render(<AuthProvider initialProfile={profile()}><AttachmentButton attachment={attachment} attention onViewed={onViewed} /></AuthProvider>))
    await click('View PDF')
    expect(onViewed).not.toHaveBeenCalled()
    await click('Try again')
    expect(image()).not.toBeNull()
    expect(onViewed).not.toHaveBeenCalled()
    await act(async () => image()!.dispatchEvent(new Event('load')))
    expect(onViewed).toHaveBeenCalledOnce()
    await act(async () => image()!.dispatchEvent(new Event('load')))
    expect(onViewed).toHaveBeenCalledOnce()
  })

  it('PPC opens page images without calling the original-file helper or showing download/print controls', async () => {
    await act(async () => root.render(<AuthProvider initialProfile={profile()}><AttachmentButton attachment={attachment} /></AuthProvider>))
    await click('View PDF')
    expect(image()?.alt).toBe('Machine drawing.pdf, page 1')
    expect(originalPreview).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/attachments/drawing.pdf/pages', '/api/attachments/drawing.pdf/pages/1'])
    for (const [, options] of fetchMock.mock.calls) expect(options).toMatchObject({ credentials: 'same-origin', cache: 'no-store' })
    expect(document.querySelector('iframe,object,embed,a[download]')).toBeNull()
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('View only')
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('Download')
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('Print')
    await click('Close drawing preview')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement?.textContent).toBe('View PDF')
  })

  it('preserves Designer original-file preview and download', async () => {
    await act(async () => root.render(<AuthProvider initialProfile={profile(true)}><AttachmentButton attachment={attachment} /></AuthProvider>))
    await click('View PDF')
    expect(originalPreview).toHaveBeenCalledWith(attachment)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(document.querySelector('iframe')?.getAttribute('src')).toBe('blob:original-pdf')
    expect(document.querySelector('a[download]')?.getAttribute('download')).toBe(attachment.name)
    await click('Close file preview')
  })

  it('supports page bounds, zoom, fit and object-URL cleanup', async () => {
    await mountViewer()
    expect(button('Previous page').disabled).toBe(true)
    expect(button('Next page').disabled).toBe(false)
    await click('Zoom in')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('125%')
    expect(image()?.style.transform).toContain('scale(1.25)')
    await click('Turn')
    expect(image()?.style.transform).toContain('rotate(90deg)')
    await click('Zoom out')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Fit')
    for (let n = 0; n < 5; n++) await click('Zoom in')
    expect(button('Zoom in').disabled).toBe(true)
    await click('Fit to window')
    expect(button('Zoom out').disabled).toBe(true)
    await click('Next page')
    expect(image()?.alt).toContain('page 2')
    expect(button('Next page').disabled).toBe(true)
    expect(revokeUrl).toHaveBeenCalledWith('blob:page-1')
    await click('Previous page')
    expect(image()?.alt).toContain('page 1')
    expect(revokeUrl).toHaveBeenCalledWith('blob:page-2')
    await act(async () => root.unmount())
    expect(revokeUrl).toHaveBeenCalledWith('blob:page-3')
    root = createRoot(document.getElementById('test-root')!)
  })

  it('opens as a modal window, which keeps the focus inside, and gives the focus back when dismissed', async () => {
    const onClose = await mountViewer()
    expect(showModal).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button('Close drawing preview'))
    // The browser turns Escape into `cancel` on an open modal.
    await act(async () => document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => root.render(null))
    expect(document.activeElement?.id).toBe('opener')
  })

  it('changes size and page from the keyboard', async () => {
    await mountViewer()
    const press = (key: string) => act(async () => { document.querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
    await press('+')
    expect(image()?.style.transform).toContain('scale(1.25)')
    await press('0')
    expect(image()?.style.transform).toContain('scale(1)')
    await press('ArrowRight'); await flush()
    expect(image()?.alt).toContain('page 2')
  })

  it('shows a failed preview and retries without falling back to the original PDF', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Preview is busy. Try again.' }, { status: 503 }))
    await mountViewer()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Preview is busy')
    expect(image()).toBeNull()
    await click('Try again')
    expect(image()?.alt).toContain('page 1')
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes('/pages'))).toBe(true)
    expect(originalPreview).not.toHaveBeenCalled()
  })

  it('fails closed if the image endpoint returns PDF bytes or an expired session', async () => {
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/pages') ? Response.json({ pageCount: 2 }) : new Response('%PDF-1.4 source', { headers: { 'content-type': 'application/pdf' } }))
    await mountViewer()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Invalid drawing preview')
    expect(createUrl).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/pages') ? Response.json({ pageCount: 2 }) : Response.json({ error: 'Sign in first.' }, { status: 401 }))
    await click('Try again')
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Sign in first')
    expect(document.querySelector('iframe,object,embed,a[download]')).toBeNull()
    expect(fetchMock.mock.calls.every(([url]) => String(url).includes('/pages'))).toBe(true)
  })

  it('rejects invalid page counts before fetching page bytes', async () => {
    fetchMock.mockResolvedValue(Response.json({ pageCount: 41 }))
    await mountViewer()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Invalid drawing preview')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(createUrl).not.toHaveBeenCalled()
  })

  it('aborts outstanding page requests on close without creating an orphaned URL', async () => {
    let complete!: (value: Response) => void
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/pages') ? Response.json({ pageCount: 2 }) : new Promise<Response>((resolve) => { complete = resolve }))
    await mountViewer()
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Preparing drawing')
    const signal = fetchMock.mock.calls[1][1].signal as AbortSignal
    await act(async () => root.render(null))
    expect(signal.aborted).toBe(true)
    await act(async () => complete(png()))
    await flush()
    expect(createUrl).not.toHaveBeenCalled()
  })
})
