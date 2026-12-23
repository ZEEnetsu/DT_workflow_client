// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'
import { clearMessagesForUser, messageKey } from './message-storage'

beforeEach(() => sessionStorage.clear())

it('clears the messages kept in this tab for one account only', () => {
  sessionStorage.setItem(messageKey('user-a', 'global-toast'), 'A')
  sessionStorage.setItem(messageKey('user-b', 'global-toast'), 'B')
  clearMessagesForUser('user-a')
  expect(sessionStorage.getItem(messageKey('user-a', 'global-toast'))).toBeNull()
  expect(sessionStorage.getItem(messageKey('user-b', 'global-toast'))).toBe('B')
})
