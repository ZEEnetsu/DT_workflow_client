import { BlockList, isIP } from 'node:net'
import { DomainError } from '../../../shared/domain/errors.js'

/** Per-account sign-in rules the Developer may set. Empty IP list / null hours = no rule. */
export interface AllowedHours {
  /** ISO weekdays the window starts on: 1 = Monday … 7 = Sunday. */
  days: number[]
  /** IST, HH:MM. A window whose end is before its start runs past midnight into the next day. */
  from: string
  to: string
}

export interface AccountRules {
  allowedIps: string[]
  allowedHours: AllowedHours | null
}

export const MAX_ALLOWED_IPS = 50
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
// India has no daylight saving, so IST is always UTC+05:30.
const IST_OFFSET_MINUTES = 330

/** IPv4 seen through an IPv6 socket ("::ffff:1.2.3.4") is the same address. */
export const plainIp = (ip: string) => ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')

/** One address or CIDR range, normalised; throws on anything else. */
export function normalizeIpEntry(raw: string): string {
  const entry = plainIp(raw.trim().toLowerCase())
  const [address, prefix, extra] = entry.split('/')
  const family = isIP(address ?? '')
  if (!family || extra !== undefined) throw new DomainError('invalid', `"${raw.trim()}" is not an IP address or range (e.g. 203.0.113.7 or 203.0.113.0/24).`)
  if (prefix === undefined) return address!
  const bits = Number(prefix)
  if (!/^\d{1,3}$/.test(prefix) || bits < (family === 4 ? 8 : 16) || bits > (family === 4 ? 32 : 128)) {
    throw new DomainError('invalid', `"${raw.trim()}" has a range size the panel doesn't allow (IPv4 /8–/32, IPv6 /16–/128).`)
  }
  return `${address}/${bits}`
}

export function normalizeAllowedIps(list: readonly string[]): string[] {
  const entries = [...new Set(list.map((item) => item.trim()).filter(Boolean).map(normalizeIpEntry))]
  if (entries.length > MAX_ALLOWED_IPS) throw new DomainError('invalid', `An account can list at most ${MAX_ALLOWED_IPS} IP addresses or ranges.`)
  return entries
}

/** True when the list is empty or the address matches one of its entries. */
export function ipAllowed(ip: string | null | undefined, list: readonly string[]): boolean {
  if (!list.length) return true
  if (!ip) return false
  const address = plainIp(ip)
  const family = isIP(address)
  if (!family) return false
  const blocks = new BlockList()
  for (const entry of list) {
    const [base, prefix] = entry.split('/')
    const type = isIP(base!) === 6 ? 'ipv6' : 'ipv4'
    if (prefix === undefined) blocks.addAddress(base!, type)
    else blocks.addSubnet(base!, Number(prefix), type)
  }
  return blocks.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

export function normalizeAllowedHours(input: { days: readonly number[]; from: string; to: string } | null): AllowedHours | null {
  if (!input) return null
  const days = [...new Set(input.days)].sort((a, b) => a - b)
  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) throw new DomainError('invalid', 'Pick at least one day for the allowed hours.')
  if (!TIME.test(input.from) || !TIME.test(input.to)) throw new DomainError('invalid', 'Allowed hours need a start and end time as HH:MM.')
  if (input.from === input.to) throw new DomainError('invalid', 'The allowed hours must not start and end at the same time.')
  return { days, from: input.from, to: input.to }
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** IST weekday (1–7) and minute of the day. */
export function istClock(now: Date) {
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000)
  return { weekday: ((ist.getUTCDay() + 6) % 7) + 1, minute: ist.getUTCHours() * 60 + ist.getUTCMinutes() }
}

/** Whether `now` falls in the window. A past-midnight window belongs to the day it starts on. */
export function withinHours(hours: AllowedHours | null, now: Date): boolean {
  if (!hours) return true
  const { weekday, minute } = istClock(now)
  const from = minutesOf(hours.from)
  const to = minutesOf(hours.to)
  if (from < to) return hours.days.includes(weekday) && minute >= from && minute < to
  const yesterday = weekday === 1 ? 7 : weekday - 1
  return (hours.days.includes(weekday) && minute >= from) || (hours.days.includes(yesterday) && minute < to)
}

/** "Mon–Sat, 08:00–20:00 IST" */
export function describeHours(hours: AllowedHours): string {
  const runs: string[] = []
  let start = 0
  for (let index = 1; index <= hours.days.length; index++) {
    if (index < hours.days.length && hours.days[index] === hours.days[index - 1]! + 1) continue
    const first = DAY_NAMES[hours.days[start]! - 1]!
    const last = DAY_NAMES[hours.days[index - 1]! - 1]!
    runs.push(index - start >= 3 ? `${first}–${last}` : hours.days.slice(start, index).map((day) => DAY_NAMES[day - 1]).join(', '))
    start = index
  }
  return `${runs.join(', ')}, ${hours.from}–${hours.to} IST`
}
