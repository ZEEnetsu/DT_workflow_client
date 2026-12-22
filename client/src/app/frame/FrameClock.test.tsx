// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clockParts, FrameClock } from './FrameClock'

it('reads the time and date in India time, whatever the device zone', () => {
  expect(clockParts(new Date('2026-12-22T06:35:10Z'))).toEqual({ hour: '12', minute: '05', period: 'pm', date: 'Tue 22 Dec' })
  expect(clockParts(new Date('2026-12-22T20:01:00Z'))).toEqual({ hour: '1', minute: '31', period: 'am', date: 'Wed 23 Dec' })
})

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-22T07:48:40Z')) // 1:18:40 pm in India
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const digits = () => [...host.querySelectorAll('.fr-clock-d')].map((slot) => slot.textContent).join('')

it('shows one slim row with the date and a bar that starts where the minute already is', () => {
  act(() => root.render(<FrameClock full />))
  const clock = host.querySelector('time.fr-clock')!
  expect(clock.getAttribute('aria-label')).toBe('India time 1:18 pm, Tue 22 Dec')
  expect(digits()).toBe('1:18')
  expect(host.querySelector('.fr-clock-time small')?.textContent).toBe('pm')
  expect(host.querySelector('.fr-clock-date')?.textContent).toBe('Tue 22 Dec')
  expect(host.querySelector('.fr-clock em')?.textContent).toBe('IST')
  expect((host.querySelector('.fr-clock-bar > span') as HTMLElement).style.animationDelay).toBe('-40.00s')
})

it('rolls in only the digit that changes when the minute turns', () => {
  act(() => root.render(<FrameClock full />))
  const slots = [...host.querySelectorAll('.fr-clock-d')]
  act(() => { vi.advanceTimersByTime(20_100) })
  expect(digits()).toBe('1:19')
  const after = [...host.querySelectorAll('.fr-clock-d')]
  expect(after.slice(0, 3)).toEqual(slots.slice(0, 3)) // "1", ":" and "1" stay where they are
  expect(after[3]).not.toBe(slots[3]) // the new "9" is a new slot, so it rolls in
  expect((host.querySelector('.fr-clock-bar > span') as HTMLElement).style.animationDelay).toMatch(/^-0\.\d\ds$/)
})

it('shows the time only when the menu is icons', () => {
  act(() => root.render(<FrameClock full={false} />))
  expect(digits()).toBe('1:18')
  expect(host.querySelector('.fr-clock-date')).toBeNull()
  expect(host.querySelector('.fr-clock em')).toBeNull()
  expect(host.querySelector('.fr-clock-bar')).not.toBeNull()
})
