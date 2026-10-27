export type Tone = 'normal' | 'urgent'
type ContextClass = new () => AudioContext
/** The parts of `window` the chime uses, so tests can hand in their own. */
export interface ChimeScope extends Pick<Window, 'addEventListener' | 'removeEventListener'> {
  AudioContext?: ContextClass
  webkitAudioContext?: ContextClass
  navigator?: { userActivation?: { hasBeenActive: boolean } }
}
// The events that count as the person interacting: on touch screens that is the pointerup/touchend, not the pointerdown.
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const

export interface Chime {
  /** Resolves once audio is allowed in this tab (after the person's first click or key press here). */
  readonly ready: Promise<void>
  /** Listens for that first click or key press; once audio is running the listeners go away. */
  arm(): void
  canPlay(): boolean
  /** Plays a tone; false when it could not (no audio support, not allowed yet, or within the cooldown). */
  play(tone: Tone, options?: { preview?: boolean }): boolean
}

/** Several arrivals in a burst give one sound; an urgent one may still follow a normal one. */
export const COOLDOWN_MS = 8_000
const VOLUME = 0.3
// [frequency Hz, start s, length s, level]. Normal: a soft rising two-note chime. Urgent: brighter, three quick pulses.
const TONES: Record<Tone, { wave: OscillatorType; notes: [number, number, number, number][] }> = {
  normal: { wave: 'sine', notes: [[659.25, 0, 0.32, 0.8], [987.77, 0.13, 0.42, 0.7]] },
  urgent: { wave: 'triangle', notes: [[880, 0, 0.12, 0.9], [880, 0.17, 0.12, 0.9], [1174.66, 0.34, 0.24, 1]] },
}

/**
 * Notification sounds made with the Web Audio API: no file to download, cache or deploy. Browsers allow audio only
 * after the person has interacted with the page, so the context is created on the first click or key press (never
 * before, which would only log a warning) and then keeps working while the tab is in the background.
 */
export function createChime(scope: ChimeScope, now: () => number = () => Date.now()): Chime {
  const Context = scope.AudioContext ?? scope.webkitAudioContext
  let context: AudioContext | null = null
  let output: GainNode | null = null
  let armed = false
  let last = -Infinity
  let lastTone: Tone | null = null
  let markReady = () => {}
  const ready = new Promise<void>((resolve) => { markReady = resolve })

  const settle = () => {
    if (context?.state !== 'running') return
    markReady()
    disarm()
  }
  const open = () => {
    if (!Context) return null
    try {
      if (!context || context.state === 'closed') {
        context = new Context()
        output = context.createGain()
        output.gain.value = VOLUME
        output.connect(context.destination)
        // A suspended or interrupted context (e.g. a phone call on iOS) is resumed by the next interaction.
        context.onstatechange = () => { if (context?.state === 'running') settle(); else arm() }
      }
      if (context.state === 'running') settle()
      else void context.resume().then(settle, () => undefined)
      return context
    } catch {
      context = null
      return null
    }
  }
  const gesture = () => { open() }
  const listen = { capture: true, passive: true } as const
  function arm() {
    if (armed || !Context || context?.state === 'running') return
    armed = true
    for (const name of GESTURES) scope.addEventListener(name, gesture, listen)
    // The sign-in click came before the bell existed; where the browser remembers it, audio may start now.
    if (scope.navigator?.userActivation?.hasBeenActive) open()
  }
  function disarm() {
    if (!armed) return
    armed = false
    for (const name of GESTURES) scope.removeEventListener(name, gesture, listen)
  }
  const schedule = (audio: AudioContext, tone: Tone) => {
    const { wave, notes } = TONES[tone]
    const start = audio.currentTime + 0.02
    for (const [frequency, offset, length, level] of notes) {
      const oscillator = audio.createOscillator()
      const envelope = audio.createGain()
      oscillator.type = wave
      oscillator.frequency.value = frequency
      // Exponential ramps from near-silence: no click at the start or end of a note.
      const at = start + offset
      envelope.gain.setValueAtTime(0.0001, at)
      envelope.gain.exponentialRampToValueAtTime(level, at + 0.015)
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + length)
      oscillator.connect(envelope).connect(output!)
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect() }
      oscillator.start(at)
      oscillator.stop(at + length + 0.02)
    }
  }

  return {
    ready,
    arm,
    canPlay: () => context?.state === 'running',
    play(tone, { preview = false } = {}) {
      const time = now()
      if (!preview && time - last < COOLDOWN_MS && !(tone === 'urgent' && lastTone !== 'urgent')) return false
      const audio = open()
      if (!audio || !output) return false
      try {
        if (audio.state === 'running') schedule(audio, tone)
        else void audio.resume().then(() => { if (audio.state === 'running') schedule(audio, tone) }, () => undefined)
      } catch { return false }
      if (!preview) { last = time; lastTone = tone }
      return true
    },
  }
}

let shared: Chime | null = null
/** This page's one chime, created on first use so that importing this module never touches `window`. */
export const pageChime = (): Chime | null => typeof window === 'undefined' ? null : (shared ??= createChime(window as unknown as ChimeScope))
