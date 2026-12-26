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
import { dayLabel } from '../../domain/days'
import { todayIst } from '../../domain/input-rules'

/** Days from today, India time: a return day that is set or changed may not be in the past. */
const inDays = (days: number) => new Date(Date.parse(`${todayIst()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const RETURN_DAY = inDays(14), NEXT_DAY = inDays(15)
import type { AppState, InspectionLot, Part, PieceLedger, VendorFlow } from '../../domain/types'

const profile: Profile = { user: { id: 'p', loginId: 'ppc', displayName: 'Rahul Mehta', roles: ['ppc'] }, permissions: ['parts:read', 'parts.planning:write', 'quality.returns:write'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
const at = '2026-10-14T06:30:00.000Z'
const ledger = (extra: Partial<PieceLedger> & { required: number }): PieceLedger => ({ ok: 0, awaiting: 0, reworkToConfirm: 0, rejectToConfirm: 0, atVendor: 0, reordered: 0, originalPending: 0, shortfall: 0, ...extra })
const ordered = (vendor: string, poNumber: string, extra: Partial<VendorFlow> = {}): VendorFlow => ({
  ...defaultVendorFlow(), sourcing: 'Direct', selectedVendorCodes: [vendor], quotes: [{ vendorCode: vendor, price: '500', expectedDate: '2026-10-10' }], winningVendorCode: vendor,
  orderSentAt: '2026-10-01T05:00:00.000Z', poNumber, orderDate: '2026-10-01', deliveryStatus: 'Received', ...extra,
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

// p1 waits for PPC; p2's rework on 5070 was due back 10 Oct, so it is Delayed; p3 has a replacement on its way; p4 has a
// backlog it can start; p5 is closed; p6 waits too but its project is completed, so it stays off the page.
function scenario(): AppState {
  const seed = createSeedState()
  const parts: Part[] = [
    part('p1', '5069-001-001', 3, { quality: { revision: 5, lots: [lot('l1', 1, 3, { ok: 1, rework: 1, reject: 1 })], reworks: [], issues: [], ledger: ledger({ required: 3, ok: 1, reworkToConfirm: 1, rejectToConfirm: 1 }) } }),
    part('p2', '5070-001-001', 2, {
      ppc: { route: 'Vendor', vendor: ordered('VEN-002', 'PO-26-00004') },
      quality: { revision: 2, lots: [lot('l2', 1, 2, { ok: 0, rework: 2, reject: 0 }, { vendorCode: 'VEN-002', poNumber: 'PO-26-00004', finalizedAt: at, finalizedBy: 'Rahul Mehta' })], issues: [], ledger: ledger({ required: 2, atVendor: 2 }),
        reworks: [{ id: 'r2', lotId: 'l2', qty: 2, vendorCode: 'VEN-002', poNumber: 'PO-26-00004', status: 'At vendor', statusAt: at, expectedDate: '2026-10-10', confirmedAt: at, confirmedBy: 'Rahul Mehta' }] },
    }),
    part('p3', '5069-002-001', 4, {
      ppc: { route: 'Vendor', vendor: ordered('VEN-003', 'PO-26-00007', { deliveryStatus: 'Ordered', orderQty: 1, reorder: { lotIds: ['l3'], startedAt: at, startedBy: 'Rahul Mehta' } }), vendorHistory: [{ flow: ordered('VEN-001', 'PO-26-00003'), archivedAt: at, archivedBy: 'Rahul Mehta', reason: 'Quality reject' }] },
      quality: { revision: 4, lots: [lot('l3', 1, 4, { ok: 3, rework: 0, reject: 1 }, { poNumber: 'PO-26-00003', finalizedAt: at, finalizedBy: 'Rahul Mehta' })], reworks: [], issues: [], ledger: ledger({ required: 4, ok: 3, reordered: 1 }) },
    }),
    part('p4', '5069-002-002', 4, { quality: { revision: 7, lots: [lot('l4', 1, 4, { ok: 2, rework: 0, reject: 2 }, { finalizedAt: at, finalizedBy: 'Rahul Mehta' })], reworks: [], issues: [], reorderBacklog: { qty: 2, lotIds: ['l4'] }, ledger: ledger({ required: 4, ok: 2, reordered: 2 }) } }),
    part('p5', '5069-003-001', 2, {
      quality: { revision: 3, issues: [], ledger: ledger({ required: 2, ok: 2 }),
        lots: [lot('l5', 1, 2, { ok: 1, rework: 1, reject: 0 }, { finalizedAt: at, finalizedBy: 'Rahul Mehta' }), lot('l6', 2, 1, { ok: 1, rework: 0, reject: 0 }, { source: 'Rework return', finalizedAt: at, finalizedBy: 'Quality Lead' })],
        reworks: [{ id: 'r5', lotId: 'l5', qty: 1, vendorCode: 'VEN-001', poNumber: 'PO-26-00002', status: 'Received', statusAt: at, expectedDate: '2026-10-12', receivedDate: '2026-10-14', returnLotId: 'l6', confirmedAt: at, confirmedBy: 'Rahul Mehta' }] },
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
async function render(path = '/ppc/quality-returns', answer: (url: string, body: Record<string, unknown>) => Response = () => response({ part: {} }), prepare = (state: AppState) => state) {
  const state = { current: prepare(scenario()) }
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
/** The details of a return, open beside the list (over it here: the tests have no room beside). */
const card = (label: string) => document.querySelector(`article[aria-label^="${label}"]`)
/** Opens a return's details from its row by pressing the part's name, as a user would. */
const details = async (label: string) => {
  if (!card(label)) await click(host.querySelector(`button[aria-label="Open ${label.split(' ')[0]} details"]`))
  return card(label)!
}
const rows = () => [...host.querySelectorAll('tbody tr')]
const rowOf = (partNo: string) => rows().find((row) => row.textContent?.includes(partNo))!
const partNos = () => rows().map((row) => row.querySelector('[data-export-part="Part no."]')?.textContent)
/** Types into a controlled input as a user would. */
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})
const submitForm = async (dialog: Element) => { await act(async () => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }
/** Changes p2's rework in the served workspace. */
const withRework = (state: AppState, change: (quality: NonNullable<Part['quality']>) => Partial<NonNullable<Part['quality']>>): AppState =>
  ({ ...state, parts: state.parts.map((item) => item.id === 'p2' ? { ...item, quality: { ...item.quality!, ...change(item.quality!) } } : item) })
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

  it('words the outcome after the current order: a received or still-coming order starts a new cycle, an unsent replacement or what is still to order grows, otherwise the pieces wait', () => {
    const name = (code?: string) => code === 'VEN-001' ? 'Apex Precision Works' : String(code)
    const p1 = scenario().parts[0]
    expect(confirmOutcome(p1, p1.quality!.lots[0], name).map((line) => line.text)).toEqual([
      '1 piece goes back to Apex Precision Works for rework on PO-26-00002.',
      '1 piece is re-ordered: the part returns to Get quotation for a new RFQ or direct order with a new PO.',
    ])
    const unsent: Part = { ...p1, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), orderQty: 2, reorder: { lotIds: [], startedAt: at, startedBy: 'Rahul Mehta' } } } }
    expect(confirmOutcome(unsent, p1.quality!.lots[0], name)[1].text).toBe('1 piece is added to the open re-order, which then covers 3 pieces.')
    const open: Part = { ...p1, ppc: { route: 'Vendor', vendor: ordered('VEN-001', 'PO-26-00002', { deliveryStatus: 'Ordered' }) } }
    // Partial ordering: an order still on its way keeps coming on its own PO while the rejects start a new cycle.
    expect(confirmOutcome(open, p1.quality!.lots[0], name)[1].text).toBe('1 piece is re-ordered on a new order cycle; PO-26-00002 keeps coming on its own PO.')
    const rest: Part = { ...p1, ppc: { route: 'Vendor', portions: [ordered('VEN-001', 'PO-26-00002', { deliveryStatus: 'Ordered', orderQty: 2 })], vendor: { ...defaultVendorFlow(), orderQty: 1 } } }
    expect(confirmOutcome(rest, p1.quality!.lots[0], name)[1].text).toBe('1 piece is added to what is still to order, which then covers 2 pieces.')
    const placing: Part = { ...p1, ppc: { route: 'Vendor', vendor: { ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], rfqSentAt: at, rfqSentTo: { 'VEN-001': at } } } }
    expect(confirmOutcome(placing, p1.quality!.lots[0], name)[1].text).toBe('1 piece waits to be re-ordered until the current order is placed.')
  })

  it('offers Start re-order only where the server accepts it: once an order went out, or into a replacement nothing was sent for', () => {
    const p4 = scenario().parts[3]
    const withFlow = (vendor: VendorFlow): Part => ({ ...p4, ppc: { route: 'Vendor', vendor } })
    expect(startableReorder(p4)).toBe(2)
    // A sent order still on its way keeps coming on its own PO; the re-order starts a new cycle beside it.
    expect(startableReorder(withFlow(ordered('VEN-001', 'PO-26-00008', { deliveryStatus: 'Ordered' })))).toBe(2)
    // An RFQ out for the whole part, nothing ordered yet: it covers the part already.
    expect(startableReorder(withFlow({ ...defaultVendorFlow(), selectedVendorCodes: ['VEN-001'], rfqSentAt: at, rfqSentTo: { 'VEN-001': at } }))).toBe(0)
    // An original order that was never placed already covers the part, so there is nothing to re-order into.
    expect(startableReorder(withFlow(defaultVendorFlow()))).toBe(0)
    expect(startableReorder(withFlow({ ...defaultVendorFlow(), orderQty: 1, reorder: { lotIds: [], startedAt: at, startedBy: 'Rahul Mehta' } }))).toBe(2)
  })
})

describe('Quality returns page', () => {
  it('counts each stage across every active machine and shows what Quality found, with vendor and PO', async () => {
    await render()
    // The pieces stand in the bottom line, the returns in the tabs.
    expect(host.textContent).toContain('2 pieces returned by Quality · 2 pieces out for rework · 3 pieces to replace')
    expect(['To confirm', 'Rework', 'Re-orders', 'Closed'].map((label) => tab(label).textContent)).toEqual(['To confirm1', 'Rework1', 'Re-orders2', 'Closed1'])
    expect(tab('To confirm').getAttribute('aria-selected')).toBe('true')
    const row = rowOf('5069-001-001')
    expect(row.textContent).toContain('Apex Precision Works')
    expect(row.textContent).toContain('1 OK, 1 rework, 1 reject')
    expect(row.textContent).toContain('Surface finish, Dimension')
    const p1 = await details('5069-001-001')
    expect(p1.textContent).toContain('Apex Precision Works')
    expect(p1.textContent).toContain('PO-26-00002')
    expect(p1.textContent).toContain('Inspected by Quality Lead')
    expect(p1.textContent).toContain('Burr on the bore edge')
    expect(p1.textContent).toContain('Bore 0.4 mm oversize')
    // The completed project's return is left out.
    expect(partNos()).toEqual(['5069-001-001'])
    // Photos open in the viewer from the quality photo route.
    await click(button('Open photo burr.jpg', p1))
    expect(document.querySelector('[role="dialog"][aria-label="Inspection photo preview: burr.jpg"] img')?.getAttribute('src')).toBe('/api/quality/photos/ph1')
  })

  it('spells out the outcome before confirming, sends no email, and offers no way to change the verdict', async () => {
    const { fetcher, state } = await render()
    // PPC confirms; nothing on the page edits counts or findings.
    expect(host.querySelector('input[type="number"], textarea')).toBeNull()
    expect(button('Edit verdict')).toBeUndefined()
    // The row's own action opens the same window as the details.
    await click(button('Confirm verdict of 5069-001-001 round 1'))
    const dialog = document.querySelector('dialog[aria-labelledby="confirm-return-title"]')!
    expect(dialog.textContent).toContain('1 piece goes back to Apex Precision Works for rework on PO-26-00002.')
    expect(dialog.textContent).toContain('1 piece is re-ordered: the part returns to Get quotation for a new RFQ or direct order with a new PO.')
    expect(dialog.textContent).toContain('No email is sent to the vendor.')
    // The only field is the day the reworked piece is due back, and it is required.
    expect(dialog.querySelector('input:not([type="date"]), textarea, select')).toBeNull()
    expect(document.activeElement).toBe(dialog.querySelector('input[type="date"]'))
    const confirm = button('Confirm verdict', dialog) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    await submitForm(dialog)
    expect(posts(fetcher)).toEqual([])
    await type(dialog.querySelector('input[type="date"]')!, inDays(-1))
    expect(confirm.disabled).toBe(true)
    expect(dialog.textContent).toContain('Expected return date cannot be in the past.')
    await type(dialog.querySelector('input[type="date"]')!, RETURN_DAY)
    expect(confirm.disabled).toBe(false)
    expect(dialog.textContent).not.toContain('cannot be in the past')

    state.current = { ...state.current, parts: state.current.parts.map((item) => item.id === 'p1' ? { ...item, quality: { ...item.quality!, revision: 6, lots: item.quality!.lots.map((entry) => ({ ...entry, finalizedAt: at, finalizedBy: 'Rahul Mehta' })) } } : item) }
    await submitForm(dialog)
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p1/lots/l1/confirm', { qualityRevision: 5, expectedDate: RETURN_DAY }]])
    // The page reloads the workspace: the lot has left To confirm and the dialog is closed.
    expect(fetcher.mock.calls.filter(([url]) => url === '/api/workspace').length).toBeGreaterThan(1)
    expect(document.querySelector('dialog[aria-labelledby="confirm-return-title"]')).toBeNull()
    expect(rows()).toEqual([])
    expect(tab('To confirm').textContent).toBe('To confirm0')
  })

  it('keeps the dialog open with the reason when the server refuses a confirmation', async () => {
    const { fetcher } = await render(undefined, () => response({ error: '5069-001-001 changed after you opened it. Refresh and try again.' }, 409))
    await click(button('Confirm verdict', await details('5069-001-001')))
    const dialog = document.querySelector('dialog[aria-labelledby="confirm-return-title"]')!
    await type(dialog.querySelector('input[type="date"]')!, RETURN_DAY)
    await submitForm(dialog)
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
    await click(button('Confirm verdict', await details('5069-001-001')))
    await type(dialog()!.querySelector('input[type="date"]')!, RETURN_DAY)
    // Quality changed the part meanwhile: the refusal reloads it behind the open dialog, which keeps the date.
    update(() => ({ revision: 6 }))
    await submit()
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/changed after you opened it/)
    refuse = false
    await submit()
    expect(posts(fetcher).map(([, body]) => body)).toEqual([{ qualityRevision: 5, expectedDate: RETURN_DAY }, { qualityRevision: 6, expectedDate: RETURN_DAY }])
    expect(dialog()).toBeNull()

    // Another PPC user confirmed it first: once reloaded, the return has left To confirm and its dialog closes.
    refuse = true
    await click(button('Confirm verdict', await details('5069-001-001')))
    await type(dialog()!.querySelector('input[type="date"]')!, NEXT_DAY)
    update((quality) => ({ revision: 7, lots: quality.lots.map((entry) => ({ ...entry, finalizedAt: at, finalizedBy: 'Asha PPC' })) }))
    await submit()
    expect(posts(fetcher).at(-1)).toEqual(['/api/quality/parts/p1/lots/l1/confirm', { qualityRevision: 6, expectedDate: NEXT_DAY }])
    expect(dialog()).toBeNull()
    expect(card('5069-001-001')).toBeNull()
  })

  it('marks rework Received at once, shows its return days, and asks for a reason to move it back', async () => {
    const { fetcher, state } = await render('/ppc/quality-returns?tab=rework')
    expect(rowOf('5070-001-001').querySelector('.ui-status')?.textContent).toBe('Delayed')
    const rework = await details('5070-001-001')
    expect(rework.textContent).toContain('Meridian Toolcraft')
    // Due back 10 Oct and still at the vendor: Delayed, worked out on today's India day.
    expect(rework.getAttribute('aria-label')).toBe('5070-001-001 rework Delayed')
    expect(rework.querySelector('[aria-current="step"]')?.textContent).toBe('Delayed')
    expect(rework.querySelector('dl[aria-label="Return dates"]')?.textContent).toMatch(/^Expected back10 Oct\d+d late$/)
    expect(button('Move back to At vendor', rework)).toBeUndefined()

    // The reloaded workspace has the pieces back with Quality, received today.
    state.current = withRework(state.current, (quality) => ({
      revision: 3, lots: [...quality.lots, lot('l2b', 2, 2, null, { source: 'Rework return', vendorCode: 'VEN-002', poNumber: 'PO-26-00004' })],
      reworks: [{ ...quality.reworks[0], status: 'Received', statusAt: at, receivedDate: '2026-10-21', returnLotId: 'l2b' }],
    }))
    await click(button('Mark Received', rework))
    await flush()
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p2/reworks/r2/status', { qualityRevision: 2, status: 'Received' }]])
    expect(document.querySelector('dialog[aria-labelledby="rework-back-title"]')).toBeNull()
    const back = card('5070-001-001')!
    expect(back.querySelector('[aria-current="step"]')?.textContent).toBe('Received')
    expect(back.querySelector('dl[aria-label="Return dates"]')?.textContent).toBe('Expected back10 OctReceived21 Oct')
    expect(back.textContent).toContain('Back with Quality as round 2')
    expect(button('Revise date', back)).toBeUndefined()

    await click(button('Move back to At vendor', back))
    const dialog = document.querySelector('dialog[aria-labelledby="rework-back-title"]')!
    expect(dialog.textContent).toContain('The 2 pieces handed to Quality as round 2 are withdrawn.')
    const submit = button('Move back to At vendor', dialog) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    const reason = dialog.querySelector('textarea')!
    // The reason is required, so the dialog opens with the cursor in it rather than on Close.
    expect(document.activeElement).toBe(reason)
    await type(reason, 'Driver turned back at the gate')
    expect(submit.disabled).toBe(false)
    await submitForm(dialog)
    expect(posts(fetcher).at(-1)).toEqual(['/api/quality/parts/p2/reworks/r2/status', { qualityRevision: 3, status: 'At vendor', reason: 'Driver turned back at the gate' }])
  })

  it('revises the day rework is due back, and asks a reason only to change a recorded revision', async () => {
    // Days set or changed may not be in the past and at most three years ahead.
    const revisedDay = inDays(40), laterDay = inDays(45)
    const { fetcher, state } = await render('/ppc/quality-returns?tab=rework')
    await click(button('Revise date', await details('5070-001-001')))
    const dialog = document.querySelector('dialog[aria-labelledby="rework-dates-title"]')!
    expect(dialog.textContent).toContain('Expected back 10 Oct')
    expect(dialog.querySelector('textarea')).toBeNull()
    const day = dialog.querySelector('input[type="date"]') as HTMLInputElement
    expect(document.activeElement).toBe(day)
    const save = button('Save revised date', dialog) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(day.min).toBe(todayIst())
    await type(day, inDays(-1))
    expect(save.disabled).toBe(true)
    expect(dialog.textContent).toContain('Revised date cannot be in the past.')
    await type(day, revisedDay)
    expect(dialog.textContent).not.toContain('cannot be in the past')
    expect(save.disabled).toBe(false)
    // The reloaded rework is due back on the revised day, the expected one struck through, and no longer Delayed.
    state.current = withRework(state.current, (quality) => ({ revision: 3, reworks: [{ ...quality.reworks[0], revisedDate: revisedDay }] }))
    await submitForm(dialog)
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p2/reworks/r2/dates', { qualityRevision: 2, revisedDate: revisedDay }]])
    expect(document.querySelector('dialog[aria-labelledby="rework-dates-title"]')).toBeNull()
    const revised = card('5070-001-001')!
    expect(revised.getAttribute('aria-label')).toBe('5070-001-001 rework At vendor')
    expect(revised.querySelector('dl s')?.textContent).toBe('10 Oct')
    expect(revised.querySelector('dl[aria-label="Return dates"]')?.textContent).toMatch(new RegExp(`^Expected back10 OctRevised${dayLabel(revisedDay)}in \\d+d$`))

    // Changing the recorded revision needs a reason.
    await click(button('Revise date', revised))
    const again = document.querySelector('dialog[aria-labelledby="rework-dates-title"]')!
    const field = again.querySelector('input[type="date"]') as HTMLInputElement
    expect(field.value).toBe(revisedDay)
    await type(field, laterDay)
    const resave = button('Save revised date', again) as HTMLButtonElement
    expect(resave.disabled).toBe(true)
    // The reason is words, as the server asks.
    await type(again.querySelector('textarea')!, 'x')
    expect(resave.disabled).toBe(true)
    expect(again.textContent).toContain('Write a short reason in words (at least 4 characters).')
    await type(again.querySelector('textarea')!, 'Heat treatment queue')
    expect(resave.disabled).toBe(false)
    await submitForm(again)
    expect(posts(fetcher).at(-1)).toEqual(['/api/quality/parts/p2/reworks/r2/dates', { qualityRevision: 3, revisedDate: laterDay, reason: 'Heat treatment queue' }])
  })

  it('asks for the expected return day on rework confirmed before return dates, without a reason', async () => {
    const { fetcher } = await render('/ppc/quality-returns?tab=rework', undefined, (state) => withRework(state, (quality) => ({ reworks: quality.reworks.map(({ expectedDate: _expected, ...batch }) => batch) })))
    // The row asks for the day; so do the details.
    expect(button('Set expected return date of 5070-001-001')).toBeTruthy()
    const rework = await details('5070-001-001')
    // Without a due day it cannot be Delayed.
    expect(rework.getAttribute('aria-label')).toBe('5070-001-001 rework At vendor')
    expect(rework.querySelector('dl[aria-label="Return dates"]')?.textContent).toBe('Expected backNot set')
    expect(button('Revise date', rework)).toBeUndefined()
    await click(button('Set expected return date', rework))
    const dialog = document.querySelector('dialog[aria-labelledby="rework-dates-title"]')!
    expect(dialog.textContent).toContain('No return date recorded yet')
    expect(dialog.querySelector('textarea')).toBeNull()
    await type(dialog.querySelector('input[type="date"]')!, RETURN_DAY)
    await submitForm(dialog)
    expect(posts(fetcher)).toEqual([['/api/quality/parts/p2/reworks/r2/dates', { qualityRevision: 2, expectedDate: RETURN_DAY }]])
  })

  it('puts delayed rework first and filters rework by At vendor, Delayed and Received', async () => {
    await render('/ppc/quality-returns?tab=rework', undefined, (state) => withRework(state, (quality) => ({
      lots: [...quality.lots, lot('l2c', 2, 1, null, { source: 'Rework return', vendorCode: 'VEN-002', poNumber: 'PO-26-00004' })],
      reworks: [
        { ...quality.reworks[0], id: 'r3', qty: 1, expectedDate: '2099-01-01', confirmedAt: '2026-10-01T00:00:00.000Z' },
        { ...quality.reworks[0], id: 'r4', qty: 1, status: 'Received', receivedDate: '2026-10-20', returnLotId: 'l2c', confirmedAt: '2026-10-02T00:00:00.000Z' },
        quality.reworks[0],
      ],
    })))
    const labels = () => rows().map((row) => row.querySelector('.ui-status > span')?.firstChild?.textContent)
    // The delayed rework leads, the rest oldest first.
    expect(labels()).toEqual(['Delayed', 'At vendor', 'Received'])
    expect(rows()[2].textContent).toContain('With Quality as round 2')
    await click(button('Filter'))
    const status = document.querySelector('[role="dialog"][aria-label="Filters"] section[aria-label="Status"]')!
    expect([...status.querySelectorAll('button')].map((item) => item.querySelector('span')?.textContent)).toEqual(['At vendor', 'Delayed', 'Received'])
    await click([...status.querySelectorAll('button')].find((item) => item.textContent?.startsWith('Delayed')))
    expect(labels()).toEqual(['Delayed'])
  })

  it('shows each re-order with its progress and links, and starts a waiting re-order', async () => {
    const { fetcher } = await render('/ppc/quality-returns?tab=reorder')
    expect(rowOf('5069-002-001').textContent).toContain('Delayed · PO-26-00007')
    // The re-order that can start offers it in its row.
    expect(button('Start re-order of 5069-002-002 (2)')).toBeTruthy()
    const replacement = await details('5069-002-001 re-order')
    expect(replacement.querySelector('[aria-current="step"]')?.textContent).toBe('PO sent')
    // Due 10 Oct and not received: the replacement is Delayed.
    expect(replacement.textContent).toContain('Delayed · PO-26-00007 · 1 pc')
    expect(replacement.textContent).toContain('Round 1 · 1 piece rejected')
    expect(replacement.querySelector('a[href="/ppc/quotations"]')).not.toBeNull()
    expect(replacement.querySelector('a[href="/ppc/orders"]')).not.toBeNull()
    // The PO is out, so its receipt is tracked on Receiving: that link leads.
    expect(replacement.querySelector('a[data-next="true"]')?.getAttribute('href')).toBe('/ppc/receiving?part=p3')
    expect(button('Start re-order (1)', replacement)).toBeUndefined()

    const waiting = await details('5069-002-002 re-order')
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
      return partNos()
    }
    // 5069-002-002 waits for a new order and names no vendor yet, so the vendor that rejected it does not find it.
    expect((await details('5069-002-002 re-order')).textContent).not.toContain('Apex Precision Works')
    expect(await find('Apex')).toEqual([])
    // 5069-002-001's piece was rejected on PO-26-00003 and is re-ordered on PO-26-00007; the card shows both.
    expect(await find('PO-26-00003')).toEqual(['5069-002-001'])
    expect(await find('PO-26-00007')).toEqual(['5069-002-001'])
  })

  it('keeps confirmed returns whose follow-up is done as history, with no actions', async () => {
    await render('/ppc/quality-returns?tab=closed')
    const closed = await details('5069-003-001 round 1 closed')
    expect(closed.textContent).toContain('Apex Precision Works')
    expect(closed.textContent).toContain('1 pc reworked by Apex Precision Works')
    expect(closed.textContent).toContain('as round 2 · 1 OK')
    expect(closed.textContent).toContain('Confirmed by Rahul Mehta')
    expect(closed.querySelector('button:not([aria-label^="Open photo"]):not([aria-label="Close return details"])')).toBeNull()
  })
})
