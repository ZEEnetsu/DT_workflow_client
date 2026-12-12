const clock = (seconds: number, showSeconds: boolean) => {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = String(Math.floor(whole % 3600 / 60)).padStart(2, '0')
  return `${hours}:${minutes}${showSeconds ? `:${String(whole % 60).padStart(2, '0')}` : ''} hr`
}

const planDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
/** A planned time in the shop's (India) time: "Mon, 14 Dec, 11:00". */
export const formatPlanDate = (iso: string | undefined): string => iso && !Number.isNaN(Date.parse(iso)) ? planDate.format(new Date(iso)) : 'Pending'
const dueDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
/** A YYYY-MM-DD day as "14 Dec". */
export const formatDueDay = (day: string | undefined): string => day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? dueDay.format(new Date(`${day}T00:00:00Z`)) : ''

/** Planned to finish after the India day it is due. */
export const finishesLate = (job: { finishAt?: string; due?: string }) => !!job.finishAt && !!job.due && new Date(Date.parse(job.finishAt) + 330 * 60_000).toISOString().slice(0, 10) > job.due

export const formatWorkMinutes = (minutes: number | undefined): string => minutes === undefined ? 'Pending' : clock(Math.round(minutes * 60), false)

export function runningCountdown(job: { status: string; estimateMinutes: number; workedSeconds?: number; actualMinutes?: number }, elapsedSeconds: number): string {
  const worked = (job.workedSeconds ?? (job.actualMinutes ?? 0) * 60) + (job.status === 'Running' ? Math.max(0, elapsedSeconds) : 0)
  const left = Math.ceil(job.estimateMinutes * 60 - worked)
  return left >= 0 ? clock(left, true) : `Over by ${clock(-left, true)}`
}

/** The shop's working hours in India time: `days` are 0 (Sunday) to 6. Mirrors the server's machine-plan.ts. */
export interface ShopCalendar { start: string; end: string; days: number[] }
const shiftMinutes = (value: string) => { const match = /^(\d\d):(\d\d)$/.exec(value); return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN }
const IST_OFFSET = 330 * 60_000
/** The time `minutes` working minutes after `from`, skipping closed hours and days (India time). Same as the server's. */
export function afterWorkingMinutes(calendar: ShopCalendar, from: Date, minutes: number): Date {
  const open = shiftMinutes(calendar.start), close = shiftMinutes(calendar.end)
  if (!(close > open) || !calendar.days.length) return new Date(from.getTime() + minutes * 60_000)
  let local = from.getTime() + IST_OFFSET, left = Math.max(0, minutes)
  for (let guard = 0; guard < 5000; guard++) {
    const day = new Date(local), midnight = local - (day.getUTCHours() * 60 + day.getUTCMinutes()) * 60_000 - day.getUTCSeconds() * 1000 - day.getUTCMilliseconds()
    const now = (local - midnight) / 60_000
    if (calendar.days.includes(day.getUTCDay()) && now < close) {
      const begin = Math.max(now, open)
      if (left <= close - begin) return new Date(midnight + (begin + left) * 60_000 - IST_OFFSET)
      left -= close - begin
    }
    local = midnight + 86_400_000
  }
  return new Date(from.getTime() + minutes * 60_000)
}
const tickFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
/** A timeline tick in the shop's time: "Mon 11:00". */
export function formatTick(date: Date): string {
  const parts = Object.fromEntries(tickFormat.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.weekday} ${parts.hour}:${parts.minute}`
}
