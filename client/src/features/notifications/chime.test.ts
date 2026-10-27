import { describe, expect, it, vi } from 'vitest'
import { COOLDOWN_MS, createChime, type ChimeScope } from './chime'

/** Just enough Web Audio to see what the chime schedules. */
function fakeAudio({ startsRunning = false, throws = false } = {}) {
  const contexts: FakeContext[] = []
  class FakeContext {
    state: AudioContextState = startsRunning ? 'running' : 'suspended'
    currentTime = 0
    destination = {}
    onstatechange: (() => void) | null = null
    tones: { type: string; frequency: number }[] = []
    constructor() {
      if (throws) throw new Error('No audio device')
      contexts.push(this)
    }
    resume = vi.fn(async () => { this.state = 'running'; this.onstatechange?.() })
    createGain() { return { gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (node: unknown) => node, disconnect: vi.fn() } }
    createOscillator() {
      const oscillator = { type: 'sine', frequency: { value: 0 }, onended: null, connect: (node: unknown) => node, disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() }
      // Recorded when started, so the type and frequency are final.
      oscillator.start = vi.fn(() => { this.tones.push({ type: oscillator.type, frequency: oscillator.frequency.value }) })
      return oscillator
    }
  }
  const listeners = new Map<string, () => void>()
  const scope: ChimeScope = {
    AudioContext: FakeContext as unknown as new () => AudioContext,
    addEventListener: ((name: string, listener: () => void) => { listeners.set(name, listener) }) as ChimeScope['addEventListener'],
    removeEventListener: ((name: string) => { listeners.delete(name) }) as ChimeScope['removeEventListener'],
  }
  return { scope, contexts, listeners, press: async (name = 'pointerup') => { listeners.get(name)?.(); await Promise.resolve() } }
}

describe('notification chime', () => {
  it('waits for the first interaction, then plays and stops listening', async () => {
    const audio = fakeAudio()
    const chime = createChime(audio.scope)
    chime.arm()
    expect(audio.contexts).toHaveLength(0)
    expect([...audio.listeners.keys()].sort()).toEqual(['keydown', 'pointerdown', 'pointerup', 'touchend'])
    expect(chime.canPlay()).toBe(false)

    await audio.press('touchend')
    await chime.ready
    expect(audio.contexts).toHaveLength(1)
    expect(audio.contexts[0].resume).toHaveBeenCalled()
    expect(chime.canPlay()).toBe(true)
    expect(audio.listeners.size).toBe(0)

    expect(chime.play('normal')).toBe(true)
    expect(audio.contexts[0].tones).toEqual([{ type: 'sine', frequency: 659.25 }, { type: 'sine', frequency: 987.77 }])
  })

  it('starts at once when the page was already clicked (the sign-in)', async () => {
    const audio = fakeAudio({ startsRunning: true })
    const chime = createChime({ ...audio.scope, navigator: { userActivation: { hasBeenActive: true } } })
    chime.arm()
    await chime.ready
    expect(chime.canPlay()).toBe(true)
    expect(audio.listeners.size).toBe(0)
  })

  it('gives a burst one sound, but lets an urgent one through', () => {
    let time = 1_000_000
    const audio = fakeAudio({ startsRunning: true })
    const chime = createChime(audio.scope, () => time)
    expect(chime.play('normal')).toBe(true)
    time += 1_000
    expect(chime.play('normal')).toBe(false)
    expect(chime.play('urgent')).toBe(true)
    expect(chime.play('urgent')).toBe(false)
    // The account-menu preview is never held back.
    expect(chime.play('normal', { preview: true })).toBe(true)
    time += COOLDOWN_MS
    expect(chime.play('normal')).toBe(true)
    expect(audio.contexts[0].tones.filter((tone) => tone.type === 'triangle').map((tone) => tone.frequency)).toEqual([880, 880, 1174.66])
  })

  it('stays silent, without throwing, where audio is missing or fails', () => {
    const none = createChime({ addEventListener: vi.fn(), removeEventListener: vi.fn() })
    none.arm()
    expect(none.play('urgent')).toBe(false)
    expect(none.canPlay()).toBe(false)
    expect(createChime(fakeAudio({ throws: true }).scope).play('normal')).toBe(false)
  })
})
