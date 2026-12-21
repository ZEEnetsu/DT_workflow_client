import { cleanEmail, cleanLine, cleanText, emailIssue, empIdIssue, hasHidden, LIMITS, lineIssue, phoneIssue, textIssue } from './input-rules.js'

/**
 * The employee directory's rules: the fixed role list, the name parts and the checks a record follows. The server
 * enforces them; the client runs the same checks for early feedback. This file is kept identical in
 * server/src/shared/domain/employee-rules.ts and client/src/domain/employee-rules.ts (a server test checks it).
 */

/**
 * Every role an employee can have. A role that signs in is also the role of their login (the key is the app role)
 * and opens that workspace; the Director switches between every workspace. The others are on record only.
 */
export const EMPLOYEE_ROLES = [
  { key: 'director', label: 'Director', signsIn: true, opens: 'every workspace' },
  { key: 'designer', label: 'Designer', signsIn: true, opens: 'Designer' },
  { key: 'ppc', label: 'PPC', signsIn: true, opens: 'PPC' },
  { key: 'quality', label: 'Quality', signsIn: true, opens: 'Quality' },
  { key: 'assembly', label: 'Assembly', signsIn: true, opens: 'Assembly' },
  { key: 'electrical', label: 'Electrical Head', signsIn: true, opens: 'Electrical Head' },
  { key: 'purchase', label: 'Purchase Major', signsIn: true, opens: 'Purchase Major' },
  { key: 'purchase_minor', label: 'Purchase Minor', signsIn: true, opens: 'Purchase Minor' },
  { key: 'machinist', label: 'Machinist', signsIn: false, opens: '' },
  { key: 'helper', label: 'Helper', signsIn: false, opens: '' },
  { key: 'stores', label: 'Stores', signsIn: false, opens: '' },
  { key: 'supervisor', label: 'Supervisor', signsIn: false, opens: '' },
  { key: 'accounts', label: 'Accounts', signsIn: false, opens: '' },
  { key: 'office', label: 'Office', signsIn: false, opens: '' },
] as const

type RoleEntry = (typeof EMPLOYEE_ROLES)[number]
export type EmployeeRole = RoleEntry['key']
/** The roles that sign in; each is also an app role of the same name. */
export type SignInRole = Extract<RoleEntry, { signsIn: true }>['key']

export const isEmployeeRole = (value: unknown): value is EmployeeRole => EMPLOYEE_ROLES.some((role) => role.key === value)
export const signsIn = (role: unknown): role is SignInRole => EMPLOYEE_ROLES.some((entry) => entry.key === role && entry.signsIn)
export const roleLabel = (role: string | undefined) => EMPLOYEE_ROLES.find((entry) => entry.key === role)?.label ?? ''
/** What a login with this role opens, for hints and reviews ("PPC", "every workspace"); '' for a record-only role. */
export const roleOpens = (role: string | undefined) => EMPLOYEE_ROLES.find((entry) => entry.key === role)?.opens ?? ''

/** Older free-text roles that mean a listed one. */
const ROLE_ALIASES: Record<string, EmployeeRole> = { electrical: 'electrical', purchase: 'purchase', 'purchase minor': 'purchase_minor', mechanist: 'machinist', operator: 'machinist' }
/** The listed role a typed role means, by key, label or a known alias, in any case; undefined when none matches. */
export function matchRole(value: string): EmployeeRole | undefined {
  const text = cleanLine(value).toLowerCase()
  if (!text) return undefined
  return EMPLOYEE_ROLES.find((role) => role.key === text || role.label.toLowerCase() === text)?.key ?? ROLE_ALIASES[text]
}

/** First, middle and last name. Records saved before the parts existed may lack a last name until edited. */
export interface NameParts { firstName: string; middleName?: string; lastName?: string }
export const NAME_PART_MAX = 40

/** The full name as people read it: the filled parts, one space apart. */
export const fullName = (parts: NameParts) => [parts.firstName, parts.middleName, parts.lastName].map((part) => cleanLine(part ?? '')).filter(Boolean).join(' ')

/** An older single name split into parts: first word, last word, and any words between as the middle name. */
export function splitName(name: string): NameParts {
  const words = cleanLine(name).split(' ').filter(Boolean)
  if (words.length <= 1) return { firstName: words[0] ?? '' }
  return { firstName: words[0], ...(words.length > 2 ? { middleName: words.slice(1, -1).join(' ') } : {}), lastName: words[words.length - 1] }
}

/** What the Director fills in. `role` is a key from EMPLOYEE_ROLES ('' until chosen). */
export interface EmployeeFields { empId: string; firstName: string; middleName: string; lastName: string; role: string; email: string; phone: string; address: string }
export type EmployeeIssues = Partial<Record<keyof EmployeeFields, string>>

export const EMPLOYEE_LABELS: Record<keyof EmployeeFields, string> = { empId: 'EMP Id', firstName: 'First name', middleName: 'Middle name', lastName: 'Last name', role: 'Role', email: 'Email', phone: 'Phone number', address: 'Address' }

/** The form as the server stores it. */
export const cleanEmployee = (fields: EmployeeFields): EmployeeFields => ({
  empId: fields.empId.normalize('NFC').trim(), firstName: cleanLine(fields.firstName), middleName: cleanLine(fields.middleName), lastName: cleanLine(fields.lastName),
  role: fields.role.trim(), email: cleanEmail(fields.email), phone: cleanLine(fields.phone), address: cleanText(fields.address),
})

const required = (label: string, value: string, issue: string | undefined) => issue ?? (!hasHidden(value) && !cleanLine(value) ? `${label} is required.` : undefined)

/**
 * The checks a new or edited record passes: first and last name, role from the list, email and phone required;
 * middle name and address optional. The EMP Id is checked only for a new record (it never changes).
 */
export function employeeIssues(fields: EmployeeFields, { newRecord = true }: { newRecord?: boolean } = {}): EmployeeIssues {
  const issues: EmployeeIssues = {}
  const set = (key: keyof EmployeeFields, issue: string | undefined) => { if (issue) issues[key] = issue }
  if (newRecord) set('empId', empIdIssue(fields.empId))
  set('firstName', lineIssue(EMPLOYEE_LABELS.firstName, fields.firstName, { min: 1, max: NAME_PART_MAX }))
  set('middleName', lineIssue(EMPLOYEE_LABELS.middleName, fields.middleName, { max: NAME_PART_MAX }))
  set('lastName', lineIssue(EMPLOYEE_LABELS.lastName, fields.lastName, { min: 1, max: NAME_PART_MAX }))
  set('role', isEmployeeRole(fields.role.trim()) ? undefined : 'Choose a role from the list.')
  set('email', required(EMPLOYEE_LABELS.email, fields.email, emailIssue(fields.email)))
  set('phone', required(EMPLOYEE_LABELS.phone, fields.phone, phoneIssue(fields.phone)))
  set('address', textIssue(EMPLOYEE_LABELS.address, fields.address, { max: LIMITS.address }))
  return issues
}
