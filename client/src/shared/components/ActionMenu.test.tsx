// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ActionMenu } from './ActionMenu'

let root: Root, host: HTMLDivElement
const chosen: string[] = []
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  chosen.length = 0
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })
const render = () => act(async () => root.render(<div><button type="button">Before</button><ActionMenu label="Actions for Asha" items={[
  { label: 'View details', onSelect: () => chosen.push('view') },
  { label: 'Edit', onSelect: () => chosen.push('edit') },
  { label: 'Make active', disabled: true, onSelect: () => chosen.push('active') },
  { label: 'Delete', danger: true, onSelect: () => chosen.push('delete') },
]} /></div>))
const trigger = () => host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!
const menu = () => document.querySelector<HTMLElement>('[role="menu"]')
const key = (target: Element, name: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })) })

it('opens from one icon button and moves through the enabled items with the arrow keys, Home and End', async () => {
  await render()
  expect(trigger().getAttribute('aria-label')).toBe('Actions for Asha')
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
  expect(menu()).toBeNull()
  await act(async () => trigger().click())
  expect(trigger().getAttribute('aria-expanded')).toBe('true')
  expect(menu()?.parentElement).toBe(document.body)
  expect([...menu()!.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(['View details', 'Edit', 'Make active', 'Delete'])
  expect(menu()!.querySelector('[role="separator"]')).not.toBeNull()
  expect(document.activeElement?.textContent).toBe('View details')
  await key(menu()!, 'ArrowDown')
  expect(document.activeElement?.textContent).toBe('Edit')
  // The disabled item is skipped.
  await key(menu()!, 'ArrowDown')
  expect(document.activeElement?.textContent).toBe('Delete')
  await key(menu()!, 'ArrowDown')
  expect(document.activeElement?.textContent).toBe('View details')
  await key(menu()!, 'End')
  expect(document.activeElement?.textContent).toBe('Delete')
  await key(menu()!, 'Home')
  expect(document.activeElement?.textContent).toBe('View details')
  await key(menu()!, 'Escape')
  expect(menu()).toBeNull()
  expect(document.activeElement).toBe(trigger())
  expect(chosen).toEqual([])
})

it('chooses an item, closes on a click outside, and opens on the last item with ArrowUp', async () => {
  await render()
  await key(trigger(), 'ArrowUp')
  expect(document.activeElement?.textContent).toBe('Delete')
  await act(async () => (document.activeElement as HTMLButtonElement).click())
  expect(chosen).toEqual(['delete'])
  expect(menu()).toBeNull()
  await act(async () => trigger().click())
  await act(async () => host.querySelector('button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  expect(menu()).toBeNull()
  await act(async () => trigger().click())
  await act(async () => { window.dispatchEvent(new Event('resize')) })
  expect(menu()).toBeNull()
  vi.restoreAllMocks()
})
