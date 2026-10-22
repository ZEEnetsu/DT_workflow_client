import { describe, expect, it } from 'vitest'
import { dayIssue, dueDayIssue, emailIssue, gstinIssue, lineIssue, moneyIssue, phoneIssue, reasonIssue } from './input-rules'

// The server's copy of this file is the same file (its test checks that); these cases pin the client build.
describe('input rules on the client', () => {
  it('runs the same checks as the server', () => {
    expect(lineIssue('Name', ' Apex ', { min: 1 })).toBeUndefined()
    expect(lineIssue('Name', 'Apex​')).toMatch(/hidden characters/)
    expect(reasonIssue('x')).toBeDefined()
    expect(emailIssue('buyer@apex')).toBeDefined()
    expect(phoneIssue('+91 98765 43210')).toBeUndefined()
    expect(gstinIssue('27AAPFU0939F1ZV')).toBeUndefined()
    expect(moneyIssue('12.345')).toBeDefined()
    expect(dueDayIssue('2026-10-21', 'Delivery date', new Date('2026-10-21T20:00:00Z'))).toBe('Delivery date cannot be in the past.')
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10']) expect(dayIssue(bad, 'Delivery date')).toBe('Delivery date must be a real date.')
  })
})
