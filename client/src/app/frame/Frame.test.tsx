// @vitest-environment jsdom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusLine, useUnsaved } from '../../shared/frame/page-frame'
import { useOnChange } from '../../shared/hooks/useOnChange'
import { SidePanel, useSideButton } from '../../shared/ui/SidePanel'
import { FindWindow, findIn, type FindGroup } from './Find'
import { Frame } from './Frame'
import { menuFor, pageOf, type MenuCounts } from './menu'
import { useTabs, type StoredDrafts } from './useFrame'

vi.mock('../../features/notifications/NotificationBell', () => ({ NotificationBell: () => null }))
vi.mock('../../features/auth/AccountMenu', () => ({ AccountMenu: () => null }))

const counts: MenuCounts = { plan: 2, operations: 0, quotations: 1, orders: 1, receiving: 2, machining: 3, returns: 0, drawings: 0, revisions: 0, devices: 0 }
// Eight pages at most, so the folded menu shows one icon per page (the registers would fold it into headings).
const menu = menuFor((permission) => permission === 'parts.planning:write', false)
  .map((group) => ({ ...group, pages: group.pages.filter((page) => !page.to.endsWith('-register')) }))
const timers = vi.fn()

function Page({ name }: { name: string }) {
  const { search, state } = useLocation()
  const [text, setText] = useState('')
  const [order, setOrder] = useState('A')
  const [part, setPart] = useState(false)
  useSideButton('part details', name === 'Production planning' ? () => setPart(true) : undefined)
  useUnsaved(text !== '', () => setText(''))
  useOnChange([order], () => setText(''))
  useEffect(() => { timers(`${name} on`); return () => { timers(`${name} off`) } }, [name])
  return <section data-page={name}><h1>{name}{search}{typeof state === 'string' ? state : ''}</h1>
    <input aria-label={`${name} note`} value={text} onChange={(event) => setText(event.target.value)} />
    <button onClick={() => setOrder('B')}>Other order</button>
    <StatusLine>{name} rows</StatusLine>
    {part && <SidePanel label="Part" onClose={() => setPart(false)}><p>Guide plate</p></SidePanel>}
  </section>
}

const opened = vi.fn()
const findGroups = (open: (page: string) => void): FindGroup[] => [
  { label: 'Pages', brief: true, items: menu.flatMap((group) => group.pages.map((item) => ({ key: item.to, label: item.label, line: group.label, icon: item.icon, go: () => open(item.to) }))) },
  { label: 'Orders', atFirst: 1, items: ['5069 Bolt press', '5070 Feeder'].map((label) => ({ key: label, label, line: 'Order #1', icon: menu[0].icon, go: () => opened(label) })) },
]

function Harness({ stored = () => undefined }: { stored?: StoredDrafts }) {
  const pages = [...menu.flatMap((group) => group.pages), { to: '/batches', label: 'All batches', icon: menu[0].icon, passing: true }]
  const tabs = useTabs(pages, 'u1.ppc', '/ppc', stored)
  return <Frame menu={menu} counts={counts} home="/ppc" theme="light" onTheme={() => {}} order="A" find={(close) => <FindWindow groups={findGroups(tabs.open)} onClose={close} />} tabs={{ ...tabs, label: (page) => pageOf(pages, page)! }} outside={<p>Access denied</p>}>
    {(location) => <Routes location={location}>{pages.map((page) => <Route key={page.to} path={page.to} element={<Page name={page.label} />} />)}</Routes>}
  </Frame>
}

let host: HTMLDivElement, root: Root
const render = async (path = '/ppc', stored?: StoredDrafts) => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Harness stored={stored} /></MemoryRouter>))
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear(); sessionStorage.clear(); timers.mockClear(); opened.mockClear()
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false }
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

const tabs = () => [...host.querySelectorAll('.fr-tab > button:first-child')].map((node) => node.textContent)
const front = () => host.querySelector('.fr-tab [aria-current="page"]')?.textContent
const press = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click() })
const open = (href: string) => press(host.querySelector(`.fr-rail a[href="${href}"]`))
const button = (text: string) => [...document.querySelectorAll('button')].find((node) => node.textContent === text || node.getAttribute('aria-label') === text)
const type = (label: string, value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const note = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)?.value

describe('open pages', () => {
  it('opens a menu entry once and brings it back as it was left, with its timers stopped in between', async () => {
    await render()
    expect(tabs()).toEqual(['Production planning'])
    // The only page can't be closed.
    expect(button('Close Production planning')).toBeUndefined()
    await type('Production planning note', 'half a sentence')
    await open('/ppc/orders')
    expect(tabs()).toEqual(['Production planning', 'Purchase orders'])
    expect(front()).toBe('Purchase orders')
    expect(timers.mock.calls.flat()).toContain('Production planning off')
    await open('/ppc')
    expect(tabs()).toHaveLength(2)
    expect(note('Production planning note')).toBe('half a sentence')
    expect(timers.mock.calls.flat().at(-1)).toBe('Production planning on')
  })

  it('asks before it closes a page with entries that are not saved', async () => {
    await render()
    await open('/ppc/orders')
    await type('Purchase orders note', 'x')
    expect(host.querySelector('.fr-tab[data-on] [aria-label="Changes not saved"]')).not.toBeNull()
    await press(button('Close Purchase orders'))
    expect(document.querySelector('dialog')!.textContent).toContain('Close Purchase orders without saving?')
    await press(button('Keep it open'))
    expect(tabs()).toEqual(['Production planning', 'Purchase orders'])
    expect(note('Purchase orders note')).toBe('x')
    await press(button('Close Purchase orders'))
    await press(button('Discard and close'))
    expect(tabs()).toEqual(['Production planning'])
    expect(front()).toBe('Production planning')
    // Without entries it closes at once.
    await open('/ppc/orders')
    expect(note('Purchase orders note')).toBe('')
    await press(button('Close Purchase orders'))
    expect(document.querySelector('dialog')).toBeNull()
    expect(tabs()).toEqual(['Production planning'])
  })

  it('warns before the browser tab closes while a page in the background has entries', async () => {
    await render()
    const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
    expect(leave()).toBe(false)
    await type('Production planning note', 'x')
    await open('/ppc/orders')
    expect(leave()).toBe(true)
  })

  it('keeps sheet changes shared by two open pages until the last of them closes', async () => {
    const discard = vi.fn()
    await render('/ppc', (page) => ['/ppc', '/ppc/receiving'].includes(page) ? { id: 'PPC', discard } : undefined)
    await open('/ppc/receiving')
    await press(button('Close Vendor - Receiving'))
    expect(document.querySelector('dialog')).toBeNull()
    expect(discard).not.toHaveBeenCalled()
    await open('/ppc/orders')
    await press(button('Close Production planning'))
    await press(button('Discard and close'))
    expect(discard).toHaveBeenCalledTimes(1)
  })

  it('comes back after a reload, and loads a page only when it is used', async () => {
    await render('/ppc/orders?stage=sent')
    await open('/ppc/vendors')
    await act(async () => root.unmount())
    root = createRoot(host); timers.mockClear()
    await render('/ppc/vendors')
    expect(tabs()).toEqual(['Purchase orders', 'Vendors'])
    expect(front()).toBe('Vendors')
    expect(timers.mock.calls.flat()).not.toContain('Purchase orders on')
    await press(button('Purchase orders'))
    expect(host.querySelector('[data-page="Purchase orders"] h1')!.textContent).toBe('Purchase orders?stage=sent')
  })

  it('forgets saved pages the account may not open, and shows a closed address without a tab', async () => {
    sessionStorage.setItem('dt.tabs.v1.u1.ppc', JSON.stringify(['/director', '/ppc/vendors', 'https://evil.example', 7]))
    await render('/director')
    expect(tabs()).toEqual(['Vendors'])
    expect(front()).toBeUndefined()
    expect(host.textContent).toContain('Access denied')
  })

  it('drops "All batches" when it is left', async () => {
    await render('/batches')
    expect(tabs()).toEqual(['All batches'])
    await open('/ppc')
    expect(tabs()).toEqual(['Production planning'])
  })
})

describe('find', () => {
  const key = (name: string, more: KeyboardEventInit = {}) => act(async () => { (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })) })
  const found = () => [...document.querySelectorAll('[role="option"]')].map((node) => node.querySelector('.ui-opt-text > span')?.textContent)
  const write = (value: string) => act(async () => {
    const input = document.querySelector<HTMLInputElement>('.fr-find input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

  it('opens with Ctrl K, finds by any word and opens with Enter', async () => {
    await render()
    await key('k', { ctrlKey: true })
    expect(document.querySelector('.fr-find')?.getAttribute('aria-label')).toBe('Find')
    expect(found()).toContain('Operation planning')
    expect(found().filter((label) => label?.startsWith('50'))).toEqual(['5069 Bolt press'])
    await write('receive vendor')
    expect(found()).toEqual(['Vendor - Receiving'])
    await write('zzz')
    expect(document.querySelector('.fr-find [role="status"]')?.textContent).toBe('Nothing matches “zzz”.')
    await write('50')
    expect(found()).toEqual(['5069 Bolt press', '5070 Feeder'])
    expect(document.querySelector('[role="option"] mark')?.textContent).toBe('50')
    await key('ArrowDown')
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('5070')
    await key('Enter')
    expect(opened).toHaveBeenCalledWith('5070 Feeder')
    expect(document.querySelector('.fr-find')).toBeNull()
    await press(button('Find, Ctrl K'))
    await write('purchase')
    await key('Enter')
    expect(front()).toBe('Purchase orders')
  })

  it('waits while another window asks something', async () => {
    await render()
    await open('/ppc/orders')
    await type('Purchase orders note', 'x')
    await press(button('Close Purchase orders'))
    await key('k', { ctrlKey: true })
    expect(document.querySelector('.fr-find')).toBeNull()
  })

  it('puts names that start with the word first', () => {
    const item = (label: string) => ({ key: label, label, icon: menu[0].icon, go: () => {} })
    expect(findIn([{ label: 'Parts', items: [item('Base plate'), item('Plate holder')] }], 'plate')[0].items.map((hit) => hit.label)).toEqual(['Plate holder', 'Base plate'])
  })
})

describe('frame', () => {
  it('opens and closes the details on the right from the header, on pages that have some', async () => {
    await render()
    const toggle = button('Show part details')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await press(toggle)
    expect(host.querySelector('.fr-side')!.textContent).toBe('Guide plate')
    await press(button('Hide part details'))
    expect(host.querySelector('.fr-side')!.textContent).toBe('')
    await open('/ppc/orders')
    expect(button('Show part details')).toBeUndefined()
  })

  it('shows every page under its heading with what waits there, or the headings as icons', async () => {
    localStorage.setItem('dt.frame.menu', 'open')
    await render()
    const groups = () => [...host.querySelectorAll('.fr-rail [role="group"]')].map((node) => node.getAttribute('aria-label'))
    expect(groups()).toEqual(['Plan', 'Source', 'Receive', 'Directory'])
    expect(host.querySelector('.fr-rail a[href="/ppc/receiving"] .fr-nb')!.getAttribute('data-alert')).toBe('true')
    await press(button('Show only icons'))
    expect(groups()).toEqual([])
    expect(localStorage.getItem('dt.frame.menu')).toBe('icons')
  })

  it('puts a page’s status line at the bottom of its own tab', async () => {
    await render()
    expect(host.querySelector('footer')!.textContent).toBe('Production planning rows')
    await open('/ppc/orders')
    expect([...host.querySelectorAll('footer')].find((node) => node.textContent === 'Purchase orders rows')).toBeDefined()
  })
})

it('clears entries on a real change, not when a page comes back', async () => {
  await render()
  await type('Production planning note', 'x')
  await press(button('Other order'))
  expect(note('Production planning note')).toBe('')
})
