// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DemoProvider, pushNotice, useDemo, useNotify } from './store'
import { AuthProvider, type Profile } from './auth'
import { createSeedState } from '../data/demo'
import { messageKey } from '../shared/components/message-storage'

const profile: Profile = { user: { id: 'n1', loginId: 'ppc', displayName: 'PPC user', roles: ['ppc'] }, permissions: ['parts:read'], workspaces: [{ key: 'ppc', label: 'PPC', path: '/ppc' }], comingSoon: [] }
let host: HTMLDivElement, root: Root
let context: ReturnType<typeof useDemo>
function Probe() { context = useDemo(); return null }

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  sessionStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

const render = () => act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={profile}><DemoProvider initialState={createSeedState()} initialReady><Probe /></DemoProvider></AuthProvider></MemoryRouter>))
const texts = () => context.notices.map((item) => item.text)

it('keeps the newest three messages, oldest first, and moves a repeated one to the end instead of showing it twice', () => {
  let list = pushNotice([], { kind: 'success', text: 'A' })
  list = pushNotice(list, { kind: 'error', text: 'B' })
  list = pushNotice(list, { kind: 'success', text: 'C' })
  list = pushNotice(list, { kind: 'success', text: 'A' })
  expect(list.map((item) => item.text)).toEqual(['B', 'C', 'A'])
  list = pushNotice(list, { kind: 'success', text: 'D' })
  expect(list.map((item) => item.text)).toEqual(['C', 'A', 'D'])
  // The same words as good news and as a problem are two messages.
  list = pushNotice(list, { kind: 'error', text: 'D' })
  expect(list.map((item) => `${item.kind}:${item.text}`)).toEqual(['success:A', 'success:D', 'error:D'])
  expect(new Set(list.map((item) => item.id)).size).toBe(3)
})

it('stacks notices from the store, closes one by its id or the newest without one, and keeps them in the tab', async () => {
  await render()
  await act(async () => { context.notify('error', 'Vendor needs an email.'); context.notify('success', '1 part saved.') })
  expect(texts()).toEqual(['Vendor needs an email.', '1 part saved.'])
  expect(context.notice).toMatchObject({ kind: 'success', text: '1 part saved.' })
  expect(JSON.parse(sessionStorage.getItem(messageKey('n1', 'global-toast'))!)).toEqual([{ text: 'Vendor needs an email.', kind: 'error' }, { text: '1 part saved.', kind: 'success' }])

  await act(async () => context.dismissNotice(context.notices[0].id))
  expect(texts()).toEqual(['1 part saved.'])
  await act(async () => context.dismissNotice())
  expect(context.notices).toEqual([])
  expect(context.notice).toBeNull()
  expect(sessionStorage.getItem(messageKey('n1', 'global-toast'))).toBeNull()
})

it('reads messages kept in the tab back after a reload, also the older single-message shape', async () => {
  sessionStorage.setItem(messageKey('n1', 'global-toast'), JSON.stringify({ text: 'Saved before reload.', kind: 'success' }))
  await render()
  expect(texts()).toEqual(['Saved before reload.'])
  await act(async () => root.unmount())
  root = createRoot(host)
  sessionStorage.setItem(messageKey('n1', 'global-toast'), JSON.stringify([{ text: 'One', kind: 'error' }, { text: 'Two', kind: 'success' }]))
  await render()
  expect(texts()).toEqual(['One', 'Two'])
})

it('lets a page outside the store call notify without failing', async () => {
  let notify: ReturnType<typeof useNotify> | undefined
  function Alone() { notify = useNotify(); return null }
  await act(async () => root.render(<Alone />))
  expect(() => notify!('success', 'Nothing to show it')).not.toThrow()
})
