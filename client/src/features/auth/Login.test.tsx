// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './Login'
import { AuthProvider } from '../../state/auth'

let host: HTMLDivElement, root: Root
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

async function render(fetcher = vi.fn()) {
  vi.stubGlobal('fetch', fetcher)
  await act(async () => root.render(<MemoryRouter><AuthProvider initialProfile={null}><LoginPage /></AuthProvider></MemoryRouter>))
  const password = host.querySelector<HTMLInputElement>('#login-password')!
  const toggle = () => host.querySelector<HTMLButtonElement>('[aria-controls="login-password"]')!
  return { password, toggle }
}
const type = async (input: HTMLInputElement, value: string) => {
  // React tracks the value it set last; the native setter makes the change visible to onChange.
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('sign-in form checks', () => {
  it('names an empty field under it, focuses it, sends nothing, and clears the note once typed in', async () => {
    const fetcher = vi.fn()
    const { password } = await render(fetcher)
    const id = host.querySelector<HTMLInputElement>('[autocomplete="username"]')!

    await act(async () => host.querySelector('form')!.requestSubmit())
    expect(fetcher).not.toHaveBeenCalled()
    expect(id.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(id.getAttribute('aria-describedby')!)!.textContent).toBe('Enter your Employee ID.')
    expect(password.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(password.getAttribute('aria-describedby')!)!.textContent).toBe('Enter your password.')
    expect(document.activeElement).toBe(id)
    // The note is not part of the field's name.
    expect(id.closest('label')!.textContent).toBe('Employee ID')

    await type(id, 'EMP-014')
    expect(id.hasAttribute('aria-invalid')).toBe(false)
    expect(host.textContent).not.toContain('Enter your Employee ID.')
    await act(async () => host.querySelector('form')!.requestSubmit())
    expect(fetcher).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(password)
  })

  it('says when Caps Lock is on while typing the password', async () => {
    const { password } = await render()
    const key = async (type: 'keydown' | 'keyup', capsLock: boolean) => act(async () => { password.dispatchEvent(new KeyboardEvent(type, { key: 'A', bubbles: true, modifierCapsLock: capsLock } as KeyboardEventInit)) })
    await key('keydown', true)
    expect(host.querySelector('#login-caps')!.textContent).toBe('Caps Lock is on.')
    expect(password.getAttribute('aria-describedby')).toBe('login-caps')
    await key('keyup', false)
    expect(host.querySelector('#login-caps')).toBeNull()
  })
})

describe('password visibility on sign-in', () => {
  it('starts hidden, shows and hides on request without submitting, and keeps the field named Password', async () => {
    const fetcher = vi.fn()
    const { password, toggle } = await render(fetcher)
    expect(password.type).toBe('password')
    expect(toggle().type).toBe('button')
    expect(toggle().getAttribute('aria-label')).toBe('Show password')
    expect(document.getElementById(password.getAttribute('aria-labelledby')!)!.textContent).toBe('Password')
    expect(password.getAttribute('spellcheck')).toBe('false')
    expect(password.getAttribute('autocapitalize')).toBe('none')

    await type(password, 'Secret-1')
    await act(async () => toggle().click())
    expect(password.type).toBe('text')
    expect(password.value).toBe('Secret-1')
    expect(toggle().getAttribute('aria-label')).toBe('Hide password')

    await act(async () => toggle().click())
    expect(password.type).toBe('password')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('hides the password again when the form is sent, and it stays hidden after a failed sign-in', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'Employee ID or password is incorrect.' }), { status: 401, headers: { 'Content-Type': 'application/json' } }))
    const { password, toggle } = await render(fetcher)
    // Staff sign in with their Employee ID.
    const id = host.querySelector<HTMLInputElement>('[autocomplete="username"]')!
    expect(id.closest('label')!.firstChild!.textContent).toBe('Employee ID')
    expect(id.placeholder).toBe('e.g. EMP-014')
    await type(id, 'ppc')
    await type(password, 'wrong')
    await act(async () => toggle().click())
    expect(password.type).toBe('text')

    await act(async () => host.querySelector('form')!.requestSubmit())
    expect(fetcher).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({ method: 'POST', body: JSON.stringify({ loginId: 'ppc', password: 'wrong' }) }))
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('Employee ID or password is incorrect.')
    expect(password.type).toBe('password')
    expect(toggle().getAttribute('aria-label')).toBe('Show password')
  })
})
