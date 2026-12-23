// Calendar days as the server counts them: India time, plain YYYY-MM-DD dates.

const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })
const dayMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Today's YYYY-MM-DD in India time. */
export const istToday = (now = new Date()) => indiaDay.format(now)
/** A usable YYYY-MM-DD day, or undefined. */
export const validDay = (value?: string) => value && DAY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ? value : undefined
/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
/** "22 Oct" for a YYYY-MM-DD day. */
export const dayLabel = (day: string) => dayMonth.format(new Date(`${day}T00:00:00Z`))
/** "22 Oct 2026" for a YYYY-MM-DD day: for reviews, where the year can matter. */
export const dayYearLabel = (day: string) => dayMonthYear.format(new Date(`${day}T00:00:00Z`))
/** "2d late", "due today", "in 3d": how a due day stands against today. */
export const dueText = (days: number) => days < 0 ? `${-days}d late` : days === 0 ? 'due today' : `in ${days}d`
