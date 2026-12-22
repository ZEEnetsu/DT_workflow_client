// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pageNumbers } from '../components/Pagination'
import { createLoadedAt } from '../hooks/loaded-at'
import { Button } from './Button'
import { SheetPage } from './SheetPage'
import { GroupRow, SheetState, SheetTable, useFolds } from './SheetTable'
import { SortHead } from '../sheet/sort'
import { statusSignal } from './signals'

let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })
const render = (node: React.ReactNode) => act(async () => root.render(node))
const press = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click() })
const button = (text: string) => [...host.querySelectorAll('button')].find((node) => node.textContent === text)

function Folding({ all = false }: { all?: boolean }) {
  const folds = useFolds(all)
  return <SheetTable><tbody>{['a', 'b'].flatMap((key) => [
    <GroupRow key={key} columns={2} name={`Group ${key}`} note="2 parts" open={folds.isOpen(key)} onToggle={() => folds.toggle(key)} />,
    ...(folds.isOpen(key) ? [1, 2] : []).map((part) => <tr key={`${key}${part}`}><td>{key}{part}</td><td /></tr>),
  ])}</tbody></SheetTable>
}

it('folds one group and leaves the others, and shows every row for the Excel file', async () => {
  const rows = () => [...host.querySelectorAll('tbody tr:not(.ui-group-row)')].map((row) => row.textContent)
  await render(<Folding />)
  const first = () => host.querySelector('.ui-group-row button')!
  expect(first().getAttribute('aria-expanded')).toBe('true')
  await press(first())
  expect(first().getAttribute('aria-expanded')).toBe('false')
  expect(rows()).toEqual(['b1', 'b2'])
  await render(<Folding all />)
  expect(rows()).toEqual(['a1', 'a2', 'b1', 'b2'])
  await render(<Folding />)
  expect(rows()).toEqual(['b1', 'b2'])
})

it('puts what can be done with ticked rows in the place of the tabs', async () => {
  const clear = vi.fn()
  function Page() {
    const [count, setCount] = useState(0)
    return <SheetPage title="Purchase orders" tabs={<nav>Tabs</nav>} search={{ value: '', onChange: () => {}, placeholder: 'Search parts' }}
      picked={{ count, actions: <Button>Send POs</Button>, onClear: () => { clear(); setCount(0) } }}><button onClick={() => setCount(3)}>Tick</button></SheetPage>
  }
  await render(<Page />)
  expect(host.querySelector('h1')!.textContent).toBe('Purchase orders')
  await press(button('Tick'))
  expect(host.querySelector('nav')).toBeNull()
  expect(host.querySelector('[aria-label="Chosen rows"]')!.textContent).toBe('3 selectedSend POsClear selection')
  expect(host.querySelector('input')).not.toBeNull()
  await press(button('Clear selection'))
  expect(clear).toHaveBeenCalledOnce()
  expect(host.querySelector('nav')).not.toBeNull()
})

it('says when the page was loaded, and changes only that', async () => {
  const loaded = createLoadedAt()
  const drawn = vi.fn()
  const Rows = () => { drawn(); return <p>Rows</p> }
  await render(<SheetPage title="Devices" line="Device lock: Watch" loadedAt={loaded}><Rows /></SheetPage>)
  expect(host.querySelector('.fr-up')).toBeNull()
  vi.useFakeTimers({ now: new Date(2026, 11, 21, 10, 42), toFake: ['Date'] })
  await act(async () => loaded.touch())
  vi.useRealTimers()
  expect(host.querySelector('.fr-up')!.textContent).toBe('Updated 10:42 AM')
  expect(drawn).toHaveBeenCalledOnce()
})

it('says why a sheet is empty and offers the way out', async () => {
  const again = vi.fn(), all = vi.fn()
  await render(<SheetState noun="parts" title="No parts yet" error="The server did not answer." onRetry={again} />)
  expect(host.textContent).toContain('The server did not answer.')
  await press(button('Try again'))
  await render(<SheetState noun="parts" title="No parts yet" filtered onShowAll={all} />)
  expect(host.textContent).toContain('No parts match')
  await press(button('Show all parts'))
  expect([again, all].map((fn) => fn.mock.calls.length)).toEqual([1, 1])
  await render(<SheetState noun="parts" title="No parts yet" />)
  expect(host.textContent).toBe('No parts yet')
})

it('keeps the rework sign for rework and re-orders', () => {
  for (const word of ['RFQ sent', 'Winner locked', 'Vendor chosen', 'Awaiting routing', 'Assigned', 'Awaiting PPC']) expect(statusSignal(word, 'purple'), word).not.toBe('rework')
  expect([statusSignal('Rework · At vendor', 'purple'), statusSignal('Re-order · Delayed', 'red')]).toEqual(['rework', 'rework'])
})

it('shows all pages of a short list, and the ends and the neighbours of a long one', () => {
  expect(pageNumbers(1, 3)).toEqual([1, 2, 3])
  expect(pageNumbers(1, 12)).toEqual([1, 2, 3, 4, 'gap', 12])
  expect(pageNumbers(6, 12)).toEqual([1, 'gap', 5, 6, 7, 'gap', 12])
  expect(pageNumbers(12, 12)).toEqual([1, 'gap', 9, 10, 11, 12])
})

/** Column widths come from CSS; here every heading says its width. */
function widths(table: HTMLTableElement, px: Record<string, number>) {
  for (const head of table.tHead!.rows[0].cells) Object.defineProperty(head, 'offsetWidth', { configurable: true, get: () => px[head.dataset.w ?? ''] ?? 0 })
}

it('is as wide as its columns, the fill column at 200px, and a fixed width still wins', async () => {
  const sheet = (width?: number) => <SheetTable width={width}><thead><tr><th data-w="part">Part</th><th data-w="num">Qty</th><th data-w="fill">Assembly</th></tr></thead><tbody /></SheetTable>
  await render(sheet())
  widths(host.querySelector('table')!, { part: 216, num: 104 })
  // Every render measures again, e.g. when a tab changes the columns.
  await render(sheet())
  expect(host.querySelector('table')!.style.minWidth).toBe('520px')
  await render(sheet(900))
  expect(host.querySelector('table')!.style.minWidth).toBe('900px')
})

it('puts a number heading on the right, with its width kind', async () => {
  const sort = { by: null, cycle: () => {}, set: () => {} }
  await render(<SheetTable><thead><tr>
    <SortHead sort={sort} name="qty" label="Qty" w="num" onSelectColumn={() => {}} />
    <SortHead sort={sort} name="name" label="Assembly" w="fill" />
  </tr></thead><tbody /></SheetTable>)
  const [qty, name] = host.querySelectorAll('th')
  expect(qty.dataset.w).toBe('num')
  expect(qty.classList.contains('ui-num')).toBe(true)
  expect(name.dataset.w).toBe('fill')
  expect(name.classList.contains('ui-num')).toBe(false)
})

it('shows the whole text of a cut-off cell in a hint while the pointer is on it', async () => {
  await render(<SheetTable><thead><tr><th data-w="fill">Assembly</th></tr></thead><tbody><tr><td>Main frame of the press</td></tr></tbody></SheetTable>)
  const cell = host.querySelector('td')!
  Object.defineProperty(cell, 'scrollWidth', { configurable: true, value: 300 })
  Object.defineProperty(cell, 'clientWidth', { configurable: true, value: 120 })
  Object.defineProperty(cell, 'innerText', { configurable: true, value: 'Main frame of the press' })
  await act(async () => { cell.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
  expect(cell.title).toBe('Main frame of the press')
  await act(async () => { cell.dispatchEvent(new MouseEvent('mouseleave')) })
  expect(cell.hasAttribute('title')).toBe(false)
})
