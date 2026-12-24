// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesignerPage } from './Designer'
import { createSeedState } from '../../data/demo'
import { DemoProvider, useDemo } from '../../state/store'
import { AuthProvider, type Profile } from '../../state/auth'
import type { AppState, Attachment, Part } from '../../domain/types'

const profile: Profile = { user: { id: 'designer', loginId: 'designer', displayName: 'Designer', roles: ['designer'] }, permissions: ['parts:read', 'parts.design:write', 'drawings:download'], workspaces: [{ key: 'designer', label: 'Designer', path: '/designer' }], comingSoon: [] }
const at = '2026-10-27T06:00:00Z'
const attachment = (type: Attachment['type'], name: string): Attachment => ({ id: `saved:${name}`, name, type, attachedAt: at })
const basePart: Part = { id: 'a', revision: 3, machineCode: '5069', kind: 'MFG', partNo: '5069-001-001', partName: 'Precision plate', assemblyName: 'Main frame', material: 'EN8', quantity: 1, priority: 'Normal', hardening: '', surfaceTreatment: '', drawnBy: '', ppc: { route: 'Unassigned' } }
const stepFile = (name = '5069-001-001.STP') => new File(['ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'], name)
const dxfFile = (name = '5069-001-001.DXF') => new File(['0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'], name)
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let host: HTMLDivElement, root: Root, context: ReturnType<typeof useDemo>
function Probe() { context = useDemo(); return <output aria-label="Save status">{context.notice?.text}</output> }
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)) })
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const click = async (element: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element.click()); await flush() }
const fileInput = (type: string) => host.querySelector<HTMLInputElement>(`input[aria-label="Choose ${type} for ${basePart.partNo}"]`)!
const pick = async (type: string, file: File) => {
  const input = fileInput(type)
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 20)) })
  await flush()
}
const cadCell = () => host.querySelector<HTMLTableCellElement>('[data-cell="a::step"]')!
const drop = async (file: File) => {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } })
  await act(async () => { cadCell().dispatchEvent(event); await new Promise((resolve) => setTimeout(resolve, 20)) })
  await flush()
}
async function render(extra: Partial<Part> = {}, failDxf = false, audit: AppState['audit'] = []) {
  const seed = createSeedState()
  const state = { current: { ...seed, parts: [{ ...basePart, ...extra }, { ...basePart, id: 'std', kind: 'STD' as const, partNo: '5069-001-002' }], audit } }
  let rejectDxf = failDxf
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/workspace') return reply(state.current)
    if (url.startsWith('/api/parts/a/attachments?')) {
      const query = new URL(url, 'http://test').searchParams
      const type = query.get('type') as Attachment['type']
      if (type === 'DXF' && rejectDxf) { rejectDxf = false; return reply({ error: 'DXF storage temporarily unavailable.' }, 503) }
      const part = state.current.parts[0]
      if (Number(query.get('revision')) !== part.revision) return reply({ error: 'Revision conflict.' }, 409)
      if (init?.method === 'DELETE') {
        const field = ({ PDF: 'drawing', STEP: 'step', DXF: 'dxf', IMAGE: 'preview' } as const)[type]
        const { [field]: _removed, ...rest } = part
        state.current.parts[0] = { ...rest, revision: (part.revision ?? 0) + 1 }
        return reply({ revision: state.current.parts[0].revision })
      }
      const file = (init!.body as FormData).get('file') as File
      const saved = attachment(type, file.name)
      const revision = (part.revision ?? 0) + 1
      state.current.parts[0] = { ...part, [type === 'STEP' ? 'step' : 'dxf']: saved, revision }
      return reply({ attachment: saved, revision })
    }
    if (url === '/api/parts/batch') {
      const body = JSON.parse(String(init!.body)) as { parts: Part[] }
      state.current.parts = state.current.parts.map((part) => body.parts.find((item) => item.id === part.id) ?? part)
      return reply({ ok: true })
    }
    return reply({ error: 'Unavailable in this test.' }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={['/designer']}><AuthProvider initialProfile={profile}><DemoProvider initialState={state.current} initialReady><DesignerPage /><Probe /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return { state, fetcher }
}
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('CSS', { escape: (value: string) => value.replace(/"/g, '\\"') })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

describe('Designer PDF and separate CAD attachments', () => {
  it('stacks STEP then optional DXF in one MFG column', async () => {
    await render()
    const inputs = [...cadCell().querySelectorAll('input[type="file"]')]
    expect(inputs.map((input) => input.getAttribute('accept'))).toEqual(['.step,.stp', '.dxf'])
    expect(host.querySelector('[data-cell="a::dxf"]')).toBeNull()
    expect([...host.querySelectorAll('th')].some((head) => head.textContent === 'Other files')).toBe(true)
    expect(cadCell().textContent).toContain('Optional · 1 MB max')
    const headerCount = host.querySelectorAll('th').length
    expect(host.querySelector('[data-cell="a::partNo"]')!.parentElement!.children.length).toBe(headerCount)
    expect(button('STD list 1')).toBeUndefined()
    expect(button('Merged list 2')).toBeUndefined()
    expect(host.textContent).toContain('Upload DXF')
  })

  it('keeps picks and undo independent, including long pending DXF names', async () => {
    await render()
    const longName = `5069-001-001 ${'precision-'.repeat(9)}REV_B.DXF`
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile(longName))
    expect(Object.keys(context.drafts.Designer.patches.a)).toEqual(['step', 'dxf'])
    expect(cadCell().querySelector(`[title="${longName}"]`)?.textContent).toBe(longName)
    expect(cadCell().title).toContain('DXF file was: —')
    await click(button('Undo'))
    expect(Object.keys(context.drafts.Designer.patches.a)).toEqual(['step'])
    expect(button(`Upload DXF for ${basePart.partNo}`)).toBeTruthy()
    expect(button(`Replace STEP for ${basePart.partNo}`)).toBeTruthy()
  })

  it('routes drops by case-insensitive CAD extension and validates the file content', async () => {
    await render()
    await drop(dxfFile())
    expect(context.drafts.Designer.patches.a.dxf).toBeInstanceOf(File)
    expect(context.drafts.Designer.patches.a.step).toBeUndefined()
    await drop(stepFile())
    expect(context.drafts.Designer.patches.a.step).toBeInstanceOf(File)
    await drop(new File(['not CAD'], '5069-001-001 broken.DXF'))
    expect(context.notice?.text).toContain('DXF file: This file is not a complete DXF drawing')
    expect((context.drafts.Designer.patches.a.dxf as File).name).toBe('5069-001-001.DXF')
    await drop(new File(['not CAD'], 'wrong.pdf'))
    expect(context.notice?.text).toContain('Choose a .step, .stp or .dxf file.')
  })

  it('shows independent replacement reasons for both files, even when names stay the same', async () => {
    await render({ step: attachment('STEP', '5069-001-001.STP'), dxf: attachment('DXF', '5069-001-001.DXF') })
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile())
    await click(button('Save (2)'))
    const dialog = document.querySelector('dialog')!
    const fields = [...dialog.querySelectorAll('.ui-review ul > li > span:first-child')].map((item) => item.textContent)
    expect(fields).toEqual(['STEP file', 'DXF file'])
    expect(dialog.textContent?.match(/Overwrite/g)).toHaveLength(2)
    expect(dialog.querySelector('[aria-label="Reason for changes"]')).toBeTruthy()
  })

  it('retains failed DXF only after STEP saves, then retries with the new revision', async () => {
    const { fetcher, state } = await render({}, true)
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile())
    await click(button('Save (2)'))
    const submit = async () => { await act(async () => document.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
    await submit()
    expect(context.notice?.text).toContain('Saved: STEP file for 5069-001-001')
    expect(state.current.parts[0].step?.name).toBe('5069-001-001.STP')
    expect(state.current.parts[0].revision).toBe(4)
    expect(Object.keys(context.drafts.Designer.patches.a)).toEqual(['dxf'])
    await submit()
    expect(state.current.parts[0].dxf?.name).toBe('5069-001-001.DXF')
    expect(state.current.parts[0].revision).toBe(5)
    expect(context.drafts.Designer.patches).toEqual({})
    const uploads = fetcher.mock.calls.filter(([url]) => url.startsWith('/api/parts/a/attachments?')).map(([url]) => new URL(url, 'http://test').searchParams)
    expect(uploads.map((query) => [query.get('type'), query.get('revision')])).toEqual([['STEP', '3'], ['DXF', '4'], ['DXF', '4']])
  })

  it('does not resurrect stored STEP files when undoing the remaining edit after a partial save', async () => {
    await render({}, true)
    await act(async () => context.setPatches('Designer', { a: { partName: 'Precision plate revised' } }))
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile())
    await click(button('Save (3)'))
    const reason = document.querySelector<HTMLTextAreaElement>('dialog textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Corrected part name to match the released drawing')
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => document.querySelector('dialog form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(Object.keys(context.drafts.Designer.patches.a)).toEqual(['partName', 'dxf'])
    await click(button('Close', document.querySelector('dialog')!))
    await click(button('Undo'))
    expect(context.drafts.Designer.patches).toEqual({ a: { partName: 'Precision plate revised' } })
    await click(button('Undo'))
    expect(context.drafts.Designer.patches).toEqual({})
    expect(context.state.parts[0].step?.name).toBe('5069-001-001.STP')
    expect(button(`Replace STEP for ${basePart.partNo}`)).toBeTruthy()
    expect(button(`Upload DXF for ${basePart.partNo}`)).toBeTruthy()
  })

  it('reveals the shared visible cell and focuses DXF from its own history entry', async () => {
    await render({}, false, [{ id: 'dxf-event', partId: 'a', actor: 'Designer', role: 'Designer', at, reason: '', changes: [{ field: 'dxf', before: '', after: JSON.stringify(attachment('DXF', '5069-001-001.DXF')) }] }])
    await pick('DXF', dxfFile())
    await click(button('More for Design control'))
    await click(button('Sheet history'))
    await click([...document.querySelectorAll<HTMLButtonElement>('button[title="Show this cell in the sheet"]')].find((item) => item.textContent?.includes('DXF file'))!)
    expect(document.activeElement?.getAttribute('aria-label')).toBe(`Replace DXF for ${basePart.partNo}`)
    expect(cadCell().contains(document.activeElement)).toBe(true)
    expect(host.querySelector('[data-cell="a::partNo"]')?.getAttribute('tabindex')).toBe('-1')
  })

  it('shows a saved file by its name with icon-only Replace and Delete, and no size or limit notes', async () => {
    await render({ drawing: { ...attachment('PDF', 'plate-rev-B.pdf'), originalBytes: 102400, storedBytes: 61440 } })
    const pdfCell = host.querySelector('[data-cell="a::drawing"]')!
    expect(pdfCell.textContent).toContain('plate-rev-B.pdf')
    expect(pdfCell.textContent).not.toMatch(/KB|1 MB max|Optimized/)
    expect(button('plate-rev-B.pdf', pdfCell)).toBeTruthy()
    expect(button(`Replace PDF for ${basePart.partNo}`).textContent).toBe('')
    expect(button(`Delete PDF for ${basePart.partNo}`).textContent).toBe('')
    expect(host.textContent).not.toContain('View PDF')
    // An empty cell still says what it takes.
    expect(cadCell().textContent).toContain('1 MB max')
    expect(cadCell().textContent).toContain('Optional · 1 MB max')
    await pick('PDF', new File(['not a PDF'], '5069-001-001 drawing.pdf'))
    expect(pdfCell.querySelector('[role="alert"]')?.textContent).toContain('This file is not a PDF')
    expect(context.drafts.Designer.patches).toEqual({})
  })

  it('deletes a saved file on Save all with a reason, and undo brings it back first', async () => {
    const { state, fetcher } = await render({ drawing: attachment('PDF', 'plate.pdf'), step: attachment('STEP', '5069-001-001.STP') })
    await click(button(`Delete STEP for ${basePart.partNo}`))
    expect(context.drafts.Designer.patches).toEqual({ a: { step: '' } })
    expect(button(`Upload STEP for ${basePart.partNo}`)).toBeTruthy()
    expect(cadCell().textContent).not.toContain('5069-001-001.STP')
    await click(button('Undo'))
    expect(context.drafts.Designer.patches).toEqual({})
    expect(cadCell().textContent).toContain('5069-001-001.STP')

    await click(button(`Delete STEP for ${basePart.partNo}`))
    await click(button('Save (1)'))
    const dialog = document.querySelector('dialog')!
    expect([...dialog.querySelectorAll('.ui-review ul > li > span:first-child')].map((item) => item.textContent)).toEqual(['STEP file'])
    const reason = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Wrong model was attached to this part')
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const removal = fetcher.mock.calls.find(([url, init]) => url.startsWith('/api/parts/a/attachments?') && init?.method === 'DELETE')!
    const query = new URL(removal[0], 'http://test').searchParams
    expect([query.get('type'), query.get('revision'), query.get('reason')]).toEqual(['STEP', '3', 'Wrong model was attached to this part'])
    expect(state.current.parts[0].step).toBeUndefined()
    expect(state.current.parts[0].drawing?.name).toBe('plate.pdf')
    expect(context.drafts.Designer.patches).toEqual({})
  })

  it('drops a picked file from an empty cell without calling the server', async () => {
    const { fetcher } = await render()
    await pick('DXF', dxfFile())
    await click(button(`Delete DXF for ${basePart.partNo}`))
    expect(context.drafts.Designer.patches).toEqual({})
    expect(button(`Upload DXF for ${basePart.partNo}`)).toBeTruthy()
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  })

  it('locks PDF and CAD changes while a vendor RFQ or PO is active', async () => {
    await render({ drawing: attachment('PDF', 'plate.pdf'), step: attachment('STEP', '5069-001-001.STP'), drawingLock: 'RFQ sent' })
    expect(button(`Delete PDF for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Replace PDF for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Delete STEP for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Replace STEP for ${basePart.partNo}`)).toBeUndefined()
    await act(async () => root.unmount()); root = createRoot(host)
    await render({ step: attachment('STEP', '5069-001-001.STP'), drawingLock: 'PO sent' })
    expect(button(`Delete STEP for ${basePart.partNo}`)).toBeUndefined()
  })

  it('reviews and saves one-time STEP and DXF additions on a progressed part', async () => {
    const { state, fetcher } = await render({ drawing: attachment('PDF', 'plate.pdf'), drawingLock: 'PO sent', lateCadUpload: ['STEP', 'DXF'] })
    expect(button(`Replace PDF for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Upload STEP for ${basePart.partNo}`)).toBeTruthy()
    expect(button(`Upload DXF for ${basePart.partNo}`)).toBeTruthy()
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile())
    await click(button('Save (2)'))
    const dialog = document.querySelector('dialog')!
    expect(dialog.textContent).toContain('5069-001-001')
    expect([...dialog.querySelectorAll('.ui-review ul > li > span:first-child')].map((item) => item.textContent)).toEqual(['STEP file', 'DXF file'])
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(state.current.parts[0].step?.name).toBe('5069-001-001.STP')
    expect(state.current.parts[0].dxf?.name).toBe('5069-001-001.DXF')
    expect(button(`Replace STEP for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Replace DXF for ${basePart.partNo}`)).toBeUndefined()
    const uploads = fetcher.mock.calls.filter(([url]) => url.startsWith('/api/parts/a/attachments?')).map(([url]) => new URL(url, 'http://test').searchParams)
    expect(uploads.map((query) => [query.get('type'), query.get('revision')])).toEqual([['STEP', '3'], ['DXF', '4']])
  })

  it('unlocks only the empty granted CAD slot in the shared cell', async () => {
    await render({ step: attachment('STEP', '5069-001-001.STP'), drawingLock: 'RFQ sent', lateCadUpload: ['DXF'] })
    expect(cadCell().textContent).toContain('5069-001-001.STP')
    expect(button(`Replace STEP for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Delete STEP for ${basePart.partNo}`)).toBeUndefined()
    expect(button(`Upload DXF for ${basePart.partNo}`)).toBeTruthy()
    await drop(stepFile('5069-001-001 other.stp'))
    expect(context.notice?.text).toContain('This file is locked')
    expect(context.drafts.Designer.patches).toEqual({})
    await pick('DXF', dxfFile())
    expect(context.drafts.Designer.patches.a.dxf).toBeInstanceOf(File)
  })
})

describe('Design control page', () => {
  it('counts parts in the tabs and filters the sheet by them', async () => {
    await render({}, false, [])
    const tabs = [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
    // The STD row of the same model is not on the Designer's MFG sheet.
    expect(tabs).toEqual(['All parts1', 'Needs drawing1', 'Has drawing0', 'At Director0'])
    await click([...host.querySelectorAll<HTMLElement>('[role="tab"]')][2])
    expect(host.querySelector('[data-cell="a::partNo"]')).toBeNull()
    await click(button('Show all parts'))
    expect(host.querySelector('[data-cell="a::partNo"]')).toBeTruthy()
  })

  it('keeps search, filter, ⋯ and Add part in the header, and the rest in ⋯', async () => {
    await render()
    const tools = host.querySelector('.sp-tools')!
    expect([...tools.querySelectorAll('button')].map((item) => item.getAttribute('aria-label') ?? item.textContent?.trim())).toEqual(['Filter', 'More for Design control', 'Add part'])
    expect(tools.querySelector('input[type="search"], input[placeholder="Search parts"]')).toBeTruthy()
    // Upload MFG list opens the same file picker.
    const picker = host.querySelector<HTMLInputElement>('input[aria-label="Select MFG Excel list"]')!
    const opened = vi.spyOn(picker, 'click').mockImplementation(() => undefined)
    await click(button('More for Design control'))
    await click(button('Upload MFG list…'))
    expect(opened).toHaveBeenCalledOnce()
    // This sheet as Excel waits for unsaved edits, and says why.
    await pick('STEP', stepFile())
    await click(button('More for Design control'))
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((entry) => entry.textContent?.startsWith('This sheet as Excel'))!
    expect(item.disabled).toBe(true)
    expect(item.textContent).toContain('Save or discard your changes first')
  })

  it('downloads the template and the sample workbooks from the ⋯ menu', async () => {
    await render()
    const opened: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { opened.push(new URL(this.href).pathname) })
    await click(button('More for Design control'))
    const menu = document.querySelector('[role="menu"]')!
    // Grouped: the workbook, the downloads (this sheet first), then the sheet history.
    expect([...menu.querySelectorAll('.ui-pop-head, [role="menuitem"]')].map((item) => item.textContent)).toEqual([
      'Workbook', 'Upload MFG list…', 'Download', 'This sheet as Excel', 'MFG template', 'Sample · 5069 Bolt Press Machine', 'Sample · 5070 Rotary Indexing Station', 'Sheet history',
    ])
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await act(async () => (menu as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    for (const item of ['MFG template', 'Sample · 5069 Bolt Press Machine', 'Sample · 5070 Rotary Indexing Station']) {
      await click(button('More for Design control'))
      await click(button(item))
    }
    expect(opened).toEqual(['/api/imports/templates/MFG', '/api/imports/samples/5069/MFG', '/api/imports/samples/5070/MFG'])
  })

  it('keeps Delete from an order in the details, blocked while the sheet has changes', async () => {
    await render()
    await click(button(`Open ${basePart.partNo} details`))
    const panel = document.querySelector<HTMLElement>('[data-row-editor]')!
    expect(panel.textContent).toContain('Needs drawing')
    expect(button('Delete from an order…', panel).disabled).toBe(false)
    // Nothing is locked yet, so nothing goes to the Director.
    expect(button('Request revision', panel)).toBeUndefined()
    await pick('STEP', stepFile())
    expect(button('Delete from an order…', panel).disabled).toBe(true)
    expect(panel.textContent).toContain('Save or discard sheet changes first')
  })

  it('shows each chosen file waiting, then uploading one by one, then stored', async () => {
    await render()
    await pick('STEP', stepFile())
    await pick('DXF', dxfFile())
    expect(cadCell().textContent).toContain('Uploads on Save')
    // Each upload waits until the test lets it through.
    const served = globalThis.fetch
    const held: (() => void)[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/parts/a/attachments?')) await new Promise<void>((resolve) => held.push(resolve))
      return served(url, init)
    })
    await click(button('Save (2)'))
    const dialog = document.querySelector('dialog')!
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    const states = () => [...cadCell().querySelectorAll('.dz-up')].map((item) => item.textContent)
    expect(states()).toEqual(['Uploading…', 'Waiting to upload'])
    expect(dialog.querySelector('[aria-label="Files"]')!.textContent).toContain('0 of 2 stored')
    expect(button('Save (2)')).toBeUndefined()
    expect(document.body.textContent).toContain('Uploading 1 of 2 files…')
    await act(async () => held.shift()!()); await flush()
    expect(states()).toEqual(['Stored', 'Uploading…'])
    expect(document.body.textContent).toContain('Uploading 2 of 2 files…')
    expect(dialog.querySelector('[aria-label="Files"]')!.textContent).toContain('1 of 2 stored')
    await act(async () => held.shift()!()); await flush()
    expect(states()).toEqual([])
    expect([...cadCell().querySelectorAll('.dz-stored')].map((item) => item.textContent)).toEqual(['STEP stored', 'DXF stored'])
    expect(context.state.parts[0].dxf?.name).toBe('5069-001-001.DXF')
  })
})
