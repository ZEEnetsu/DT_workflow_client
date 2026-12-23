// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../../domain/types'
import type { RevisionEmail, RevisionList, RevisionOrder, RevisionRequest } from '../../lib/revisions-api'
import { AuthProvider, type Profile } from '../../state/auth'
import { effectOf } from './revision-effects'
import { RevisionsPage } from './Revisions'

const notify = vi.hoisted(() => vi.fn())
vi.mock('../../state/store', async (original) => ({ ...(await original<typeof import('../../state/store')>()), useNotify: () => notify }))
/** Every message the page announced in the bottom pop-up, oldest first. */
const said = () => notify.mock.calls.map((call) => call[1]).join(' ')

const profile: Profile = { user: { id: 'd', loginId: 'director', displayName: 'Meera Iyer', roles: ['director'] }, permissions: ['projects:read', 'drawings:read', 'revisions:decide'], workspaces: [{ key: 'director', label: 'Director', path: '/director' }], comingSoon: [] }
const at = '2026-12-10T06:00:00Z'
const file = (type: Attachment['type'], name: string): Attachment => ({ id: name, name, type, attachedAt: at })
const order = (extra: Partial<RevisionOrder> = {}): RevisionOrder => ({ orderCode: '5069', label: '5069 · #1', orderStatus: 'Active', partRevision: 4, stage: 'PO sent', detail: '4 pcs · Apex · PO-26-00012', choice: true, quantity: 4, openWith: [{ kind: 'ORDER', vendorName: 'Apex', poNumber: 'PO-26-00012' }], cadMissing: [], ...extra })
const request = (extra: Partial<RevisionRequest> = {}): RevisionRequest => ({
  id: 'r1', designId: 'a', modelCode: '5069', modelName: 'Bolt Press Machine', partNo: '5069-001-001', partName: 'Base plate', rev: 1, reason: 'Hole moved 2 mm', requestedAt: at, requestedBy: 'Dev Shah', status: 'Pending',
  current: { drawing: file('PDF', 'old.pdf') }, files: { drawing: file('PDF', 'new.pdf') }, filesKept: true, orders: [order()], ...extra,
})
const mail: RevisionEmail = { orderCode: '5069', kind: 'REVISION', vendorName: 'Apex', to: 'sales@apex.example', poNumber: 'PO-26-00012', subject: 'Re: Purchase order PO-26-00012', html: '<p>Revised drawing</p>' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let host: HTMLDivElement, root: Root
const flush = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const button = (label: string, scope: ParentNode = document.body) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label)!
const click = async (element: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element.click()); await flush() }
const radio = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector<HTMLInputElement>('input[type="radio"]')!
const dialog = () => document.querySelector('dialog')!
const write = (text: string) => act(async () => {
  const field = dialog().querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})
const submit = async () => { await act(async () => dialog().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); await flush() }

async function render(list: Partial<RevisionList>, { path = '/director/revisions', emails = [mail], approve = () => reply({ id: 'r1', status: 'Approved', emails: [{ dispatchId: 'e1', status: 'sent' }] }) }: { path?: string; emails?: RevisionEmail[]; approve?: () => Response } = {}) {
  const data = { current: { pending: [], decided: [], emails: {}, ...list } as RevisionList }
  const posted: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    if (url === '/api/revisions') return reply(data.current)
    if (url.endsWith('/preview')) return reply({ emails })
    if (url.endsWith('/approve')) return approve()
    if (url.endsWith('/reject')) return reply({ id: 'r1', status: 'Rejected' })
    if (url.endsWith('/retry')) return reply({ dispatchId: 'e1', status: 'sent' })
    return reply({ error: 'Unavailable in this test.' }, 404)
  }))
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><AuthProvider initialProfile={profile}><RevisionsPage /></AuthProvider></MemoryRouter>))
  await flush()
  return { data, posted, last: (end: string) => posted.filter(({ url }) => url.endsWith(end)).at(-1)?.body }
}
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
beforeEach(() => {
  notify.mockClear()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); window.sessionStorage.clear()
  if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); else delete (HTMLDialogElement.prototype as unknown as Record<string, unknown>).showModal
})

describe('Revisions page', () => {
  it('preselects nothing and asks for a choice before the review opens', async () => {
    await render({ pending: [request()] })
    expect([...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((item) => item.checked)).toEqual([false, false])
    await click(button('Review and approve…'))
    expect(document.querySelector('dialog')).toBeNull()
    expect(host.textContent).toContain('Choose Record only or Reorder.')
  })

  it('approves Record only with the email in the same thread ticked, after a preview with the note', async () => {
    const { data, last } = await render({ pending: [request()] })
    await act(async () => radio('Record only').click())
    const tick = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(tick.checked).toBe(true)
    expect(tick.closest('label')!.textContent).toBe('Email the revised drawing to Apex (PO-26-00012) in the same thread')
    await click(button('Review and approve…'))
    expect(dialog().textContent).toContain('Drawing replaced. PO-26-00012 stays as it is.')
    expect(dialog().querySelector('iframe')!.getAttribute('srcdoc')).toContain('Revised drawing')
    await write('Please stop the old one')
    await flush(420)
    const decisions = [{ orderCode: '5069', partRevision: 4, outcome: 'record', emailVendors: true, note: 'Please stop the old one' }]
    expect(last('/preview')).toEqual({ decisions })
    data.current = { ...data.current, pending: [] }
    await submit()
    expect(last('/approve')).toEqual({ decisions })
    expect(said()).toContain('Rev 1 of 5069-001-001 approved. 1 vendor email sent.')
    expect(host.textContent).toContain('No revisions waiting')
  })

  it('takes a different choice per order and says when an email failed', async () => {
    const orders = [order(), order({ orderCode: '5069-2', label: '5069 · #2', stage: 'Received', partRevision: 7, openWith: [], detail: '4 pcs · Apex · PO-26-00013' }), order({ orderCode: '5069-3', label: '5069 · #3', stage: undefined, choice: false, openWith: [], detail: 'Nothing sent or made yet' })]
    const { last } = await render({ pending: [request({ orders })] }, { approve: () => reply({ id: 'r1', status: 'Approved', emails: [{ dispatchId: 'e1', status: 'failed', error: 'Mailbox full' }] }) })
    const rows = [...host.querySelectorAll('ul[aria-label="Open orders"] > li')]
    await act(async () => radio('Record only', rows[0]).click())
    await act(async () => rows[0].querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    await act(async () => radio('Reorder', rows[1]).click())
    expect(rows[2].querySelector('input')).toBeNull()
    expect(rows[2].textContent).toContain('Takes the new drawing')
    await click(button('Review and approve…'))
    await submit()
    expect(last('/approve')).toEqual({ decisions: [{ orderCode: '5069', partRevision: 4, outcome: 'record', emailVendors: false }, { orderCode: '5069-2', partRevision: 7, outcome: 'reorder', emailVendors: true }] })
    expect(said()).toContain('1 email did not go out')
  })

  it('disables Reorder with its reason once the assembly is being built', async () => {
    await render({ pending: [request({ orders: [order({ stage: 'Received', openWith: [], reorderBlocked: 'Its assembly is already being built, so the pieces are fitted.' })] })] })
    expect(radio('Reorder').disabled).toBe(true)
    expect(radio('Reorder').closest('label')!.textContent).toContain('already being built')
    expect(radio('Record only').disabled).toBe(false)
  })

  it('warns when the vendor keeps an old STEP and the request has no new one', async () => {
    await render({ pending: [request({ current: { drawing: file('PDF', 'old.pdf'), step: file('STEP', 'old.stp') }, orders: [order({ cadMissing: ['STEP'] })] })] })
    expect(host.textContent).toContain('No new STEP')
    await act(async () => radio('Record only').click())
    expect(host.textContent).toContain('The vendor has the old STEP and this request has no new one.')
  })

  it('asks for a reason to reject, and only rejects a request whose drawing changed meanwhile', async () => {
    const { last } = await render({ pending: [request({ blocked: 'The drawing changed after this request. Reject it and ask the Designer for a new one.' })] })
    expect(button('Review and approve…')).toBeUndefined()
    await click(button('Reject…'))
    await submit()
    expect(last('/reject')).toBeUndefined()
    expect(dialog().textContent).toContain('Reason is required.')
    await write('Use the older hole position')
    await submit()
    expect(last('/reject')).toEqual({ reason: 'Use the older hole position' })
    expect(said()).toContain('rejected. The Designer has been notified.')
  })

  it('keeps the review open with the server message when the orders changed', async () => {
    await render({ pending: [request()] }, { approve: () => reply({ error: 'The orders of 5069-001-001 changed after you opened this request. Refresh and review it again.' }, 409) })
    await act(async () => radio('Reorder').click())
    await click(button('Review and approve…'))
    await submit()
    expect(dialog().textContent).toContain('changed after you opened this request')
  })

  it('opens the request from its notification, and lists decided ones with their emails', async () => {
    const decided = request({ id: 'r9', partNo: '5069-001-009', status: 'Approved', decidedAt: at, decidedBy: 'Meera Iyer', orders: undefined, outcomes: [{ orderCode: '5069', stage: 'PO sent', outcome: 'reorder', emails: [{ dispatchId: 'e1', kind: 'CANCEL', vendorName: 'Apex' }] }] })
    const { posted } = await render({ pending: [request(), request({ id: 'r2', partNo: '5069-001-002' })], decided: [decided], emails: { e1: { status: 'failed', error: 'Mailbox full' } } }, { path: '/director/revisions?request=r2' })
    expect(host.querySelector('#revision-r2 button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('#revision-r1 button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('false')
    await click([...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')][1])
    expect(host.textContent).toContain('Mailbox full')
    await click(button('Retry'))
    expect(posted.at(-1)!.url).toBe('/api/cancellations/dispatches/e1/retry')
    expect(said()).toContain('Apex was emailed.')
  })

  it('names what each choice does at every stage', () => {
    const at = (stage: RevisionOrder['stage'], outcome: 'record' | 'reorder') => effectOf(order({ stage }), outcome)
    expect(at('RFQ sent', 'record')).toBe('Drawing replaced. The RFQ stays open.')
    expect(at('PO sent', 'reorder')).toBe('PO-26-00012 cancelled. 4 pcs back to PPC for routing.')
    expect(at('Received', 'reorder')).toBe('The pieces become obsolete. 4 pcs back to PPC for routing.')
    expect(at('In machining', 'reorder')).toContain('Machine work stops')
  })
})
