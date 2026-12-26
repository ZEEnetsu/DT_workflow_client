// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DirectButton } from './DirectButton'

let host: HTMLElement, root: Root
const render = (node: ReactNode) => act(async () => root.render(node))
const button = () => host.querySelector<HTMLButtonElement>('button.dx')!
const click = () => act(async () => button().click())

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.useFakeTimers()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

describe('DirectButton', () => {
  it('orders on a press with the lightning, the stars and a spark that clears itself', async () => {
    const onClick = vi.fn()
    await render(<DirectButton title="Order from one vendor without quotations" onClick={onClick} />)
    expect(button().textContent).toBe('Direct order')
    expect(button().querySelectorAll('.dx-sky i')).toHaveLength(15)
    expect(button().querySelector('.dx-ic svg path')).not.toBeNull()
    expect(button().getAttribute('aria-disabled')).toBeNull()
    await click()
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(button().querySelectorAll('.dx-burst i')).toHaveLength(10)
    expect(button().querySelector('.dx-wave')).not.toBeNull()
    expect(button().classList.contains('dx-hit')).toBe(true)
    await act(async () => { vi.advanceTimersByTime(700) })
    expect(button().querySelector('.dx-burst, .dx-wave')).toBeNull()
    expect(button().classList.contains('dx-hit')).toBe(false)
  })

  it('stays focusable when not allowed, keeps its reason and only shakes when pressed', async () => {
    const onClick = vi.fn()
    await render(<DirectButton look="soft" size="s" disabled title="Only parts without a winner can be ordered directly" onClick={onClick} />)
    expect(button().disabled).toBe(false)
    expect(button().getAttribute('aria-disabled')).toBe('true')
    expect(button().title).toBe('Only parts without a winner can be ordered directly')
    expect(button().className).toBe('dx s soft')
    await click()
    expect(onClick).not.toHaveBeenCalled()
    expect(button().classList.contains('dx-no')).toBe(true)
    expect(button().querySelector('.dx-burst')).toBeNull()
  })

  it('ignores a second press while it works and shows the charge line', async () => {
    const onClick = vi.fn()
    await render(<DirectButton busy onClick={onClick} />)
    expect(button().getAttribute('aria-busy')).toBe('true')
    expect(button().querySelector('.dx-bar')).not.toBeNull()
    await click()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('shows the count in a chip and names itself with it', async () => {
    await render(<DirectButton size="s" count={3} onClick={() => undefined} />)
    expect(button().querySelector('.cnt')!.textContent).toBe('3')
    expect(button().getAttribute('aria-label')).toBe('Direct order (3)')
  })

  it('keeps a row label given by the page', async () => {
    await render(<DirectButton aria-label="Direct order for 5069-002-002" count={1} onClick={() => undefined} />)
    expect(button().getAttribute('aria-label')).toBe('Direct order for 5069-002-002')
  })
})
