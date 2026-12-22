import { useEffect, useState, type AnimationEvent } from 'react'

// The factory works on India time, whatever the device's own zone, as the rest of the app does.
const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true })
const DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })

/** Hour, minute, "am"/"pm" and the date line, in India time. */
export function clockParts(now: Date) {
  const parts = TIME.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return { hour: part('hour'), minute: part('minute'), period: part('dayPeriod').toLowerCase(), date: DATE.format(now) }
}

/**
 * The time now, at the bottom of the menu: one slim row, with a hairline under it that fills across the minute.
 * It changes on the minute; a digit that changes rolls in from below (each one is keyed by its place and value, so
 * only the changed ones move). `full`: the menu is open, so the date and IST show too.
 */
export function FrameClock({ full }: { full: boolean }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    const next = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { setNow(new Date()); next() }, 60_000 - (Date.now() % 60_000) + 20) }
    // A tab in the background may run its timers late: coming back shows the time at once.
    const back = () => { if (document.visibilityState === 'visible') { setNow(new Date()); next() } }
    next()
    document.addEventListener('visibilitychange', back)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [])
  const { hour, minute, period, date } = clockParts(now)
  const time = `${hour}:${minute}`
  // The bar starts where this minute already is, so a page opened at :40 shows it two-thirds full.
  const gone = now.getSeconds() + now.getMilliseconds() / 1000
  return <time className="fr-clock" dateTime={now.toISOString()} aria-label={`India time ${time} ${period}, ${date}`}>
    <span className="fr-clock-row" aria-hidden="true">
      <span className="fr-clock-time">
        {[...time].map((character, place) => <span key={`${place}${character}`} className="fr-clock-d" data-colon={character === ':' || undefined}><span>{character}</span></span>)}
        <small>{period}</small>
      </span>
      {full && <span className="fr-clock-date">{date}</span>}
      {full && <em>IST</em>}
    </span>
    <span className="fr-clock-bar" aria-hidden="true"><span key={time} style={{ animationDelay: `-${gone.toFixed(2)}s` }} onAnimationStart={syncBar} /></span>
  </time>
}

/**
 * The bar's animation starts only when it is shown (the menu drawer on a phone opens later than the clock was
 * made), so when it starts it is moved to the part of the minute that has really gone.
 */
function syncBar(event: AnimationEvent<HTMLSpanElement>) {
  for (const animation of event.currentTarget.getAnimations?.() ?? []) {
    const delay = Number(animation.effect?.getTiming().delay ?? 0)
    animation.currentTime = (Date.now() % 60_000) + delay
  }
}
