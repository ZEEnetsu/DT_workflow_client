// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssemblyPage } from './AssemblyPage'
import { AuthProvider, type Profile } from '../../state/auth'
import { issueText, kitsText } from './kit'
import { assemblyKpis, cellBlock, issuePiecesText, issueSources, kitSegments, pendingTotals } from '../../domain/assembly'
import type { AssemblyBoard, AssemblyBoardAssembly, AssemblyBoardPart, AssemblyCell, AssemblyStatus } from '../../domain/types'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const profile: Profile = { user: { id: 'a', loginId: 'assembly', displayName: 'Assembly Lead', roles: ['assembly'] }, permissions: ['assembly:read', 'assembly:write', 'drawings:read'], workspaces: [{ key: 'assembly', label: 'Assembly', path: '/assembly' }], comingSoon: [] }
const at = '2026-10-14T06:30:00.000Z'
const started = { status: 'In build' as const, startedAt: at, startedBy: 'Assembly Lead' }
/** `quantity` is per machine; `required` defaults to two machines' worth. */
const part = (id: string, partNo: string, extra: Partial<AssemblyBoardPart> = {}): AssemblyBoardPart => ({
  id, partNo, partName: `Plate ${id}`, quantity: 4, required: 2 * (extra.quantity ?? 4), okCount: 8, priority: 'Normal', material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', qualityRevision: 1,
  preview: { id: `pv-${id}`, name: `${id}.png`, type: 'IMAGE', attachedAt: at }, drawing: { id: `dw-${id}`, name: `${partNo}.pdf`, type: 'PDF', attachedAt: at },
  stamps: [{ by: 'Quality Lead', at, ok: extra.okCount ?? 8 }], pending: [], openIssues: [], ...extra,
})
const cell = (serial: number, name: string, status: AssemblyStatus, extra: Partial<AssemblyCell> = {}): AssemblyCell => ({
  serial, name, status, issue: false, canComplete: false, revision: status === 'Completed' ? 2 : status === 'In build' ? 1 : 0,
  ...(status === 'In build' ? { build: started } : status === 'Completed' ? { build: { ...started, status: 'Completed' as const, completedAt: at, completedBy: 'Assembly Lead' } } : {}), ...extra,
})
const assembly = (machineCode: string, code: string, name: string, status: AssemblyStatus, parts: AssemblyBoardPart[], serials: AssemblyCell[], extra: Partial<AssemblyBoardAssembly> = {}): AssemblyBoardAssembly => ({
  key: `${machineCode}:${code}`, machineCode, code, name, status, issue: false, units: serials.length, kits: 0, free: 0, short: 0, serials, parts,
  kit: { parts: parts.length, pieces: parts.reduce((sum, item) => sum + item.required, 0), ok: parts.reduce((sum, item) => sum + Math.min(item.okCount, item.required), 0) }, ...extra,
})

// Order 5069 builds 1-BP5069 and 2-BP5069. Base frame is still collecting (pieces to inspect, not received, an in-house part
// with no drawing); Head has two kits: 1-BP5069 is building it and 2-BP5069 may start; Clamp: 1-BP5069 sent 2 pieces back, 2-BP5069 waits.
// Order 5070 builds 1-RS5070: Rotary base in build, Rotary arm completed.
const board: AssemblyBoard = {
  // Newest batch first, as the server sends them.
  machines: [
    { code: '5069', name: 'Bolt Press', status: 'Active', modelCode: '5069', orderNo: 1, firstSerial: '1-BP5069', serialNames: ['1-BP5069', '2-BP5069'], machineCount: 2, since: '2026-10-02T00:00:00Z', serials: [{ serial: 1, name: '1-BP5069' }, { serial: 2, name: '2-BP5069' }] },
    { code: '5070', name: 'Rotary Station', status: 'Active', modelCode: '5070', orderNo: 1, firstSerial: '1-RS5070', serialNames: ['1-RS5070'], machineCount: 1, since: '2026-10-01T00:00:00Z', company: 'Bajaj', serials: [{ serial: 1, name: '1-RS5070' }] },
  ],
  assemblies: [
    assembly('5069', '001', 'Base frame', 'Collecting parts', [
      part('p1', '5069-001-001', { okCount: 6, pending: [{ label: 'Awaiting inspection', pieces: 2 }] }),
      // A field the board never sends; the page must not show it even if it arrived.
      { ...part('p2', '5069-001-002', { quantity: 2, okCount: 0, stamps: [], pending: [{ label: 'Not received yet', pieces: 4 }] }), vendorName: 'Apex Precision Works', poNumber: 'PO-26-00002' } as AssemblyBoardPart,
      part('p3', '5069-001-003', { quantity: 1, okCount: 0, stamps: [], preview: undefined, drawing: undefined, pending: [{ label: 'In-house', pieces: 2 }] }),
    ], [cell(1, '1-BP5069', 'Collecting parts'), cell(2, '2-BP5069', 'Collecting parts')]),
    assembly('5069', '002', 'Head', 'In build', [part('p4', '5069-002-001')],
      [cell(1, '1-BP5069', 'In build', { canComplete: true }), cell(2, '2-BP5069', 'Ready to build')], { kits: 2, free: 1 }),
    assembly('5069', '003', 'Clamp', 'In build', [part('p5', '5069-003-001', {
      quantity: 3, okCount: 2, qualityRevision: 4, pending: [{ label: 'Issue raised', pieces: 2 }, { label: 'Not received yet', pieces: 2 }],
      openIssues: [{ id: 'i1', pieces: 2, remark: 'Thread damaged', raisedAt: at, raisedBy: 'Assembly Lead', serial: 1 }],
    })], [cell(1, '1-BP5069', 'In build', { issue: true }), cell(2, '2-BP5069', 'Collecting parts')], { issue: true, kits: 1 }),
    assembly('5070', '001', 'Rotary base', 'In build', [part('p6', '5070-001-001', { quantity: 2, required: 2, okCount: 2 })], [cell(1, '1-RS5070', 'In build', { canComplete: true })], { kits: 1 }),
    assembly('5070', '002', 'Rotary arm', 'Completed', [part('p7', '5070-002-001', { quantity: 1, required: 1, okCount: 1 })], [cell(1, '1-RS5070', 'Completed')], { kits: 1 }),
  ],
}

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  notify.mockClear()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
})

/** `answer` replies to POSTs (build changes and issues); `load` serves the board. */
async function render(answer?: (url: string, body: Record<string, unknown>) => Response, load: () => AssemblyBoard = () => board, permissions = profile.permissions) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/assembly/board') return response(load())
    if (init?.method === 'POST' && answer) return answer(url, JSON.parse(String(init.body)))
    return response({ error: 'Not available in this test.' }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={{ ...profile, permissions }}><AssemblyPage /></AuthProvider></MemoryRouter>))
  await flush()
  return fetcher
}
const click = async (element: Element | null | undefined) => { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); await flush() }
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)
const row = (name: string) => [...host.querySelectorAll('tbody tr')].find((item) => item.textContent?.includes(name)) as HTMLTableRowElement | undefined
const cellsOf = (name: string) => [...row(name)!.querySelectorAll('[data-status]')].map((item) => `${item.getAttribute('data-status')}${item.getAttribute('data-issue') === 'true' ? '!' : ''}`)
const kpi = (label: string) => [...host.querySelectorAll('span')].find((item) => item.textContent === label)?.parentElement?.nextElementSibling?.textContent
const drawer = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label^="Kit"]')
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const type = async (control: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')!.set!.call(control, value)
    control.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const submit = () => click(dialog()!.querySelector('button[type="submit"]'))
const chooseOrder = async (name: string) => {
  await click(host.querySelector('[aria-label^="Batch:"]'))
  await click([...document.querySelectorAll('[role="listbox"][aria-label="Batches"] [role="option"]')].find((item) => item.textContent?.includes(name)))
}

describe('Assembly build matrix', () => {
  it('shows one order at a time: its machines across, its assemblies down, KPIs counting machine builds', async () => {
    await render()
    expect(host.querySelector('[aria-label^="Batch:"]')?.getAttribute('aria-label')).toBe('Batch: 1-BP5069 │ 5069 │ Bolt Press ×2. Change batch')
    expect([...host.querySelectorAll('thead th')].map((item) => item.textContent)).toEqual(['Assembly', 'Kits', '1-BP50690/3 built', '2-BP50690/3 built'])
    expect([cellsOf('Base frame'), cellsOf('Head'), cellsOf('Clamp')]).toEqual([['collecting', 'collecting'], ['building', 'ready'], ['building!', 'collecting']])
    expect([kpi('Collecting parts'), kpi('Ready to build'), kpi('In build'), kpi('Completed'), kpi('Open issues')]).toEqual(['3', '1', '2', '0', '1'])
    expect(row('Head')!.textContent).toContain('2 of 2 kits · 1 free')
    expect(row('Clamp')!.textContent).toContain('Issue · 2 pcs back with Quality')
    expect(row('Clamp')!.textContent).toContain('Open issue · 2 pcs back with Quality')
    // Every kit bar colour is explained, the dotted quantity-changed pieces included.
    expect([...host.querySelectorAll('[aria-label="Piece colours"] li')].map((item) => item.textContent)).toEqual(['OK', 'Awaiting inspection', 'Issue raised', 'In rework', 'Rejected · awaiting PPC', 'Re-ordered', 'Not received', 'In-house', 'Quantity changed'])

    // The other order, remembered on this device.
    await chooseOrder('Rotary Station')
    expect([...host.querySelectorAll('tbody tr')].map((item) => item.querySelector('strong')?.textContent)).toEqual(['Rotary base', 'Rotary arm'])
    expect([...host.querySelectorAll('thead th')].map((item) => item.textContent)).toEqual(['Assembly', 'Kits', '1-RS50701/2 built'])
    expect(row('Rotary arm')!.textContent).toContain('Assembly Lead · 14 Oct')
    expect(localStorage.getItem('dt.assembly.order.v1')).toBe('5070')

    // The Status filter can pick out flagged assemblies.
    await chooseOrder('Bolt Press')
    await click(button('Filter'))
    await click([...document.querySelectorAll('[role="dialog"][aria-label="Filters"] button')].find((item) => item.textContent?.startsWith('With issue')))
    expect([...host.querySelectorAll('tbody tr')].map((item) => item.querySelector('strong')?.textContent)).toEqual(['Clamp'])
  })

  it('starts any machine while a kit is free and moves the cell into build', async () => {
    const fetcher = await render((url, body) => {
      expect(url).toBe('/api/assembly/builds/5069/002/2')
      expect(body).toEqual({ action: 'start', revision: 0 })
      const head = board.assemblies[1]
      return response({ assembly: { ...head, status: 'In build', free: 0, serials: [head.serials[0], cell(2, '2-BP5069', 'In build', { canComplete: true })] } })
    })
    const starts = [...host.querySelectorAll('button')].filter((item) => item.textContent?.trim() === 'Start')
    expect(starts.map((item) => item.getAttribute('aria-label'))).toEqual(['Start 2-BP5069 · 5069-002 Head'])
    await click(starts[0])
    expect(dialog()!.textContent).toContain('Start the build on 2-BP5069')
    expect(dialog()!.textContent).toContain('2-BP5069 starts building Head under your name, using one free kit.')
    await submit()
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    expect(dialog()).toBeNull()
    expect(cellsOf('Head')).toEqual(['building', 'building'])
    expect(said()).toContain('Build started · 2-BP5069 · 5069-002 Head')
  })

  it('keeps Complete disabled with its reason while the machine holds an issue, and completes one that can', async () => {
    await render((url, body) => {
      expect(url).toBe('/api/assembly/builds/5069/002/1')
      expect(body).toEqual({ action: 'complete', revision: 1 })
      const head = board.assemblies[1]
      return response({ assembly: { ...head, serials: [cell(1, '1-BP5069', 'Completed'), head.serials[1]] } })
    })
    const blocked = button('Complete 1-BP5069 · 5069-003 Clamp') as HTMLButtonElement
    expect(blocked.disabled).toBe(true)
    expect(blocked.title).toBe('Open issue · 2 pcs back with Quality')
    const ready = button('Complete 1-BP5069 · 5069-002 Head') as HTMLButtonElement
    expect(ready.disabled).toBe(false)
    await click(ready)
    expect(dialog()!.textContent).toContain('Head is marked built on 1-BP5069. Issues can no longer be raised from it.')
    await submit()
    expect(cellsOf('Head')).toEqual(['done', 'ready'])
    expect(button('Complete 1-BP5069 · 5069-002 Head')).toBeUndefined()
  })

  it('shows a refused build change in the confirm and reloads the board', async () => {
    const fetcher = await render(() => response({ error: 'Assembly 002 changed after you opened it. Refresh the board.' }, 409))
    await click(button('Start 2-BP5069 · 5069-002 Head'))
    await submit()
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('Assembly 002 changed after you opened it. Refresh the board.')
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/assembly/board')).toHaveLength(2)
  })

  it('lets go of a confirm whose assembly a refusal took off the board, says why and keeps the board live', async () => {
    let loads = 0
    const fetcher = await render(() => response({ error: 'This project is not active, so its assemblies can no longer change.' }, 409),
      () => ++loads === 1 ? board : { machines: [board.machines[1]], assemblies: board.assemblies.filter((item) => item.machineCode !== '5069') })
    await click(button('Complete 1-BP5069 · 5069-002 Head'))
    await submit()
    expect(dialog()).toBeNull()
    expect(notify).toHaveBeenCalledWith('error', 'Assembly 5069-002 · This project is not active, so its assemblies can no longer change.')
    // The board falls back to the order still active.
    expect(host.querySelector('[aria-label^="Batch:"]')?.getAttribute('aria-label')).toBe('Batch: 1-RS5070 │ 5070 │ Rotary Station ×1. Change batch')
    const loaded = () => fetcher.mock.calls.filter(([url]) => url === '/api/assembly/board').length
    const before = loaded()
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await flush()
    expect(loaded()).toBe(before + 1)
  })

  it('hides every build and issue action from a read-only account', async () => {
    await render(undefined, () => board, ['assembly:read'])
    expect([...host.querySelectorAll('button')].filter((item) => /^(Start|Complete)$/.test(item.textContent?.trim() ?? ''))).toEqual([])
    await click(button('Open kit 5069-002 Head'))
    expect(button('Raise issue', drawer()!)).toBeUndefined()
  })
})

describe('Kit drawer', () => {
  it('shows the kit view-only: each machine, OK pieces for every machine, no vendor or PO, drawing in the page viewer', async () => {
    await render()
    await click(button('Open kit 5069-001 Base frame'))
    const panel = drawer()!
    expect(panel.querySelector('[aria-label="Machines"]')?.textContent).toBe('1-BP5069Collecting2-BP5069Collecting')
    expect(panel.textContent).toContain('6 of 14 OK')
    expect(panel.textContent).toContain('EN8· 45 HRC· Black oxide')
    expect(panel.querySelector('[aria-label="6 of 8 OK, 4 per machine"]')?.textContent).toBe('6/8OK · 4/machine')
    expect(panel.textContent).toContain('2 Awaiting inspection')
    expect(panel.textContent).toContain('No drawing yet')
    expect(panel.textContent).not.toMatch(/Apex|PO-26|vendor/i)
    // Raise issue needs approved pieces and somewhere to send them back from.
    const rows = [...panel.querySelectorAll('li[data-done]')]
    expect(rows.map((item) => !!button('Raise issue', item))).toEqual([true, false, false])

    await click(button('View drawing', panel))
    expect(document.querySelector('[role="dialog"].ui-viewer')).not.toBeNull()
    expect(document.querySelector('a[download]')).toBeNull()
    expect(document.querySelector('a[href*="/api/attachments/"]')).toBeNull()
  })

  it('takes no new issues once every machine completed the assembly', async () => {
    await render()
    await chooseOrder('Rotary Station')
    await click(button('Open kit 5070-002 Rotary arm'))
    expect(drawer()!.textContent).toContain('Assembly Lead · 14 Oct')
    expect(button('Raise issue', drawer()!)).toBeUndefined()
  })

  it('raises an issue from a machine building the assembly or from the kit pool, within what that place holds', async () => {
    const fetcher = await render((url, body) => {
      expect(url).toBe('/api/assembly/parts/p4/issues')
      const head = board.assemblies[1]
      const next = { ...head.parts[0], okCount: 7, qualityRevision: 2, pending: [{ label: 'Issue raised' as const, pieces: 1 }], openIssues: [{ id: 'i2', pieces: 1, remark: String(body.remark), raisedAt: at, raisedBy: 'Assembly Lead', serial: 1 }] }
      return response({ assembly: { ...head, issue: true, serials: [cell(1, '1-BP5069', 'In build', { issue: true }), head.serials[1]], parts: [next] } })
    })
    await click(button('Open kit 5069-002 Head'))
    await click(button('Raise issue', drawer()!))
    const form = dialog()!
    // 1-BP5069 is building Head and holds 4 pieces; the pool not yet built has all 8 OK pieces.
    expect([...form.querySelectorAll('[role="radiogroup"] label')].map((item) => item.textContent)).toEqual(['1-BP5069up to 4', 'Kit poolup to 8'])
    expect(form.textContent).toContain('1-BP5069 stays In build with an issue flag')
    const count = form.querySelector<HTMLInputElement>('input[type="number"]')!
    const send = button('Raise issue', form) as HTMLButtonElement
    expect(form.textContent).toContain('Describe the issue.')
    expect(send.disabled).toBe(true)
    await type(form.querySelector('textarea')!, 'Bore scored')
    await type(count, '5')
    expect(form.textContent).toContain('Only 4 pieces can go back from here.')
    expect(send.disabled).toBe(true)
    await type(count, '1')
    await submit()
    const [, init] = fetcher.mock.calls.find(([, call]) => call?.method === 'POST')!
    expect(JSON.parse(String(init!.body))).toEqual({ qualityRevision: 1, pieces: 1, remark: 'Bore scored', serial: 1 })
    expect(dialog()).toBeNull()
    expect(said()).toContain('1 pc of 5069-002-001 sent back to Quality from 1-BP5069.')
    expect(drawer()!.querySelector('[aria-label="Open issues"]')?.textContent).toContain('1-BP5069 · 5069-002-001 · 1 pc')
  })
})

describe('assembly domain', () => {
  it('sums pending pieces, names the kits and says why a machine cannot complete', () => {
    const [base, head, clamp] = board.assemblies
    expect(pendingTotals(base.parts)).toEqual([{ label: 'Awaiting inspection', pieces: 2 }, { label: 'In-house', pieces: 2 }, { label: 'Not received yet', pieces: 4 }])
    expect(kitSegments(base.parts).map((segment) => [segment.key, segment.count])).toEqual([['ok', 6], ['awaiting', 2], ['inHouse', 2], ['notDelivered', 4]])
    expect(kitsText(head)).toBe('2 of 2 kits · 1 free')
    expect(kitsText({ kits: 0, units: 1, free: 0 })).toBe('0 of 1 kit')
    expect(cellBlock(clamp, clamp.serials[0])).toBe('Open issue · 2 pcs back with Quality')
    expect(cellBlock(head, head.serials[0])).toBeNull()
    expect(cellBlock(head, { serial: 1, status: 'In build', canComplete: false })).toBe('No complete kit left for this machine')
    expect(issueText({ ...head, issue: true })).toBe('Issue · kit short')
    expect(assemblyKpis(board.assemblies.slice(0, 3))).toEqual({ builds: 6, collecting: 3, ready: 1, building: 2, completed: 0, flagged: 1, issues: 1, issueDetail: '2 pcs back with Quality · 2 pcs not OK yet' })
  })

  it('offers a machine as an issue source only while it builds, and the pool only while a machine has yet to start', () => {
    const [, head, clamp] = board.assemblies
    expect(issueSources(head, head.parts[0])).toEqual([{ serial: 1, label: '1-BP5069', max: 4 }, { label: 'Kit pool', max: 8 }])
    // 1-BP5069 already sent 2 of its 3 Clamp pieces back.
    expect(issueSources(clamp, clamp.parts[0])).toEqual([{ serial: 1, label: '1-BP5069', max: 1 }, { label: 'Kit pool', max: 2 }])
    const building = { ...head, serials: head.serials.map((item) => ({ ...item, status: 'In build' as const })) }
    expect(issueSources(building, head.parts[0]).map((source) => source.label)).toEqual(['1-BP5069', '2-BP5069'])
    // Clamp's 2 pieces not received yet are short too while its issue is open.
    expect(issuePiecesText(clamp.parts)).toBe('2 pcs back with Quality · 2 pcs not OK yet')
  })
})
