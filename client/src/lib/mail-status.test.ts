import { describe, expect, it } from 'vitest'
import { mailNotice, testModeText } from './api'

describe('mail status text', () => {
  it('stays quiet while sending normally and flags every other mode', () => {
    expect(mailNotice({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com', fromAddress: 'gmdensotech@gmail.com' })).toBeNull()
    expect(testModeText({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com' })).toBeNull()
    expect(mailNotice({ state: 'ready', mode: 'preview' })).toEqual({ tone: 'amber', text: 'Preview mode: emails are not delivered' })
    expect(mailNotice({ state: 'ready', mode: 'simulated' })?.tone).toBe('amber')
    expect(mailNotice({ state: 'offline' })?.tone).toBe('red')
    expect(mailNotice({ state: 'loading' })).toBeNull()
  })

  it('warns clearly while the test redirect is on', () => {
    const status = { state: 'ready' as const, mode: 'google' as const, account: 'it.densotech@gmail.com', redirectTo: 'it.densotech@gmail.com' }
    expect(testModeText(status)).toBe('Test mode: every email goes to it.densotech@gmail.com')
    expect(mailNotice(status)?.text).toBe('Test mode: every email goes to it.densotech@gmail.com')
    expect(testModeText({ state: 'ready', mode: 'simulated', redirectTo: 'x@y.test' })).toBeNull()
  })
})
