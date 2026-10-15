// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QualityPage } from './QualityPage'
import { AuthProvider, type Profile } from '../../state/auth'
import type { PieceLedger, QualityBoard, QualityBoardPart } from '../../domain/types'

const profile: Profile = { user: { id: 'q', loginId: 'quality', displayName: 'Quality Lead', roles: ['quality'] }, permissions: ['quality:read', 'quality:inspect', 'drawings:read'], workspaces: [{ key: 'quality', label: 'Quality', path: '/quality' }], comingSoon: [] }
const ledger = (extra: Partial<PieceLedger> & { required: number }): PieceLedger => ({ ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
const part = (id: string, partNo: string, extra: Partial<QualityBoardPart>): QualityBoardPart => ({
  id, machineCode: partNo.slice(0, 4), partNo, assemblyCode: partNo.split('-')[1], assemblyName: partNo.split('-')[1] === '001' ? 'Base frame' : 'Head', partName: `Plate ${id}`, quantity: 4, priority: 'Normal',
  material: 'EN8', hardening: '45 HRC', surfaceTreatment: 'Black oxide', vendorName: 'Apex Precision Works', qualityRevision: 1, status: 'Partial', ledger: ledger({ required: 4 }), lots: [],
  preview: { id: `pv-${id}`, name: `${id}.png`, type: 'IMAGE', attachedAt: '2026-10-01T00:00:00Z' }, drawing: { id: `dw-${id}`, name: `${id}.pdf`, type: 'PDF', attachedAt: '2026-10-01T00:00:00Z' }, ...extra,
})
const at = '2026-10-14T06:30:00.000Z'
const board: QualityBoard = {
  machines: [{ code: '5069', name: 'Bolt Press' }, { code: '5070', name: 'Rotary Station' }],
  defects: ['Dimension', 'Surface finish', 'Hardening', 'Material', 'Damage', 'Missing feature', 'Other'],
  parts: [
    part('p1', '5069-001-001', { status: 'To inspect', ledger: ledger({ required: 4, awaiting: 4 }), lots: [{ id: 'l1', round: 1, source: 'Delivery', qty: 4, deliveredAt: at, vendorName: 'Apex Precision Works' }] }),
    part('p2', '5069-001-002', { quantity: 3, status: 'Locked', lock: { kind: 'awaiting-delivery', label: 'Awaiting delivery' }, ledger: ledger({ required: 3, originalPending: 3 }) }),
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
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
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
const tile = (partNo: string) => [...host.querySelectorAll('button')].find((item) => item.querySelector('[class*="aspect-"]') && item.textContent?.includes(partNo))
const drawer = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label^="Inspect"]')
const kpi = (label: string) => [...host.querySelectorAll('span')].find((item) => item.textContent === label)?.parentElement?.nextElementSibling?.textContent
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

describe('Quality inspection board', () => {
  it('counts the KPI strip, shows locked parts dimmed with their reason, and opens them read-only', async () => {
    await render()
    expect([kpi('To inspect'), kpi('Approved pieces'), kpi('Rework pieces'), kpi('Reject pieces'), kpi('Locked parts')]).toEqual(['1', '3', '3', '1', '1'])
    // Every active machine has a band, including the one whose only part is at the vendor.
    expect([...host.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual(expect.arrayContaining(['Bolt Press', 'Rotary Station']))
    // Base frame has a lot to inspect, so it opens by default; the to-inspect tile is flagged.
    expect(tile('5069-001-001')?.dataset.state).toBe('inspect')
    const locked = tile('5069-001-002')!
    expect(locked.dataset.state).toBe('locked')
    expect(locked.textContent).toContain('Awaiting delivery')

    await click(locked)
    const panel = drawer()!
    expect(panel.getAttribute('aria-label')).toBe('Inspect 5069-001-002')
    expect(panel.textContent).toContain('Awaiting delivery')
    expect(panel.textContent).toContain('45 HRC')
    expect(panel.textContent).toContain('Apex Precision Works')
    expect(panel.querySelector('form')).toBeNull()
    expect(button('Save verdict', panel)).toBeUndefined()
    // The drawing opens in the view-only viewer; nothing in the drawer is a download.
    await click(button('View drawing', panel))
    const viewer = document.querySelector('[aria-labelledby="pdf-viewer-title"]')!
    expect(viewer).not.toBeNull()
    expect(document.querySelector('a[download]')).toBeNull()
    expect(document.querySelector('a[href*="/api/attachments/"]')).toBeNull()
    // Escape closes the viewer on top first, then the drawer.
    await act(async () => viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.querySelector('[aria-labelledby="pdf-viewer-title"]')).toBeNull()
    expect(drawer()).not.toBeNull()
    await act(async () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(drawer()).toBeNull()
  })

  it('saves only when every piece is allocated and each rework or reject has a defect and remark, then keeps the drawer on the part', async () => {
    const fetcher = await render((payload) => ({
      ...board.parts[0], qualityRevision: 2, status: 'Awaiting PPC', ledger: ledger({ required: 4, ok: 3, reworkToConfirm: 1 }),
      lots: [{ ...board.parts[0].lots[0], verdict: { counts: payload.counts as { ok: number; rework: number; reject: number }, findings: { rework: { defects: ['Dimension'], remark: 'Bore 0.2 mm oversize', photos: [] } }, at: '2026-10-15T06:30:00.000Z', by: 'Quality Lead' } }],
    }))
    await click(tile('5069-001-001'))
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
    await click(tile('5069-002-002'))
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
    await click(tile('5069-001-001'))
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
    await render(() => response({ error: 'PPC withdrew this delivery. Refresh the board.' }, 409), () => current)
    await click(tile('5069-001-001'))
    const panel = drawer()!
    await click(button('All OK', panel))
    current = { ...board, parts: board.parts.map((item) => item.id === 'p1' ? { ...item, qualityRevision: 2, status: 'Locked', lock: { kind: 'awaiting-delivery', label: 'Awaiting delivery' }, ledger: ledger({ required: 4, originalPending: 4 }), lots: [] } : item) }
    await click(button('Save verdict', panel))
    expect(panel.querySelector('form')).toBeNull()
    expect(panel.querySelector('[role="alert"]')?.textContent).toBe('PPC withdrew this delivery. Refresh the board.')
  })
})
