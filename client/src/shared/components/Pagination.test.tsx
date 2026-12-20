// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ListHeader } from './ListHeader'
import { Pagination, usePagination } from './Pagination'

vi.mock('../../lib/storage', () => ({ saveBlob: vi.fn() }))
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
function TestSheet() {
  const [query, setQuery] = useState('')
  const items = Array.from({ length: 120 }, (_, index) => `Part ${String(index + 1).padStart(3, '0')}`).filter((item) => item.includes(query))
  const paging = usePagination(items, query)
  return <section><input aria-label="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
    <ListHeader title="Parts" download={{ name: 'Parts', prepareDownload: paging.prepareDownload, finishDownload: paging.finishDownload }} />
    <table><thead><tr><th>Part</th></tr></thead><tbody>{paging.rows.map((item) => <tr key={item}><td>{item}</td></tr>)}</tbody></table>
    <Pagination {...paging} noun="parts" />
  </section>
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.body.innerHTML = '<div id="test-root"></div>'
  root = createRoot(document.getElementById('test-root')!)
  fetchMock = vi.fn(async () => new Response('xlsx'))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

it('pages filtered rows and downloads every filtered row even when viewing page two', async () => {
  await act(async () => root.render(<TestSheet />))
  expect(document.querySelectorAll('tbody tr')).toHaveLength(50)
  await act(async () => (document.querySelector('[aria-label="Next page"]') as HTMLButtonElement).click())
  expect(document.querySelector('tbody')?.textContent).toContain('Part 051')
  expect(document.querySelector('tbody')?.textContent).not.toContain('Part 001')
  await act(async () => (document.querySelector('button[title^="Download"]') as HTMLButtonElement).click())
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).rows).toHaveLength(120)
  expect(document.querySelectorAll('tbody tr')).toHaveLength(50)
  await act(async () => {
    const input = document.querySelector('[aria-label="Search"]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, '120')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(document.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(document.querySelector('[aria-label="Sheet pages"]')?.textContent).toContain('1 to 1 of 1 part')
})
