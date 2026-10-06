import { describe, expect, it } from 'vitest'
import { emailPartIds } from './mail'

describe('email history compatibility', () => {
  it('reads legacy part IDs and grouped part IDs without duplicate message records', () => {
    expect(emailPartIds({ partId: 'old-part' })).toEqual(['old-part'])
    expect(emailPartIds({ partIds: ['one', 'two'] })).toEqual(['one', 'two'])
    expect(emailPartIds({})).toEqual([])
  })
})
