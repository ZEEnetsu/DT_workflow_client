import { describe, expect, it } from 'vitest'
import { mailStatusText, testModeText } from './api'

describe('mail status text', () => {
  it('names the account that actually sends', () => {
    expect(mailStatusText({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com', fromAddress: 'gmdensotech@gmail.com' })).toContain('Sending as gmdensotech@gmail.com')
    expect(testModeText({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com' })).toBeNull()
  })

  it('warns clearly while the test redirect is on', () => {
    const status = { state: 'ready' as const, mode: 'google' as const, account: 'it.densotech@gmail.com', redirectTo: 'it.densotech@gmail.com' }
    expect(testModeText(status)).toBe('Test mode: every email goes to it.densotech@gmail.com')
    expect(mailStatusText(status)).toContain('not to vendors')
    expect(testModeText({ state: 'ready', mode: 'simulated', redirectTo: 'x@y.test' })).toBeNull()
  })
})
