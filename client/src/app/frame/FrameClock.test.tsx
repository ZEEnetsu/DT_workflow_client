import { expect, it } from 'vitest'
import { clockParts } from './FrameClock'

it('reads the time and date in India time, whatever the device zone', () => {
  expect(clockParts(new Date('2026-12-22T06:35:10Z'))).toEqual({ hour: '12', minute: '05', period: 'pm', date: 'Tue 22 Dec' })
  expect(clockParts(new Date('2026-12-22T20:01:00Z'))).toEqual({ hour: '1', minute: '31', period: 'am', date: 'Wed 23 Dec' })
})
