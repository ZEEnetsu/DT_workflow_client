// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PpcNav } from './ppc-nav'

const counts = { plan: 2, operations: 2, assign: 0, quotations: 1, orders: 1, receiving: 2, machining: 3, returns: 0 }
let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

const render = (pathname: string, collapsed = false) => act(async () => root.render(<MemoryRouter initialEntries={[pathname]}>
  <PpcNav flat open active counts={counts} has={() => true} onToggle={() => undefined} pathname={pathname} userId="u1" collapsed={collapsed} />
</MemoryRouter>))
const toggle = (stage: string) => host.querySelector<HTMLButtonElement>(`[aria-controls="ppc-stage-${stage}"]`)!
const items = (stage: string) => host.querySelector<HTMLElement>(`#ppc-stage-${stage}`)!

describe('PPC stage groups', () => {
  it('opens the current stage, folds the rest with their summed counts, and remembers what is opened by hand', async () => {
    await render('/ppc/receiving')
    expect(toggle('receive').getAttribute('aria-expanded')).toBe('true')
    expect(toggle('source').getAttribute('aria-expanded')).toBe('false')
    // Folded Source: 1 RFQ + 1 PO waiting; its links are out of reach until it opens.
    expect(toggle('source').querySelector('[aria-label="2 waiting"]')).not.toBeNull()
    expect(items('source').hasAttribute('inert')).toBe(true)
    // Delayed orders stay red even on the open stage's own link; folded, a stage with an alert turns its badge red.
    await act(async () => toggle('receive').click())
    expect(toggle('receive').querySelector('[aria-label="5 waiting"]')?.className).toContain('bg-[#d9445a]')

    await act(async () => toggle('source').click())
    expect(toggle('source').getAttribute('aria-expanded')).toBe('true')
    expect(items('source').hasAttribute('inert')).toBe(false)
    expect(JSON.parse(localStorage.getItem('dt.nav.ppc.v1.u1')!)).toMatchObject({ source: true, receive: false })

    // Back later on another page: Source stays open by hand, and the new page's stage opens too.
    await act(async () => root.unmount()); root = createRoot(host)
    await render('/ppc/vendors')
    expect(['plan', 'source', 'receive', 'directory'].map((stage) => toggle(stage).getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false', 'true'])
  })

  it('keeps every item in view while the sidebar is folded to icons', async () => {
    await render('/ppc', true)
    for (const stage of ['plan', 'source', 'receive', 'quality', 'directory']) expect(items(stage).hasAttribute('inert')).toBe(false)
  })
})
