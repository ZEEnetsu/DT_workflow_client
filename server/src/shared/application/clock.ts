/** Time source, so rules like lockouts and session expiry can be tested with a fixed clock. */
export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }
