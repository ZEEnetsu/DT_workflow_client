// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

const prove = vi.hoisted(() => vi.fn(async () => ({ state: 'approved', mode: 'enforce' })))
vi.mock('./device-identity', async (original) => ({ ...(await original<typeof import('./device-identity')>()), proveDevice: prove }))
const { installDeviceRetry, SESSION_ENDED } = await import('./device-session')
const { browserName } = await import('./device-identity')

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const original = window.fetch
afterEach(() => { window.fetch = original; prove.mockClear() })

describe('device re-proof during a session', () => {
  it('proves the device once and repeats a request the server held back for it', async () => {
    const network = vi.fn().mockResolvedValueOnce(json(401, { code: 'device_proof_required' })).mockResolvedValueOnce(json(200, { ok: true }))
    window.fetch = network
    installDeviceRetry()
    const response = await fetch('/api/workspace', { headers: { 'X-Background': '1' } })
    expect(await response.json()).toEqual({ ok: true })
    expect(prove).toHaveBeenCalledTimes(1)
    expect(network.mock.calls.map(([url, init]) => [url, init?.headers])).toEqual([['/api/workspace', { 'X-Background': '1' }], ['/api/workspace', { 'X-Background': '1' }]])
  })

  it('passes every other answer through untouched, and never re-proves for the device routes themselves', async () => {
    const network = vi.fn().mockResolvedValueOnce(json(401, { code: 'unauthenticated' })).mockResolvedValueOnce(json(401, { code: 'device_proof_required' }))
    window.fetch = network
    installDeviceRetry()
    expect((await fetch('/api/auth/me')).status).toBe(401)
    expect((await fetch('/api/device/prove', { method: 'POST' })).status).toBe(401)
    expect(prove).not.toHaveBeenCalled()
    expect(network).toHaveBeenCalledTimes(2)
  })
})

describe('a session the server ended', () => {
  it('is announced for any API 401 except a wrong password at sign-in', async () => {
    const ended = vi.fn()
    window.addEventListener(SESSION_ENDED, ended)
    window.fetch = vi.fn(async () => json(401, { code: 'unauthenticated' }))
    installDeviceRetry()
    await fetch('/api/auth/login', { method: 'POST' })
    expect(ended).not.toHaveBeenCalled()
    await fetch('/api/workspace')
    await fetch('/api/device/prove', { method: 'POST' })
    expect(ended).toHaveBeenCalledTimes(2)
    window.removeEventListener(SESSION_ENDED, ended)
  })
})

describe('browser names for the Developer', () => {
  it('names Edge, Chrome, Firefox and Safari with their major version', () => {
    expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.3537.71')).toBe('Edge 141')
    expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36')).toBe('Chrome 141')
    expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox 133')
    expect(browserName('Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari 18')
  })
})
