import { describe, expect, it } from 'vitest'
import { requestId } from './request-id'

describe('batch request identities', () => {
  it('uses randomUUID when available', () => { expect(requestId({ getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: () => '00000000-0000-4000-8000-000000000001' })).toBe('00000000-0000-4000-8000-000000000001') })
  it('supports browsers without randomUUID using secure random bytes', () => { expect(requestId({ getRandomValues: crypto.getRandomValues.bind(crypto) })).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) })
  it('reports unsupported browser contexts clearly', () => { expect(() => requestId(undefined as unknown as Crypto)).not.toThrow(); expect(() => requestId(null as unknown as Crypto)).toThrow('secure request ID') })
})
