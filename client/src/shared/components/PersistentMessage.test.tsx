// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PersistentMessage } from './PersistentMessage'
import { clearMessagesForUser, messageKey } from './message-storage'

let root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  sessionStorage.clear()
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
})
afterEach(() => act(() => root.unmount()))

it('keeps a standalone warning through refresh until dismissed, then accepts a new warning', async () => {
  await act(async () => root.render(<PersistentMessage scope="test-warning" text="Check the order" kind="warning" />))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('Check the order')
  await act(async () => root.unmount())
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
  await act(async () => root.render(<PersistentMessage scope="test-warning" text="" kind="warning" />))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('Check the order')
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Dismiss message"]')!.click())
  expect(document.querySelector('[role="alert"]')).toBeNull()
  await act(async () => root.render(<PersistentMessage scope="test-warning" text="Check the order" kind="warning" />))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('Check the order')
})

it('keeps messages separate by scope and account', async () => {
  await act(async () => root.render(<PersistentMessage scope="first-order" text="Old order warning" />))
  await act(async () => root.render(<PersistentMessage scope="second-order" text="Old order warning" />))
  expect(document.querySelector('[role="alert"]')).toBeNull()
  await act(async () => root.render(<PersistentMessage scope="second-order" text="New order warning" />))
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('New order warning')
  sessionStorage.setItem(messageKey('user-a', 'notice'), 'A')
  sessionStorage.setItem(messageKey('user-b', 'notice'), 'B')
  clearMessagesForUser('user-a')
  expect(sessionStorage.getItem(messageKey('user-a', 'notice'))).toBeNull()
  expect(sessionStorage.getItem(messageKey('user-b', 'notice'))).toBe('B')
})
