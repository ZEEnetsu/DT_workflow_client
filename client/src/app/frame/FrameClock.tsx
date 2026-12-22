import { useEffect, useState } from 'react'

// The factory works on India time, whatever the device's own zone, as the rest of the app does.
const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true })
const DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })

/** Hour, minute, "am"/"pm" and the date line, in India time. */
export function clockParts(now: Date) {
  const parts = TIME.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return { hour: part('hour'), minute: part('minute'), period: part('dayPeriod').toLowerCase(), date: DATE.format(now) }
}

/** The time now, at the bottom of the menu. It changes on the minute. */
export function FrameClock({ full }: { full: boolean }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    const next = () => { timer = window.setTimeout(() => { setNow(new Date()); next() }, 60_000 - (Date.now() % 60_000) + 20) }
    next()
    return () => window.clearTimeout(timer)
  }, [])
  const { hour, minute, period, date } = clockParts(now)
  return <time className="fr-clock" dateTime={now.toISOString()} aria-label={`India time ${hour}:${minute} ${period}, ${date}`}>
    <span className="fr-clock-time" aria-hidden="true"><b>{hour}</b><i>:</i><b>{minute}</b><small>{period}</small></span>
    {full && <span className="fr-clock-date" aria-hidden="true">{date}<em>IST</em></span>}
  </time>
}
