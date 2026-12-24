/**
 * The input standard every form, sheet cell, workbook row and API body follows. The server enforces it; the
 * client runs the same checks for early feedback. This file is kept identical in
 * server/src/shared/domain/input-rules.ts and client/src/domain/input-rules.ts, and both test suites pin the
 * same cases. Each check returns a message for the person, or undefined when the value is acceptable; values
 * are checked as typed and stored cleaned (cleanLine / cleanText / cleanEmail / cleanCode).
 */

export const LIMITS = {
  /** Person, company, model, vendor and part names. */
  name: 120,
  /** Material, hardening, surface treatment, assembly name, drawn by, contact person. */
  shortText: 80,
  /** Addresses, remarks, area of work. */
  longText: 600,
  reason: 500,
  /** The Director's note added to a vendor email. */
  note: 1000,
  email: 254,
  fileName: 120,
  /** Pieces of one part per machine. */
  quantity: 100_000,
  /** Rupees for one piece. */
  unitPrice: 1_000_000_000,
  /** Rupees for a whole order's budget. */
  budget: 1_000_000_000_000,
  /** How far ahead a delivery or due date may be, in days. */
  daysAhead: 3 * 366,
  /** The Director's employee ID (EMP Id). */
  empId: 20,
  /** An employee's role, such as Machinist or Stores. */
  role: 40,
  /** An employee's address. */
  address: 300,
} as const

// Control characters (tab and line breaks aside), zero-width characters, bidirectional overrides and the BOM:
// invisible in the app, they make two equal-looking values differ or reorder what an email shows.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const indiaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })

/** One line as stored: Unicode-normalised, trimmed, every run of white space one space. */
export const cleanLine = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim()
/** Several lines as stored: Unicode-normalised, one kind of line break, no trailing spaces, no blank lines around it. */
export const cleanText = (value: string) => value.normalize('NFC').replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n').replace(/^\n+|\n+$/g, '').trim()
export const cleanEmail = (value: string) => {
  const email = value.normalize('NFC').trim()
  const at = email.lastIndexOf('@')
  return at < 0 ? email : `${email.slice(0, at)}@${email.slice(at + 1).toLowerCase()}`
}
/** Codes (GSTIN, serial prefix) as stored: no spaces, upper case. */
export const cleanCode = (value: string) => value.normalize('NFC').replace(/\s+/g, '').toUpperCase()

export const hasHidden = (value: string) => HIDDEN.test(value)

/** A single-line text field; `min` 1 makes it required. */
export function lineIssue(label: string, value: string, { min = 0, max = LIMITS.name as number } = {}): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const clean = cleanLine(value)
  if (!clean) return min > 0 ? `${label} is required.` : undefined
  if (clean.length < min) return `${label} needs at least ${min} characters.`
  if (clean.length > max) return `${label} can be at most ${max} characters.`
  if (!LETTER_OR_DIGIT.test(clean)) return `${label} needs letters or digits.`
  return undefined
}

/** A multi-line text field (address, remarks, note). */
export function textIssue(label: string, value: string, { min = 0, max = LIMITS.longText as number } = {}): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const clean = cleanText(value)
  if (!clean) return min > 0 ? `${label} is required.` : undefined
  if (clean.length < min) return `${label} needs at least ${min} characters.`
  if (clean.length > max) return `${label} can be at most ${max} characters.`
  if (!LETTER_OR_DIGIT.test(clean)) return `${label} needs letters or digits.`
  return undefined
}

/** Why a saved value is overwritten or an order cancelled: real words, not "x" or "...". */
export function reasonIssue(value: string, label = 'Reason'): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const clean = cleanLine(value)
  if (!clean) return `${label} is required.`
  if (clean.length > LIMITS.reason) return `${label} can be at most ${LIMITS.reason} characters.`
  if (clean.length < 4 || (clean.match(/\p{L}/gu) ?? []).length < 3) return `Write a short ${label.toLowerCase()} in words (at least 4 characters).`
  return undefined
}

export function emailIssue(value: string, label = 'Email'): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const email = cleanEmail(value)
  if (!email) return undefined
  const at = email.lastIndexOf('@')
  const local = email.slice(0, at), domain = email.slice(at + 1)
  const valid = email.length <= LIMITS.email && at > 0 && local.length <= 64
    && /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)
    && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(domain)
  return valid ? undefined : `Enter a valid ${label.toLowerCase()} address, like name@company.com.`
}

/** 7 to 15 digits; spaces, brackets, dots and dashes allowed between them, + only in front. */
/** The Director's employee ID as typed: 1–20 letters, digits, "/", "_" or "-", no spaces. Kept as typed; unique in any case. */
export function empIdIssue(value: string, label = 'EMP Id'): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const id = value.normalize('NFC').trim()
  if (!id) return `${label} is required.`
  if (id.length > LIMITS.empId) return `${label} can be at most ${LIMITS.empId} characters.`
  if (!/^[A-Za-z0-9/_-]+$/.test(id)) return `${label} can use letters, digits, "/", "_" and "-" only, with no spaces.`
  if (!/[A-Za-z0-9]/.test(id)) return `${label} needs letters or digits.`
  return undefined
}

export function phoneIssue(value: string, label = 'Phone number'): string | undefined {
  if (hasHidden(value)) return `${label} contains hidden characters. Retype it.`
  const phone = cleanLine(value)
  if (!phone) return undefined
  const digits = phone.replace(/\D/g, '').length
  return /^\+?[\d\s().-]+$/.test(phone) && /\d/.test(phone[phone.length - 1] ?? '') && digits >= 7 && digits <= 15 ? undefined : `Enter a valid ${label.toLowerCase()} (7 to 15 digits).`
}

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** Indian GSTIN: state code, PAN, entity number, Z, and the mod-36 check character. */
export function gstinIssue(value: string): string | undefined {
  const gst = cleanCode(value)
  if (!gst) return undefined
  const state = Number(gst.slice(0, 2))
  // States and union territories are 01 to 38; 97 is other territory, 99 the centre (online services).
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst) || !((state >= 1 && state <= 38) || state === 97 || state === 99)) return 'Enter a valid 15-character GST number.'
  let sum = 0
  for (let i = 0; i < 14; i += 1) {
    const product = GST_CHARS.indexOf(gst.charAt(i)) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GST_CHARS.charAt((36 - (sum % 36)) % 36) === gst.charAt(14) ? undefined : 'This GST number fails its check character. Check it for typing mistakes.'
}

/** Today's YYYY-MM-DD in India time. */
export const todayIst = (now = new Date()) => indiaDay.format(now)
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** A real calendar day written YYYY-MM-DD, between 2000 and 2100. */
export function dayIssue(value: string, label = 'Date'): string | undefined {
  const match = DAY.exec(value)
  const year = Number(match?.[1])
  // Month 13 is no date at all, and 30 February would roll over into March.
  const date = new Date(`${value}T00:00:00Z`)
  if (!match || year < 2000 || year > 2100 || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return `${label} must be a real date.`
  return undefined
}

/** A date something is due: today or later in India time, and at most about three years ahead. */
export function dueDayIssue(value: string, label = 'Delivery date', now = new Date()): string | undefined {
  const issue = dayIssue(value, label)
  if (issue) return issue
  const today = todayIst(now)
  if (value < today) return `${label} cannot be in the past.`
  if (value > plusDays(today, LIMITS.daysAhead)) return `${label} is more than three years ahead.`
  return undefined
}

/** Rupees as typed: digits with up to two decimals, no leading zeros, above zero unless `allowZero`. */
export function moneyIssue(value: string, { label = 'Price', max = LIMITS.unitPrice as number, allowZero = false } = {}): string | undefined {
  const money = value.trim()
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(money)) return `Enter the ${label.toLowerCase()} as a number with up to two decimals, like 1250.50.`
  const amount = Number(money)
  if (!allowZero && amount <= 0) return `${label} must be more than zero.`
  if (amount > max) return `${label} is too large.`
  return undefined
}

export function wholeIssue(value: unknown, { label = 'Quantity', min = 1, max = LIMITS.quantity as number } = {}): string | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return `${label} must be a whole number.`
  if (value < min || value > max) return `${label} must be from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}.`
  return undefined
}

/** A file name shown to people and vendors: no folders, hidden characters or reserved symbols. */
export function fileNameIssue(value: string, extensions: readonly string[]): string | undefined {
  const name = value.normalize('NFC').trim()
  if (!name || name.length > LIMITS.fileName) return `File names must be 1 to ${LIMITS.fileName} characters.`
  if (hasHidden(name) || /[\u0000-\u001F/\\:*?"<>|]/.test(name) || name.startsWith('.')) return 'The file name has characters that are not allowed. Rename the file.'
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  if (!name.includes('.') || !extensions.includes(extension)) return `Choose a ${extensions.map((item) => `.${item}`).join(' or ')} file.`
  return undefined
}

/** A vendor's own quotation reference, printed on the purchase order: "PMW/Q/412, 18 Dec 2026". Optional. */
export const QUOTATION_REF_MAX = 60
export function quotationRefIssue(value: string): string | undefined {
  return lineIssue('Quotation ref.', value, { max: QUOTATION_REF_MAX })
}
