// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceState } from './device-identity'

const device = vi.hoisted(() => ({ hello: vi.fn<() => Promise<DeviceState>>(), request: vi.fn<(name: string, note: string) => Promise<DeviceState>>() }))
vi.mock('./device-identity', async (original) => ({
  ...(await original<typeof import('./device-identity')>()),
  deviceHello: device.hello,
  requestApproval: device.request,
  loginProof: async () => undefined,
}))

const { App } = await import('../../app/App')
const { AuthProvider } = await import('../../state/auth')
const { DemoProvider } = await import('../../state/store')
const { DeviceProvider } = await import('./DeviceContext')

let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  device.hello.mockReset(); device.request.mockReset()
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers() })

async function render() {
  await act(async () => root.render(<MemoryRouter initialEntries={['/login']}><DeviceProvider><AuthProvider initialProfile={null}><DemoProvider initialReady><App /></DemoProvider></AuthProvider></DeviceProvider></MemoryRouter>))
}
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('the device gate before sign-in', () => {
  it('replaces the login form with the request screen, shows the code, and opens the sign-in once approved', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    device.hello.mockResolvedValueOnce({ state: 'unknown', mode: 'enforce' })
    device.request.mockResolvedValue({ state: 'pending', mode: 'enforce', code: 'K7P-4QX', codeExpiresAt: '2026-11-01T09:00:00Z' })
    await render()
    expect(host.textContent).toContain("This device isn't approved")
    expect(host.querySelector('#login-password')).toBeNull()

    const [name, note] = [...host.querySelectorAll<HTMLInputElement>('form input')]
    await type(name!, 'Ravi Kumar')
    await type(note!, 'PPC desk 2')
    await act(async () => host.querySelector<HTMLButtonElement>('form button')!.click())
    expect(device.request).toHaveBeenCalledWith('Ravi Kumar', 'PPC desk 2')
    expect(host.textContent).toContain('Waiting for approval')
    expect(host.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Request code K 7 P - 4 Q X')

    device.hello.mockResolvedValue({ state: 'approved', mode: 'enforce' })
    await act(async () => { vi.advanceTimersByTime(10_000) })
    expect(host.querySelector('#login-password')).not.toBeNull()
  })

  it('tells a changed device to read its code out, and a revoked one to ask the Developer', async () => {
    device.hello.mockResolvedValueOnce({ state: 'changed', mode: 'enforce', code: 'ABC-123' })
    await render()
    expect(host.textContent).toContain('This device changed')
    expect(host.textContent).toContain('graphics card or processor')
    await act(async () => root.unmount())
    root = createRoot(host)
    device.hello.mockResolvedValueOnce({ state: 'revoked', mode: 'enforce' })
    await render()
    expect(host.textContent).toContain('This device was revoked')
    expect(host.querySelector('form')).toBeNull()
  })

  it('shows the normal sign-in while the lock only watches', async () => {
    device.hello.mockResolvedValueOnce({ state: 'unknown', mode: 'watch' })
    await render()
    expect(host.querySelector('#login-password')).not.toBeNull()
  })

  it('offers a retry when this browser cannot make a proof, and still lets the person reach the sign-in', async () => {
    device.hello.mockRejectedValueOnce(new Error('This browser can\'t hold a device key.'))
    await render()
    expect(host.textContent).toContain("Can't check this device")
    const proceed = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Continue to sign-in')!
    await act(async () => proceed.click())
    expect(host.querySelector('#login-password')).not.toBeNull()
  })
})
