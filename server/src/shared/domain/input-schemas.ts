import { z } from 'zod'
import { cleanCode, cleanEmail, cleanLine, cleanText, dayIssue, dueDayIssue, emailIssue, empIdIssue, gstinIssue, lineIssue, LIMITS, moneyIssue, phoneIssue, reasonIssue, textIssue } from './input-rules.js'

// Zod forms of the input standard (input-rules.ts): each checks the value as sent and passes it on cleaned.

const checked = (issue: (value: string) => string | undefined, clean: (value: string) => string) =>
  z.string().superRefine((value, context) => { const message = issue(value); if (message) context.addIssue({ code: 'custom', message }) }).transform(clean)

/** A single-line text field; `min` 1 makes it required. */
export const line = (label: string, options: { min?: number; max?: number } = {}) => checked((value) => lineIssue(label, value, options), cleanLine)
/** A multi-line text field. */
export const text = (label: string, options: { min?: number; max?: number } = {}) => checked((value) => textIssue(label, value, options), cleanText)
export const reason = (label = 'Reason') => checked((value) => reasonIssue(value, label), cleanLine)
/** A reason that may be left blank ('' stays ''); one that is written is checked like `reason`. */
export const optionalReason = (label = 'Reason') => checked((value) => cleanLine(value) ? reasonIssue(value, label) : undefined, cleanLine)
/** An optional email: '' stays ''. */
export const email = (label = 'Email') => checked((value) => emailIssue(value, label), cleanEmail)
export const phone = (label = 'Phone number') => checked((value) => phoneIssue(value, label), cleanLine)
export const gstin = () => checked(gstinIssue, cleanCode)
/** The Director's employee ID, trimmed and kept as typed. */
export const empId = () => checked((value) => empIdIssue(value), (value) => value.normalize('NFC').trim())
/** A real calendar day, YYYY-MM-DD. */
export const day = (label = 'Date') => z.string().superRefine((value, context) => { const message = dayIssue(value, label); if (message) context.addIssue({ code: 'custom', message }) })
/** A day something is due: today (India time) or later, at most about three years ahead. Checked when set. */
export const dueDay = (label = 'Delivery date') => z.string().superRefine((value, context) => { const message = dueDayIssue(value, label); if (message) context.addIssue({ code: 'custom', message }) })
/** Rupees as text with up to two decimals, above zero. */
export const money = (label = 'Price', max: number = LIMITS.unitPrice) => z.string().trim().superRefine((value, context) => { const message = moneyIssue(value, { label, max }); if (message) context.addIssue({ code: 'custom', message }) })
/** An optional field: '' is allowed and kept as ''. */
export const optional = <T extends z.ZodType<string, string>>(schema: T) => z.union([z.literal(''), schema])

/**
 * A refused request body as people read it: our own field messages as written, everything else named by its field
 * in plain words (never the validator's wording such as "Invalid input: expected number, received string").
 */
export function issuesText(error: z.ZodError): string {
  return [...new Set(error.issues.map((issue) => {
    const field = issue.path.join('.') || 'The request'
    // A message a schema wrote for its field ("Choose at least one vendor type.") is kept; zod's own are reworded.
    if (issue.code === 'custom' || !/^(Invalid|Too (big|small)|Unrecognized|Expected|Required)\b/.test(issue.message)) return issue.message
    switch (issue.code) {
      case 'unrecognized_keys': return `Unknown ${issue.keys.length === 1 ? 'field' : 'fields'} in the request: ${issue.keys.map((key) => [...issue.path, key].join('.')).join(', ')}.`
      case 'invalid_value': return `${field} must be one of: ${issue.values.map(String).join(', ')}.`
      case 'too_big': return issue.origin === 'string' ? `${field} can be at most ${issue.maximum} characters.` : issue.origin === 'array' ? `${field} can have at most ${issue.maximum} items.` : `${field} can be at most ${issue.maximum}.`
      case 'too_small': return issue.origin === 'string' ? (Number(issue.minimum) <= 1 ? `${field} is required.` : `${field} needs at least ${issue.minimum} characters.`) : issue.origin === 'array' ? `${field} needs at least ${issue.minimum} ${Number(issue.minimum) === 1 ? 'item' : 'items'}.` : `${field} must be at least ${issue.minimum}.`
      case 'invalid_format': return `${field} is not in the right format.`
      case 'invalid_type': return `${field} is missing or has the wrong type.`
      default: return `${field} is not valid.`
    }
  }))].join(' ')
}
