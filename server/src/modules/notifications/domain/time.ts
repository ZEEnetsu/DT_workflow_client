// Reminders count India calendar days, so "3 days after the RFQ" means the same thing on every server.
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })
const indiaHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' })
const shortDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** YYYY-MM-DD in India time. */
export const istDay = (at: Date) => indiaDay.format(at)
export const istHour = (at: Date) => Number(indiaHour.format(at))

/** India calendar day of an ISO timestamp or a plain YYYY-MM-DD date; undefined when unreadable. */
export function dayOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined
  if (DAY.test(value)) return Number.isFinite(Date.parse(value)) ? value : undefined
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? undefined : istDay(at)
}

/** A real calendar day written as YYYY-MM-DD (not 2026-02-30). */
export const isDay = (value: string) => dayOf(value) === value && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** The YYYY-MM-DD day `count` days after `day` (before it when negative). */
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10)

/** "12 Oct" for a YYYY-MM-DD day. */
export const dayLabel = (day: string) => shortDay.format(new Date(`${day}T00:00:00Z`))
