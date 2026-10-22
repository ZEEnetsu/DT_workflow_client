import { describe, expect, it } from 'vitest'
import { deliveryNote, MAIL_FORBIDDEN_REASON, mailNotice, sendBlocker, testModeText } from './api'

describe('mail status text', () => {
  it('stays quiet while sending normally and flags every other mode', () => {
    expect(mailNotice({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com', fromAddress: 'gmdensotech@gmail.com' })).toBeNull()
    expect(testModeText({ state: 'ready', mode: 'google', account: 'gmdensotech@gmail.com' })).toBeNull()
    expect(mailNotice({ state: 'ready', mode: 'preview' })).toEqual({ tone: 'amber', text: 'Preview mode: emails are not delivered' })
    expect(mailNotice({ state: 'ready', mode: 'simulated' })?.tone).toBe('amber')
    expect(mailNotice({ state: 'offline' })?.tone).toBe('red')
    expect(mailNotice({ state: 'loading' })).toBeNull()
  })

  it("says the account can't send mail when the server refuses the status, never that it is offline", () => {
    expect(mailNotice({ state: 'forbidden' })).toEqual({ tone: 'amber', text: "You can't send mail" })
    expect(sendBlocker({ state: 'forbidden' }, [false, ''])).toBe(MAIL_FORBIDDEN_REASON)
    expect(sendBlocker({ state: 'forbidden' })).not.toMatch(/offline/i)
  })

  it('names preview, simulated and test sends in the message after a send', () => {
    expect(deliveryNote({ mode: 'google' })).toBe('')
    expect(deliveryNote({ mode: 'simulated' })).toBe(' (simulated: no email left the server)')
    expect(deliveryNote({ mode: 'preview' })).toBe(' (preview: saved in server/outbox, not delivered)')
    expect(deliveryNote({ mode: 'google', redirectedTo: 'it@densotech.test' })).toBe(' (test: delivered to it@densotech.test, not the vendors)')
  })

  it('warns clearly while the test redirect is on', () => {
    const status = { state: 'ready' as const, mode: 'google' as const, account: 'it.densotech@gmail.com', redirectTo: 'it.densotech@gmail.com' }
    expect(testModeText(status)).toBe('Test mode: every email goes to it.densotech@gmail.com')
    expect(mailNotice(status)?.text).toBe('Test mode: every email goes to it.densotech@gmail.com')
    expect(testModeText({ state: 'ready', mode: 'simulated', redirectTo: 'x@y.test' })).toBeNull()
  })
})
