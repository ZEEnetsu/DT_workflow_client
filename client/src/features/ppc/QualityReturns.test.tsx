// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QualityReturnsPage } from './QualityReturns'
import { DemoProvider } from '../../state/store'
import { AuthProvider, type Profile } from '../../state/auth'
import { createSeedState, defaultVendorFlow } from '../../data/demo'
import { confirmOutcome, returnBoard, returnsBadge, startableReorder } from '../../domain/quality'
import type { AppState, InspectionLot, Part, PieceLedger, VendorFlow } from '../../domain/types'

const profile: Profile = { user: { id: 'p', loginId: 'ppc', displayName: 'Rahul Mehta', roles: ['ppc'] }, permissions: ['parts:read', 'parts.planning:write', 'quality.returns:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const at = '2026-10-14T06:30:00.000Z'
const ledger = (extra: Partial<PieceLedger> & { required: number }): PieceLedger => ({ ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
const ordered = (vendor: string, poNumber: string, extra: Partial<VendorFlow> = {}): VendorFlow => ({
  ...defaultVendorFlow(), sourcing: 'Direct', selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price: '500', expectedDate: '2026-10-10' }], winningVendorCode: vendor,
  orderSentAt: '2026-10-01T05:00:00.000Z', poNumber, orderDate: '2026-10-01', deliveryStatus: 'Delivered', ...extra,
})
const lot = (id: string, round: number, qty: number, counts: { ok: number; rework: number; reject: number } | null, extra: Partial<InspectionLot> = {}): InspectionLot => ({
  id, round, source: 'Delivery', qty, vendorCode: 'VEN-001', poNumber: 'PO-26-00002', orderRef: 'PO-26-00002', deliveredAt: at, deliveredBy: 'Rahul Mehta',
  ...(counts ? { verdict: {
    counts, at, by: 'Quality Lead', byId: 'q',
    findings: {
      ...(counts.rework ? { rework: { defects: ['Surface finish' as const], remark: 'Burr on the bore edge', photos: [{ id: 'ph1', name: 'burr.jpg', type: 'IMAGE' as const, attachedAt: at }] } } : {}),
      ...(counts.reject ? { reject: { defects: ['Dimension' as const], remark: 'Bore 0.4 mm oversize', photos: [] } } : {}),
    },
  } } : {}),
  ...extra,
})
const part = (id: string, partNo: string, quantity: number, extra: Partial<Part>): Part => ({
  id, revision: 3, machineCode: partNo.slice(0, 4), kind: 'MFG', partNo, partName: `Plate ${id}`, assemblyName: 'Press head', priority: 'Normal', quantity, material: 'EN8', hardening: '', surfaceTreatment: '', drawnBy: 'Priya Nair',
  drawing: { id: `dw-${id}`, name: `${partNo}.pdf`, type: 'PDF', attachedAt: at }, ppc: { route: 'Vendor', vendor: ordered('VEN-001', 'PO-26-00002') }, ...extra,
})

// p1 waits for PPC; p2's rework is in transit on 5070; p3 has a replacement in transit; p4 has a backlog it can start;
// p5 is closed; p6 waits too but its project is completed, so it stays off the page.
function scenario(): AppState {
  const seed = createSeedState()
  const parts: Part[] = [
    part('p1', '5069-001-001', 3, { quality: { revision: 5, lots: [lot('l1', 1, 3, { ok: 1, rework: 1, reject: 1 })], reworks: [], issues: [], ledger: ledger({ required: 3, ok: 1, reworkToConfirm: 1, rejectToConfirm: 1 }) } }),
    part('p2', '5070-001-001', 2, {
      ppc: { route: 'Vendor', vendor: ordered('VEN-002', 'PO-26-00004') },
      quality: { revision: 2, lots: [lot('l2', 1, 2, { ok: 0, rework: 2, reject: 0 }, { vendorCode: 'VEN-002', poNumber: 'PO-26-00004', finalizedAt: at, finalizedBy: 'Rahul Mehta' })], issues: [], ledger: ledger({ required: 2, atVendor: 2 }),
        reworks: [{ id: 'r2', lotId: 'l2', qty: 2, vendorCode: 'VEN-002', poNumber: 'PO-26-00004', status: 'In transit', statusAt: at, confirmedAt: at, confirmedBy: 'Rahul Mehta' }] },
    }),
    part('p3', '5069-002-001', 4, {
      ppc: { route: 'Vendor', vendor: ordered('VEN-003', 'PO-26-00007', { deliveryStatus: 'In transit', orderQty: 1, reorder: { lotIds: ['l3'], startedAt: at, startedBy: 'Rahul Mehta' } }), vendorHistory: [{ flow: ordered('VEN-001', 'PO-26-00003'), archivedAt: at, archivedBy: 'Rahul Mehta', reason: 'Quality reject' }] },
      quality: { revision: 4, lots: [lot('l3', 1, 4, { ok: 3, rework: 0, reject: 1 }, { poNumber: 'PO-26-00003', finalizedAt: at, finalizedBy: 'Rahul Mehta' })], reworks: [], issues: [], ledger: ledger({ required: 4, ok: 3, reordered: 1 }) },
    }),
    part('p4', '5069-002-002', 4, { quality: { revision: 7, lots: [lot('l4', 1, 4, { ok: 2, rework: 0, reject: 2 }, { finalizedAt: at, finalizedBy: 'Rahul Mehta' })], reworks: [], issues: [], reorderBacklog: { qty: 2, lotIds: ['l4'] }, ledger: ledger({ required: 4, ok: 2, reordered: 2 }) } }),
    part('p5', '5069-003-001', 2, {
      quality: { revision: 3, issues: [], ledger: ledger({ required: 2, ok: 2 }),
        lots: [lot('l5', 1, 2, { ok: 1, rework: 1, reject: 0 }, { finalizedAt: at, finalizedBy: 'Rahul Mehta' }), lot('l6', 2, 1, { ok: 1, rework: 0, reject: 0 }, { source: 'Rework return', finalizedAt: at, finalizedBy: 'Quality Lead' })],
        reworks: [{ id: 'r5', lotId: 'l5', qty: 1, vendorCode: 'VEN-001', poNumber: 'PO-26-00002', status: 'Delivered', statusAt: at, returnLotId: 'l6', confirmedAt: at, confirmedBy: 'Rahul Mehta' }] },
    }),
    part('p6', '5071-001-001', 2, { quality: { revision: 1, lots: [lot('l7', 1, 2, { ok: 1, rework: 0, reject: 1 })], reworks: [], issues: [], ledger: ledger({ required: 2, ok: 1, rejectToConfirm: 1 }) } }),
  ]
  return { ...seed, parts }
}

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  // As in a browser, an opened dialog focuses its first control (React renders no autofocus attribute).
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); this.querySelector<HTMLElement>('[autofocus], button, input, select, textarea')?.focus() } })
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal); else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal') })

/** `answer` replies to quality POSTs; the workspace is served from `current`, which a test may change. */
async function render(path = '/ppc/quality-returns', answer: (url: string, body: Record<string, unknown>) => Response = () => response({ part: {} })) {
  const state = { current: scenario() }
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/workspace') return response(state.current)
    if (url.startsWith('/api/quality/')) return answer(url, JSON.parse(String(init?.body ?? '{}')))
    return response({ error: 'Not available in this test.' }, 404)
  })
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><DemoProvider initialState={state.current} initialReady><QualityReturnsPage /></DemoProvider></AuthProvider></MemoryRouter>))
  await flush()
  return { fetcher, state }
}
const click = async (element: Element | null | undefined) => { expect(element).toBeTruthy(); await act(async () => (element as HTMLElement).click()); await flush() }
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)
const tab = (label: string) => [...host.querySelectorAll('[role="tab"]')].find((item) => item.textContent?.startsWith(label)) as HTMLButtonElement
const card = (label: string) => host.querySelector(`article[aria-label^="${label}"]`)
const kpi = (label: string) => [...host.querySelectorAll('span')].find((item) => item.textContent === label)?.parentElement?.nextElementSibling?.textContent
const posts = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.filter(([url]) => String(url).startsWith('/api/quality/')).map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))])

describe('Quality returns domain', () => {
  it('sorts every return into one stage and counts the nav badge from verdicts to confirm and startable re-orders', () => {
    const parts = scenario().parts.filter((item) => item.machineCode !== '5071')
    const board = returnBoard(parts)
    expect(board.confirm.map((item) => item.part.id)).toEqual(['p1'])
    expect(board.rework.map((item) => item.batch.id)).toEqual(['r2'])
    expect(board.reorder.map((item) => [item.part.id, item.startable, item.qty])).toEqual([['p4', 2, 2], ['p3', 0, 1]])
    expect(board.closed.map((item) => item.lot.id)).toEqual(['l5'])
    expect(returnsBadge(parts)).toBe(2)
  })

  it('words the outcome after the current order: a delivered order starts a new cycle, an unsent replacement grows, otherwise the pieces wait', () => {
    const name = (code?: string) => code === 'VEN-001' ? 'Apex Precision Works' : String(code)
    const p1 = scenario().parts[0]
    expect(confirmOutcome(p1, p1.quality!.lots[0], name).map((line) => line.text)).toEqual([
      '1 piece goes back to Apex Precision Works for rework on PO-26-00002.',
      '1 piece is re-ordered: the part returns to Get quotation for a new RFQ or direct order with a new PO.',
    ])
    const unsent: Part = { ...p1, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), orderQty: 2, reorder: { lotIds: [], startedAt: at, startedBy: 'Rahul Mehta' } } } }
    expect(confirmOutcome(unsent, p1.quality!.lots[0], name)[1].text).toBe('1 piece is added to the open re-order, which then covers 3 pieces.')
    const inTransit: Part = { ...p1, ppc: { route: 'Vendor', vendor: ordered('VEN-001', 'PO-26-00002', { deliveryStatus: 'In transit' }) } }
    expect(confirmOutcome(inTransit, p1.quality!.lots[0], name)[1].text).toBe('1 piece waits to be re-ordered until the current order PO-26-00002 is delivered.')
  })

  it('offers Start re-order only where the server accepts it: after delivery, or into a replacement nothing was sent for', () => {
    const p4 = scenario().parts[3]
    const withFlow = (vendor: VendorFlow): Part => ({ ...p4, ppc: { route: 'Vendor', vendor } })
    expect(startableReorder(p4)).toBe(2)
    expect(startableReorder(withFlow(ordered('VEN-001', 'PO-26-00008', { deliveryStatus: 'In transit' })))).toBe(0)
    // An original order that was never placed already covers the part, so there is nothing to re-order into.
    expect(startableReorder(withFlow(defaultVendorFlow()))).toBe(0)
    expect(startableReorder(withFlow({ ...defaultVendorFlow(), orderQty: 1, reorder: { lotIds: [], startedAt: at, startedBy: 'Rahul Mehta' } }))).toBe(2)
  })
})

describe('Quality returns page', () => {
  it('counts each stage across every active machine and shows what Quality found, with vendor and PO', async () => {
    await render()
    expect([kpi('To confirm'), kpi('Rework at vendor'), kpi('Re-orders open'), kpi('Closed')]).toEqual(['1', '1', '2', '1'])
    expect(['To confirm', 'Rework at vendor', 'Re-orders', 'Closed'].map((label) => tab(label).textContent)).toEqual(['To confirm1', 'Rework at vendor1', 'Re-orders2', 'Closed1'])
    expect(tab('To confirm').getAttribute('aria-selected')).toBe('true')
    const p1 = card('5069-001-001')!
    expect(p1.textContent).toContain('Apex Precision Works')
    expect(p1.textContent).toContain('PO-26-00002')
    expect(p1.textContent).toContain('Inspected by Quality Lead')
    expect(p1.textContent).toContain('Burr on the bore edge')
    expect(p1.textContent).toContain('Bore 0.4 mm oversize')
    // The completed project's return is left out.
    expect(card('5071-001-001')).toBeNull()
    // Photos open in the viewer from the quality photo route.
    await click(button('Open photo burr.jpg', p1))
    expect(document.querySelector('[role="dialog"][aria-label="Inspection photo preview: burr.jpg"] img')?.getAttribute('src')).toBe('/api/quality/photos/ph1')
  })

  it('spells out the outcome before confirming, sends no email, and offers no way to change the verdict', async () => {
    const { fetcher, state } = await render()
    // PPC confirms; nothing on the page edits counts or findings.
    expect(host.querySelector('input[type="number"], textarea')).toBeNull()
    expect(button('Edit verdict')).toBeUndefined()
    await click(button('Confirm verdict', card('5069-001-001')!))
    const dialog = document.querySelector('dialog[aria-labelledby="confirm-return-title"]')!
    expect(dialog.textContent).toContain('1 piece goes back to Apex Precision Works for rework on PO-26-00002.')
    expect(dialog.textContent).toContain('1 piece is re-ordered: the part returns to Get quotation for a new RFQ or direct order with a new PO.')
    expect(dialog.textContent).toContain('No email is sent to the vendor.')
    expect(dialog.querySelector('input, textarea, select')).toBeNull()

    state.current = { ...state.current, parts: state.current.parts.map((item) => item.id === 'p1' ? { ...item, quality: { ...item.quality!, revision: 6, lots: item.quality!.lots.map((entry) => ({ ...entry, finalizedAt: at, finalizedBy: 'Rahul Mehta' })) } } : item) }
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p1/lots/l1/confirm', { qualityRevision: 5 }]])
    // The page reloads the workspace: the lot has left To confirm and the dialog is closed.
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/workspace').length).toBeGreaterThan(1)
    expect(document.querySelector('dialog[aria-labelledby="confirm-return-title"]')).toBeNull()
    expect(card('5069-001-001')).toBeNull()
    expect(tab('To confirm').textContent).toBe('To confirm0')
  })

  it('keeps the dialog open with the reason when the server refuses a confirmation', async () => {
    const { fetcher } = await render(undefined, () => response({ error: '5069-001-001 changed after you opened it. Refresh and try again.' }, 409))
    await click(button('Confirm verdict', card('5069-001-001')!))
    const dialog = document.querySelector('dialog[aria-labelledby="confirm-return-title"]')!
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('5069-001-001 changed after you opened it. Refresh and try again.')
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/workspace').length).toBeGreaterThan(1)
  })

  it('retries a refused confirmation with the reloaded revision, and closes the dialog once the return leaves To confirm', async () => {
    let refuse = true
    const { fetcher, state } = await render(undefined, () => refuse ? response({ error: '5069-001-001 changed after you opened it. Refresh and try again.' }, 409) : response({ part: {} }))
    const dialog = () => document.querySelector('dialog[aria-labelledby="confirm-return-title"]')
    const submit = async () => { await act(async () => dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush(); await flush() }
    const update = (quality: (current: NonNullable<Part['quality']>) => Partial<NonNullable<Part['quality']>>) => {
      state.current = { ...state.current, parts: state.current.parts.map((item) => item.id === 'p1' ? { ...item, quality: { ...item.quality!, ...quality(item.quality!) } } : item) }
    }
    await click(button('Confirm verdict', card('5069-001-001')!))
    // Quality changed the part meanwhile: the refusal reloads it behind the open dialog.
    update(() => ({ revision: 6 }))
    await submit()
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/changed after you opened it/)
    refuse = false
    await submit()
    expect(posts(fetcher).map(([, body]) => body)).toEqual([{ qualityRevision: 5 }, { qualityRevision: 6 }])
    expect(dialog()).toBeNull()

    // Another PPC user confirmed it first: once reloaded, the return has left To confirm and its dialog closes.
    refuse = true
    await click(button('Confirm verdict', card('5069-001-001')!))
    update((quality) => ({ revision: 7, lots: quality.lots.map((entry) => ({ ...entry, finalizedAt: at, finalizedBy: 'Asha PPC' })) }))
    await submit()
    expect(posts(fetcher).at(-1)).toEqual(['/api/quality/parts/p1/lots/l1/confirm', { qualityRevision: 6 }])
    expect(dialog()).toBeNull()
    expect(card('5069-001-001')).toBeNull()
  })

  it('moves rework forward at once and asks for a reason to move it back', async () => {
    const { fetcher } = await render('/ppc/quality-returns?tab=rework')
    const rework = card('5070-001-001')!
    expect(rework.textContent).toContain('Meridian Toolcraft')
    expect(rework.querySelector('[aria-current="step"]')?.textContent).toBe('In transit')
    await click(button('Mark Delivered', rework))
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p2/reworks/r2/status', { qualityRevision: 2, status: 'Delivered' }]])
    expect(document.querySelector('dialog[aria-labelledby="rework-back-title"]')).toBeNull()

    await click(button('Move back to At vendor', card('5070-001-001')!))
    const dialog = document.querySelector('dialog[aria-labelledby="rework-back-title"]')!
    const submit = button('Move back to At vendor', dialog) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    const reason = dialog.querySelector('textarea')!
    // The reason is required, so the dialog opens with the cursor in it rather than on Close.
    expect(document.activeElement).toBe(reason)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Driver turned back at the gate')
      reason.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(submit.disabled).toBe(false)
    await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await flush()
    expect(posts(fetcher).at(-1)).toEqual(['/api/quality/parts/p2/reworks/r2/status', { qualityRevision: 2, status: 'At vendor', reason: 'Driver turned back at the gate' }])
  })

  it('shows each re-order with its progress and links, and starts a waiting re-order', async () => {
    const { fetcher } = await render('/ppc/quality-returns?tab=reorder')
    const replacement = card('5069-002-001 re-order')!
    expect(replacement.querySelector('[aria-current="step"]')?.textContent).toBe('PO sent')
    expect(replacement.textContent).toContain('In transit · PO-26-00007 · 1 pc')
    expect(replacement.textContent).toContain('Round 1 · 1 piece rejected')
    expect(replacement.querySelector('a[href="/ppc/quotations"]')).not.toBeNull()
    expect(replacement.querySelector('a[href="/ppc/orders"]')).not.toBeNull()
    // The PO is out, so its delivery is tracked on Deliveries: that link leads.
    expect(replacement.querySelector('a[data-next="true"]')?.getAttribute('href')).toBe('/ppc/deliveries?part=p3')
    expect(button('Start re-order (1)', replacement)).toBeUndefined()

    const waiting = card('5069-002-002 re-order')!
    expect(waiting.textContent).toContain('2 pieces waiting to be re-ordered')
    await click(button('Start re-order (2)', waiting))
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p4/reorder', { qualityRevision: 7, revision: 3 }]])
  })

  it('finds a re-order by every PO its card shows, and by the vendor it names', async () => {
    await render('/ppc/quality-returns?tab=reorder')
    const search = host.querySelector('input[placeholder="Search part, vendor or PO"]') as HTMLInputElement
    const find = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value)
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      return [...host.querySelectorAll('article')].map((item) => item.getAttribute('aria-label'))
    }
    // 5069-002-002 waits for a new order and names no vendor yet, so the vendor that rejected it does not find it.
    expect(card('5069-002-002 re-order')!.textContent).not.toContain('Apex Precision Works')
    expect(await find('Apex')).toEqual([])
    // 5069-002-001's piece was rejected on PO-26-00003 and is re-ordered on PO-26-00007; the card shows both.
    expect(await find('PO-26-00003')).toEqual(['5069-002-001 re-order'])
    expect(await find('PO-26-00007')).toEqual(['5069-002-001 re-order'])
  })

  it('keeps confirmed returns whose follow-up is done as history, with no actions', async () => {
    await render('/ppc/quality-returns?tab=closed')
    const closed = card('5069-003-001 round 1 closed')!
    expect(closed.textContent).toContain('Apex Precision Works')
    expect(closed.textContent).toContain('1 pc reworked by Apex Precision Works')
    expect(closed.textContent).toContain('as round 2 · 1 OK')
    expect(closed.textContent).toContain('Confirmed by Rahul Mehta')
    expect(closed.querySelector('button:not([aria-label^="Open photo"])')).toBeNull()
  })
})
