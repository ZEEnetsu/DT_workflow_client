// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QualityPage } from './QualityPage'
import { AuthProvider, type Profile } from '../../state/auth'
import type { PieceLedger, QualityBoard, QualityBoardPart } from '../../domain/types'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))

const profile: Profile = { user: { id: 'q', loginId: 'quality', displayName: 'Quality Lead', roles: ['quality'] }, permissions: ['quality:read', 'quality:inspect', 'drawings:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
const ledger = (extra: Partial<PieceLedger> & { required: number }): PieceLedger => ({ ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
const part = (id: string, partNo: string, extra: Partial<QualityBoardPart>): QualityBoardPart => ({
  id, units: 1, machineCode: partNo.slice(0, 4), partNo, assemblyCode: partNo.split('-')[1], assemblyName: partNo.split('-')[1] === '001' ? 'Base frame' : 'Head', partName: `Plate ${id}`, quantity: 4, priority: 'Normal',
  material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', vendorName: 'Apex Precision Works', qualityRevision: 1, status: 'Partial', ledger: ledger({ required: 4 }), lots: [],
  preview: { id: `pv-${id}`, name: `${id}.png`, type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' }, drawing: { id: `dw-${id}`, name: `${id}.pdf`, type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' }, ...extra,
})
const at = '2026-10-14T06:30:00.000Z'
const board: QualityBoard = {
  // Newest batch first, as the server sends them.
  machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BP5069', serialNames: ['1-BP5069'], machineCount: 1, since: '2026-10-02T00:00:00Z', company: 'Tata Motors' },
    { code: '5070', name: 'Rotary Station', status: 'Active', modelCode: '5070', orderNo: 1, firstSerial: '1-RS5070', serialNames: ['1-RS5070'], machineCount: 1, since: '2026-10-01T00:00:00Z', internal: true },
  ],
  defects: ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'],
  parts: [
    part('p1', '5069-001-001', { status: 'To inspect', ledger: ledger({ required: 4, awaiting: 4 }), lots: [{ id: 'l1', round: 1, source: 'Delivery', qty: 4, deliveredAt: at, vendorName: 'Apex Precision Works' }] }),
    part('p2', '5069-001-002', { quantity: 3, status: 'Locked', lock: { kind: 'awaiting-delivery', label: 'Awaiting receipt' }, incoming: { stage: 'Ordered', due: '2099-01-15' }, ledger: ledger({ required: 3, originalPending: 3 }) }),
    part('p3', '5069-002-001', { quantity: 2, status: 'Approved', ledger: ledger({ required: 2, ok: 2 }), lots: [{ id: 'l3', round: 1, source: 'Delivery', qty: 2, deliveredAt: at, verdict: { counts: { ok: 2, rework: 0, reject: 0 }, findings: {}, at, by: 'Quality Lead' }, finalizedAt: at }] }),
    part('p4', '5069-002-002', { quantity: 3, status: 'Awaiting PPC', ledger: ledger({ required: 3, ok: 1, reworkToConfirm: 1, rejectToConfirm: 1 }), lots: [{ id: 'l4', round: 1, source: 'Delivery', qty: 3, deliveredAt: at, verdict: {
      counts: { ok: 1, rework: 1, reject: 1 }, at, by: 'Quality Lead',
      findings: { rework: { defects: ['Surface finish'], remark: 'Burr on the edge', photos: [{ id: 'ph1', name: 'burr.jpg', type: 'IMAGE', attachedAt: at }] }, reject: { defects: ['Dimension'], remark: 'Bore 0.4 mm oversize', photos: [] } },
    } }] }),
    part('p5', '5070-001-001', { quantity: 2, status: 'In rework', ledger: ledger({ required: 2, atVendor: 2 }) }),
  ],
}

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

/** `saved` answers a verdict with the saved part, or with a ready response such as an error; `load` serves the board. */
async function render(saved?: (payload: Record<string, unknown>) => QualityBoardPart | Response, load: () => QualityBoard = () => board) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/quality/board') return response(load())
    if (url.endsWith('/verdict') && saved) {
      const result = saved(JSON.parse(String((init!.body as FormData).get('payload'))))
      return result instanceof Response ? result : response({ part: result })
    }
    return response({ error: 'Not available in this test.' }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><QualityPage /></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}
const click = async (element: Element | undefined) => { expect(element).toBeDefined(); await act(async () => (element as HTMLElement).click()); await flush() }
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)
/** A part row's open button in the sheet, if its group is unfolded. */
const openButton = (partNo: string) => [...host.querySelectorAll<HTMLButtonElement>('button[data-open-part]')].find((item) => item.textContent?.includes(partNo))
const row = (partNo: string) => openButton(partNo)?.closest('tr') as HTMLTableRowElement | undefined
const sheetParts = () => [...host.querySelectorAll('button[data-open-part]')].map((item) => item.textContent)
const group = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('button[data-group]')].find((item) => item.textContent?.includes(text))
const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) => item.textContent?.startsWith(label))
const switcher = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"][aria-label^="Batch:"]')!
const menu = () => document.querySelector<HTMLElement>('[role="listbox"][aria-label="Batches"]')?.closest<HTMLElement>('.ui-pop') ?? null
const options = () => [...menu()!.querySelectorAll<HTMLElement>('[role="option"]')]
/** The option the arrow keys stand on; the focus stays in the search. */
const marked = () => menu()!.querySelector('[role="option"][data-on]')?.textContent
const drawer = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label^="Inspect"]')
const key = (target: Element, name: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })
const type = async (control: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')!.set!.call(control, value)
    control.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const input = (label: string) => {
  const target = [...drawer()!.querySelectorAll('label')].find((item) => item.textContent?.trim() === label)
  return document.getElementById(target!.htmlFor) as HTMLInputElement
}

describe('Quality inspection sheet', () => {
  it('shows each fact once: one bar, queue tabs and the machine list, dims parts that have not arrived with where they are, and opens them read-only', async () => {
    await render()
    // One bar above the sheet: machine, its pieces with the OK share, and the way into the queue. No pipeline band.
    expect(host.querySelector('[aria-label="Inspection pipeline"]')).toBeNull()
    const bar = host.querySelector('[aria-label="Order and inspection progress"]')!
    expect(bar.querySelectorAll('[role="img"]')).toHaveLength(1)
    expect(bar.textContent).toMatch(/\d+%OK/)
    expect(button('Start inspecting1')).toBeDefined()
    // Parts per queue live in the tabs only; the bar's segments are not buttons.
    expect([...host.querySelectorAll('[role="tab"]')].map((item) => item.textContent)).toEqual(['All parts5', 'To inspect1', 'Rework2', 'Reject1', 'Not received1', 'Done1'])
    expect(host.querySelector('[aria-label="Pieces by stage"]')).toBeNull()
    expect(host.querySelector('button[data-seg]')).toBeNull()
    // The queue is not also a filter.
    await click(button('Filter'))
    const filters = document.querySelector('[role="dialog"][aria-label="Filters"]')!
    expect([...filters.querySelectorAll('section')].map((item) => item.getAttribute('aria-label'))).not.toContain('Status')
    await click(button('Filter'))
    // No side card: one batch dropdown above the sheet, All orders pinned, then the newest batches with their work as badges.
    expect(host.querySelector('nav[aria-label="Machines"]')).toBeNull()
    expect(switcher().getAttribute('aria-label')).toBe('Batch: All orders. Change batch')
    await click(switcher())
    expect(options().map((item) => item.querySelector('b')?.textContent ?? item.querySelector('.ui-opt-text > span')?.textContent)).toEqual(['All orders', '1-BP5069', '1-RS5070'])
    expect(options().map((item) => item.querySelector('[aria-label$="to inspect"]')?.getAttribute('aria-label') ?? null)).toEqual(['1 to inspect', '1 to inspect', null])
    // Each batch leads with its serial and the machine name, then one line about the order.
    expect(options()[1].textContent).toContain('1-BP5069Bolt PressOrder #1, 1 machine')
    expect(options()[1].textContent).toContain('Tata Motors')
    expect(options()[2].textContent).toContain('Internal')
    expect(menu()!.querySelector('a')?.getAttribute('href')).toBe('/batches?back=%2F')
    expect(options()[0].getAttribute('aria-selected')).toBe('true')
    // Options name the machine and its work waiting: no bars or OK share.
    expect(menu()!.querySelector('[role="img"]')).toBeNull()
    expect(menu()!.textContent).not.toContain('% OK')
    await key(menu()!.querySelector('input')!, 'Escape')
    expect(menu()).toBeNull()
    // Groups with work to inspect start open; Head and Rotary Station start folded.
    expect([group('Bolt Press'), group('Base frame'), group('Head'), group('Rotary Station')].map((item) => item?.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'false', 'false'])
    // Headings carry name, part count and work waiting: no bar or OK share.
    expect(group('Bolt Press')!.querySelector('[role="img"]')).toBeNull()
    expect(group('Bolt Press')!.textContent).not.toContain('%')
    // Sheet counts appear once: no "x of y parts" until the sheet is narrowed.
    expect(host.querySelector('#q-sheet')!.textContent).not.toMatch(/(?<!to )\d+ of \d+ parts/)
    expect(sheetParts()).toEqual(['5069-001-001', '5069-001-002'])
    expect(row('5069-001-001')!.dataset.state).toBe('inspect')
    // Not arrived: dimmed in part-number order, with its stage and due day.
    const locked = row('5069-001-002')!
    expect(locked.dataset.state).toBe('locked')
    expect(locked.textContent).toContain('Ordered · due 15 Jan')

    await click(openButton('5069-001-002'))
    const panel = drawer()!
    expect(panel.getAttribute('aria-label')).toBe('Inspect 5069-001-002')
    expect(panel.textContent).toContain('Awaiting receipt')
    // Locked is said once, in the header: no banner, no machine tile, no pieces count chip.
    expect(panel.querySelectorAll('[role="status"]')).toHaveLength(0)
    expect(panel.querySelector('[class*="machine-code-mark"], [class*="count-chip"]')).toBeNull()
    expect(panel.textContent).toContain('45 HRC')
    expect(panel.textContent).toContain('Apex Precision Works')
    expect(panel.querySelector('form')).toBeNull()
    expect(button('Save verdict', panel)).toBeUndefined()
    // The drawing opens in the view-only viewer; nothing in the drawer is a download.
    await click(button('View drawing', panel))
    const viewer = document.querySelector('[role="dialog"].ui-viewer')!
    expect(viewer).not.toBeNull()
    expect(document.querySelector('a[download]')).toBeNull()
    expect(document.querySelector('a[href*="/api/attachments/"]')).toBeNull()
    // Escape closes the viewer on top first, then the drawer.
    await act(async () => { viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); viewer.dispatchEvent(new Event('cancel', { cancelable: true })) })
    expect(document.querySelector('[role="dialog"].ui-viewer')).toBeNull()
    expect(drawer()).not.toBeNull()
    await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(drawer()).toBeNull()
  })

  it('saves only when every piece is allocated and each rework or reject has a defect and remark, then keeps the drawer on the part', async () => {
    const fetcher = await render((payload) => ({
      ...board.parts[0], qualityRevision: 2, status: 'Awaiting PPC', ledger: ledger({ required: 4, ok: 3, reworkToConfirm: 1 }),
      lots: [{ ...board.parts[0].lots[0], verdict: { counts: payload.counts as { ok: number; rework: number; reject: number }, findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize', photos: [] } }, at: '2026-10-15T06:30:00.000Z', by: 'Quality Lead' } }],
    }))
    await click(openButton('5069-001-001'))
    const panel = drawer()!
    const save = () => button('Save verdict', panel) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    expect(panel.textContent).toContain('Allocate 4 pieces more.')

    await click(button('All OK', panel))
    expect(save().disabled).toBe(false)
    await type(input('OK'), '3')
    expect(save().disabled).toBe(true)
    await click(button('One more Rework', panel))
    expect(panel.textContent).toContain('4 of 4 allocated')
    // A rework count needs its finding: a defect and a remark.
    expect(save().disabled).toBe(true)
    expect(panel.textContent).toContain('Pick the rework defect.')
    const defect = button('Dimension', panel.querySelector('[aria-label="Rework defects"]')!)!
    await click(defect)
    expect(defect.getAttribute('aria-pressed')).toBe('true')
    expect(save().disabled).toBe(true)
    await type(panel.querySelector<HTMLTextAreaElement>('textarea[aria-label="Rework remark"]')!, 'Bore 0.2 mm oversize')
    expect(save().disabled).toBe(false)
    expect(panel.querySelector('input[type="file"][accept="image/png,image/jpeg"][capture="environment"]')).not.toBeNull()

    await click(save())
    const [url, init] = fetcher.mock.calls.find(([path]) => String(path).endsWith('/verdict'))!
    expect(url).toBe('/api/quality/parts/p1/lots/l1/verdict')
    expect(init!.method).toBe('POST')
    expect(JSON.parse(String((init!.body as FormData).get('payload')))).toEqual({ qualityRevision: 1, counts: { ok: 3, rework: 1, reject: 0 }, findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize' } } })
    // The response replaces the part and the drawer stays on it.
    expect(drawer()).not.toBeNull()
    expect(drawer()!.textContent).toContain('OK 3 · Rework 1 · by Quality Lead · 15 Oct')
    expect(drawer()!.textContent).toContain('Awaiting PPC')
    expect(drawer()!.querySelector('form')).toBeNull()
  })

  it('asks for a reason to change a verdict and never lets approved pieces go back', async () => {
    const fetcher = await render((payload) => ({ ...board.parts[3], qualityRevision: 2, lots: [{ ...board.parts[3].lots[0], verdict: { ...board.parts[3].lots[0].verdict!, counts: payload.counts as { ok: number; rework: number; reject: number } } }] }))
    // The Head assembly has nothing to inspect, so it starts closed.
    const head = [...host.querySelectorAll('button[aria-expanded]')].find((item) => item.textContent?.includes('Head'))!
    expect(head.getAttribute('aria-expanded')).toBe('false')
    await click(head)
    await click(openButton('5069-002-002'))
    const panel = drawer()!
    expect(panel.querySelector('form')).toBeNull()
    expect(panel.textContent).toContain('OK 1 · Rework 1 · Reject 1 · by Quality Lead')
    await click(button('Edit verdict', panel))
    const save = () => button('Save changes', panel) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    expect(panel.textContent).toContain('Change a count or finding to save.')
    expect(panel.textContent).toContain('1 approved · locked')
    expect((button('One less OK', panel) as HTMLButtonElement).disabled).toBe(true)

    await click(button('One less Reject', panel))
    await click(button('One more Rework', panel))
    expect(save().disabled).toBe(true)
    expect(panel.textContent).toContain('Give a reason for changing the verdict.')
    await type(input('Reason for the change'), 'The bore can be re-machined')
    expect(save().disabled).toBe(false)
    await click(save())
    const [, init] = fetcher.mock.calls.find(([path]) => String(path).endsWith('/verdict'))!
    expect(JSON.parse(String((init!.body as FormData).get('payload')))).toEqual({
      qualityRevision: 1, counts: { ok: 1, rework: 2, reject: 0 }, reason: 'The bore can be re-machined',
      findings: { rework: { defects: ['Surface finish'], remark: 'Burr on the edge', keepPhotoIds: ['ph1'] } },
    })
  })

  it('keeps the draft when a save is refused and the board reloads, and shows the current problem once the draft changes', async () => {
    // PPC delivered another lot meanwhile: the first save is refused, the reloaded part has a newer revision.
    let current = board
    const answers = [
      response({ error: '5069-001-001 changed after you opened it. Refresh and try again.' }, 409),
      response({ error: 'Storage is down.' }, 502),
    ]
    const fetcher = await render(() => answers.shift() ?? response({ error: 'Unexpected save.' }, 500), () => current)
    await click(openButton('5069-001-001'))
    const panel = drawer()!
    const save = () => button('Save verdict', panel) as HTMLButtonElement
    await type(input('OK'), '3')
    await click(button('One more Rework', panel))
    await click(button('Dimension', panel.querySelector('[aria-label="Rework defects"]')!))
    await type(panel.querySelector<HTMLTextAreaElement>('textarea[aria-label="Rework remark"]')!, 'Bore oversize')
    current = { ...board, parts: board.parts.map((item) => item.id === 'p1' ? { ...item, qualityRevision: 2 } : item) }
    await click(save())
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/quality/board')).toHaveLength(2)
    // Same form, same draft: counts, defect and remark are all still there.
    expect(panel.textContent).toContain('changed after you opened it')
    expect(panel.textContent).toContain('4 of 4 allocated')
    expect(input('OK').value).toBe('3')
    expect(button('Dimension', panel.querySelector('[aria-label="Rework defects"]')!)!.getAttribute('aria-pressed')).toBe('true')
    expect(panel.querySelector<HTMLTextAreaElement>('textarea[aria-label="Rework remark"]')!.value).toBe('Bore oversize')

    // Saving again sends the reloaded revision.
    expect(save().disabled).toBe(false)
    await click(save())
    const [, init] = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/verdict')).at(-1)!
    expect(JSON.parse(String((init!.body as FormData).get('payload')))).toMatchObject({ qualityRevision: 2, counts: { ok: 3, rework: 1, reject: 0 } })
    expect(panel.textContent).toContain('Storage is down.')
    // Editing the draft replaces the server error with what now blocks Save.
    await click(button('One less OK', panel))
    expect(save().disabled).toBe(true)
    expect(panel.textContent).not.toContain('Storage is down.')
    expect(panel.textContent).toContain('Allocate 1 piece more.')
  })

  it('still explains a refused save when the reload closes the form', async () => {
    let current = board
    await render(() => response({ error: 'PPC withdrew this receipt. Refresh the board.' }, 409), () => current)
    await click(openButton('5069-001-001'))
    const panel = drawer()!
    await click(button('All OK', panel))
    current = { ...board, parts: board.parts.map((item) => item.id === 'p1' ? { ...item, qualityRevision: 2, status: 'Locked', lock: { kind: 'awaiting-delivery', label: 'Awaiting receipt' }, ledger: ledger({ required: 4, originalPending: 4 }), lots: [] } : item) }
    await click(button('Save verdict', panel))
    expect(panel.querySelector('form')).toBeNull()
    expect(panel.querySelector('[role="alert"]')?.textContent).toBe('PPC withdrew this receipt. Refresh the board.')
  })

  it('narrows the sheet by queue, search and machine, and shows where matches are in the machine list', async () => {
    await render()
    await click(tab('Rework'))
    expect(tab('Rework')!.getAttribute('aria-selected')).toBe('true')
    // A queue opens every group with a match, across machines.
    expect(sheetParts()).toEqual(['5069-002-002', '5070-001-001'])
    await click(switcher())
    expect([...menu()!.querySelectorAll('[aria-label$="matching part"], [aria-label$="matching parts"]')].map((item) => item.getAttribute('aria-label'))).toEqual(['2 matching parts', '1 matching part', '1 matching part'])
    await key(menu()!.querySelector('input')!, 'Escape')
    expect(host.querySelector('#q-sheet')!.textContent).toContain('2 of 5 parts')
    await click(tab('Reject'))
    expect(sheetParts()).toEqual(['5069-002-002'])
    await click(tab('All parts'))
    expect(tab('All parts')!.getAttribute('aria-selected')).toBe('true')

    // Search reaches parts in folded groups and machines.
    const search = host.querySelector<HTMLInputElement>('#q-sheet input')!
    await type(search, 'plate p5')
    expect(sheetParts()).toEqual(['5070-001-001'])
    await type(search, '')

    // One machine: its assemblies only, no machine headings; the bar follows the machine.
    await click(switcher())
    await click(options().find((item) => item.textContent?.includes('Rotary Station')))
    expect(group('Bolt Press')).toBeUndefined()
    expect(group('5070-001')).toBeDefined()
    expect(switcher().getAttribute('aria-label')).toBe('Batch: 1-RS5070 │ 5070 │ Rotary Station ×1. Change batch')
    expect(menu()).toBeNull()
    expect(button('Nothing to inspect')!.hasAttribute('disabled')).toBe(true)
  })

  it('walks the inspect queue: Start inspecting opens the first part, and Next moves on without closing the drawer', async () => {
    const extra = part('p6', '5070-001-002', { priority: 'Urgent', status: 'To inspect', ledger: ledger({ required: 4, awaiting: 4 }), lots: [{ id: 'l6', round: 1, source: 'Delivery', qty: 4, deliveredAt: at }] })
    const withSecond: QualityBoard = { ...board, parts: [...board.parts, extra] }
    await render((payload) => ({
      ...board.parts[0], qualityRevision: 2, status: 'Approved', ledger: ledger({ required: 4, ok: 4 }),
      lots: [{ ...board.parts[0].lots[0], verdict: { counts: payload.counts as { ok: number; rework: number; reject: number }, findings: {}, at: '2026-10-15T06:30:00.000Z', by: 'Quality Lead' } }],
    }), () => withSecond)
    // Urgent first: the Rotary Station part leads the queue.
    expect(button('Start inspecting2')!.title).toBe('Next: 5070-001-002 · Plate p6')
    await click(openButton('5069-001-001'))
    const panel = drawer()!
    expect(panel.getAttribute('aria-label')).toBe('Inspect 5069-001-001')
    await click(button('All OK', panel))
    await click(button('Save verdict', panel))
    // One Next, in the header: after the save focus lands on it.
    expect(notify).toHaveBeenCalledWith('success', '5069-001-001: round 1 saved.')
    expect([...panel.querySelectorAll('button')].filter((item) => item.textContent?.startsWith('Next'))).toHaveLength(1)
    const next = button('Next', panel)!
    expect(next.title).toContain('5070-001-002')
    expect(document.activeElement).toBe(next)
    await click(next)
    // Same drawer, next part, a fresh panel with focus on its title.
    expect(drawer()).toBe(panel)
    expect(panel.getAttribute('aria-label')).toBe('Inspect 5070-001-002')
    expect(document.activeElement?.textContent).toBe('5070-001-002')
    expect(notify).toHaveBeenCalledTimes(1)
    // The last inspectable part has nowhere to go next.
    expect([...panel.querySelectorAll('button')].some((item) => item.textContent?.startsWith('Next'))).toBe(false)
  })

  it('moves between rows with the arrow keys, folds groups with left and right, and jumps to search with /', async () => {
    await render()
    const machine = group('Bolt Press')!
    machine.focus()
    await key(machine, 'ArrowDown')
    expect(document.activeElement).toBe(group('Base frame'))
    await key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement).toBe(openButton('5069-001-001'))
    await key(document.activeElement!, 'End')
    expect(document.activeElement).toBe(group('Rotary Station'))
    await key(document.activeElement!, 'ArrowRight')
    expect(group('Rotary Station')!.getAttribute('aria-expanded')).toBe('true')
    await key(group('Rotary Station')!, 'ArrowLeft')
    expect(group('Rotary Station')!.getAttribute('aria-expanded')).toBe('false')
    await key(document.activeElement!, 'Home')
    expect(document.activeElement).toBe(group('Bolt Press'))
    await key(document.body, '/')
    expect(document.activeElement).toBe(host.querySelector('#q-sheet input'))
    // Typing a slash into a field is just a slash.
    await key(document.activeElement!, '/')
    expect(document.activeElement).toBe(host.querySelector('#q-sheet input'))
  })

  it('finds a machine by typing in the dropdown and moves through it with the keyboard', async () => {
    await render()
    await click(switcher())
    const search = menu()!.querySelector('input')!
    expect(document.activeElement).toBe(search)
    await type(search, 'rotary')
    expect(options().map((item) => item.querySelector('b')?.textContent)).toEqual(['1-RS5070'])
    // Enter takes the first match, closes the list and hands focus back to the dropdown.
    await key(search, 'Enter')
    expect(menu()).toBeNull()
    expect(switcher().getAttribute('aria-label')).toBe('Batch: 1-RS5070 │ 5070 │ Rotary Station ×1. Change batch')
    expect(document.activeElement).toBe(switcher())
    expect(sheetParts()).toEqual([])
    expect(group('5070-001')).toBeDefined()

    await click(switcher())
    expect(marked()).toContain('Rotary Station')
    await key(menu()!.querySelector('input')!, 'ArrowUp')
    expect(marked()).toContain('Bolt Press')
    await key(menu()!.querySelector('input')!, 'ArrowUp')
    expect(marked()).toContain('All orders')
    expect(document.activeElement).toBe(menu()!.querySelector('input'))
    await type(menu()!.querySelector('input')!, 'zzz')
    expect(menu()!.textContent).toContain('Nothing matches “zzz”.')
    await key(menu()!.querySelector('input')!, 'Escape')
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(switcher())
  })

  it('remembers the machine, queue, density and folds on this device', async () => {
    localStorage.setItem('dt.quality.view.v1.q', JSON.stringify({ machine: '5069', tab: 'all', density: 'compact', expanded: { 'a:5069-002': true } }))
    await render()
    expect(switcher().getAttribute('aria-label')).toBe('Batch: 1-BP5069 │ 5069 │ Bolt Press ×1. Change batch')
    // Compact rows drop the pictures; the remembered fold opened Head.
    expect([...host.querySelectorAll('th')].map((item) => item.textContent)).not.toContain('Preview')
    expect(sheetParts()).toEqual(['5069-001-001', '5069-001-002', '5069-002-001', '5069-002-002'])
    await click(button('Comfortable'))
    expect([...host.querySelectorAll('th')].map((item) => item.textContent)).toContain('Preview')
    await click(group('Base frame'))
    expect(JSON.parse(localStorage.getItem('dt.quality.view.v1.q')!)).toEqual({ machine: '5069', tab: 'all', density: 'comfortable', expanded: { 'a:5069-002': true, 'a:5069-001': false } })
    // A machine that is no longer active falls back to all machines.
    await act(async () => root.unmount())
    root = createRoot(host)
    localStorage.setItem('dt.quality.view.v1.q', JSON.stringify({ machine: '9999', tab: 'nonsense', density: 'wide' }))
    await render()
    expect(switcher().getAttribute('aria-label')).toBe('Batch: All orders. Change batch')
    expect(tab('All parts')!.getAttribute('aria-selected')).toBe('true')
  })
})
