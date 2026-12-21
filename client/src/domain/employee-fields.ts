import type { Signal } from '../shared/ui/Status'
import {
  cleanEmployee, EMPLOYEE_LABELS, employeeIssues, fullName, roleLabel, roleOpens, signsIn, splitName,
  type EmployeeFields, type EmployeeIssues, type EmployeeRole,
} from './employee-rules'

export { cleanEmployee, EMPLOYEE_LABELS, EMPLOYEE_ROLES, fullName, roleLabel, roleOpens, signsIn, type EmployeeFields, type EmployeeIssues, type EmployeeRole } from './employee-rules'

/** The login of an employee: its ID (the EMP Id), whether it is on, and the devices it may sign in on (view only). */
export interface EmployeeLogin { loginId: string; status: 'active' | 'disabled'; devices: { name: string; status: string }[] }

/** One person in the Director's employee directory (server: EmployeeRecord). Deleted records stay for history. */
export interface Employee {
  id: string; empId: string
  /** The full name, from the parts. */
  name: string
  firstName: string; middleName?: string; lastName?: string
  /** A key from the role list; unset while an older typed role (`legacyRole`) matches none. */
  role?: EmployeeRole; legacyRole?: string
  email?: string; phone?: string; address?: string
  status: 'Active' | 'On hold'; revision: number
  addedAt: string; addedBy: string; updatedAt?: string; updatedBy?: string
  heldAt?: string; heldBy?: string
  removedAt?: string; removedBy?: string; restoredAt?: string; restoredBy?: string
  login?: EmployeeLogin
  /** A Machinist's side, set by PPC: skills and the machines they run. */
  machinist?: { id: string; skills: string[]; machines: string[] }
}

/** A machinist from PPC's older list that is not in the directory yet. */
export interface LegacyMachinist { id: string; code: string; name: string; skills: string[]; phone?: string; email?: string; typedId?: string; machines: string[] }

/** What a save did to the person's login; null when they have none. */
export type LoginChange = { loginId: string; status: 'active' | 'disabled'; signedOut: boolean } | null
export type DeviceLock = 'off' | 'watch' | 'enforce'

export const emptyEmployee = (): EmployeeFields => ({ empId: '', firstName: '', middleName: '', lastName: '', role: '', email: '', phone: '', address: '' })
export const employeeFieldsOf = (employee: Employee): EmployeeFields => ({
  empId: employee.empId, firstName: employee.firstName, middleName: employee.middleName ?? '', lastName: employee.lastName ?? '',
  role: employee.role ?? '', email: employee.email ?? '', phone: employee.phone ?? '', address: employee.address ?? '',
})
/** An older machinist's details as a new record: the name split, the ID they once typed as the EMP Id, role Machinist. */
export function fieldsFromMachinist(machinist: LegacyMachinist): EmployeeFields {
  const parts = splitName(machinist.name)
  return { empId: machinist.typedId ?? '', firstName: parts.firstName, middleName: parts.middleName ?? '', lastName: parts.lastName ?? '', role: 'machinist', email: machinist.email ?? '', phone: machinist.phone ?? '', address: '' }
}

/** The role as people read it: its label, or an older typed role as written. */
export const roleText = (employee: Pick<Employee, 'role' | 'legacyRole'>) => roleLabel(employee.role) || employee.legacyRole || ''
export const viewOf = (employee: Employee): 'Active' | 'On hold' | 'Deleted' => employee.removedAt ? 'Deleted' : employee.status
export const isDirector = (employee: Employee) => employee.role === 'director' && employee.status === 'Active' && !employee.removedAt
/** True when the employee is the only active Director: they keep the role and stay active. */
export const onlyDirector = (employee: Employee, everyone: readonly Employee[]) => isDirector(employee) && !everyone.some((other) => other.id !== employee.id && isDirector(other))

/** What an older record still lacks (the form asks for it), in reading order. */
export const missingDetails = (employee: Employee) => ([['last name', employee.lastName], ['email', employee.email], ['phone number', employee.phone]] as const).filter(([, value]) => !value).map(([name]) => name)

/**
 * The checks of the add / edit form: the shared rules, an EMP Id used once (deleted records too), and the two
 * Director rules: nobody changes their own role, and the only active Director keeps the role.
 */
export function employeeFormIssues(fields: EmployeeFields, { others = [], employee, me }: { others?: readonly Employee[]; employee?: Employee; me?: string | null } = {}): EmployeeIssues {
  const issues = employeeIssues(fields, { newRecord: !employee })
  const empId = fields.empId.trim().toLowerCase()
  const taken = !employee && !issues.empId && others.find((person) => person.empId.toLowerCase() === empId)
  if (taken) issues.empId = `EMP Id ${taken.empId} already belongs to ${taken.name}${taken.removedAt ? ' (deleted)' : ''}. Each EMP Id is used once.`
  const role = fields.role.trim()
  if (employee && !issues.role && role !== (employee.role ?? '')) {
    if (me && employee.id === me) issues.role = "You can't change your own role. Ask another Director."
    else if (onlyDirector(employee, others)) issues.role = `${employee.name} is the only active Director. Add another Director, or make one active, first.`
  }
  return issues
}

/** The edits a save would make, field by field, for the review: the role by its label. */
export function employeeChanges(before: EmployeeFields, after: EmployeeFields, legacyRole = ''): { field: keyof EmployeeFields; label: string; before: string; after: string }[] {
  const a = cleanEmployee(before), b = cleanEmployee(after)
  const shown = (fields: EmployeeFields, field: keyof EmployeeFields, old = '') => field === 'role' ? roleLabel(fields.role) || old : fields[field]
  return (Object.keys(EMPLOYEE_LABELS) as (keyof EmployeeFields)[]).filter((field) => shown(a, field, legacyRole) !== shown(b, field))
    .map((field) => ({ field, label: EMPLOYEE_LABELS[field], before: shown(a, field, legacyRole), after: shown(b, field) }))
}

export interface Effect { signal: Signal; text: string }
/** What a record will be after a save: its role, status and whether it is deleted, its name and email. */
export interface NextRecord { role: string; status: 'Active' | 'On hold'; removed: boolean; name: string; email: string }
export const nextOf = (employee: Employee, change: Partial<NextRecord> = {}): NextRecord =>
  ({ role: employee.role ?? '', status: employee.status, removed: !!employee.removedAt, name: employee.name, email: employee.email ?? '', ...change })
const canSignIn = (record: NextRecord) => signsIn(record.role) && record.status === 'Active' && !record.removed
const why = (record: NextRecord) => record.removed ? 'the record is deleted' : record.status === 'On hold' ? 'the record is on hold' : signsIn(record.role) ? '' : `${roleLabel(record.role) || 'the role'} is kept on record only`

/**
 * What a save does to the person's login, one line each, as the server will do it: a record that can't sign in
 * disables its login and signs the person out; a record that can again enables it; a new role signs them out.
 * `empId` names the login (its ID is the EMP Id). A Machinist's lines say what PPC's list and machines see.
 */
export function saveEffects(before: Employee | undefined, next: NextRecord, empId = before?.empId ?? ''): Effect[] {
  const effects: Effect[] = []
  const login = before?.login
  const was = before ? canSignIn(nextOf(before)) : false
  const able = canSignIn(next)
  if (!login) {
    if (able && !was) effects.push({ signal: 'todo', text: `No login yet. Ask the Developer to create one; its login ID will be ${empId}.` })
  } else if (!able) {
    effects.push(login.status === 'active'
      ? { signal: 'hold', text: `Their login ${empId} is disabled, because ${why(next)}. They are signed out at once.` }
      : { signal: 'idle', text: `Their login ${empId} stays disabled.` })
  } else {
    const roleChanged = !!before && next.role !== (before.role ?? '')
    if (!was) effects.push({ signal: 'done', text: `Their login ${empId} is enabled again${roleChanged ? ` and opens ${roleOpens(next.role)}` : ''}.` })
    else if (login.status !== 'active') effects.push({ signal: 'idle', text: `Their login ${empId} stays disabled: the Developer turned it off.` })
    else if (roleChanged) effects.push({ signal: 'active', text: `Their login ${empId} now opens ${roleOpens(next.role)} instead of ${roleOpens(before?.role) || 'its old workspace'}. They are signed out and sign in again.` })
    if (before && next.name !== before.name) effects.push({ signal: 'idle', text: `Their login shows the new name, ${next.name}.` })
    if (before && next.email !== (before.email ?? '')) effects.push({ signal: 'idle', text: `Their daily reminder email goes to ${next.email}.` })
  }
  // The machinist side: PPC's list follows the record.
  const machinistBefore = !!before && before.role === 'machinist' && before.status === 'Active' && !before.removedAt
  const machinistAfter = next.role === 'machinist' && next.status === 'Active' && !next.removed
  const machines = before?.machinist?.machines ?? []
  if (machinistBefore && !machinistAfter) {
    effects.push({ signal: 'hold', text: `They are no longer offered as a machinist in Machine settings or on the Job floor.${machines.length ? ` They run ${machines.join(', ')}: PPC picks someone else for ${machines.length === 1 ? 'it' : 'them'}.` : ''}` })
  } else if (machinistBefore && machinistAfter && before && next.name !== before.name) {
    effects.push({ signal: 'idle', text: 'Parts PPC assigned to them show the new name.' })
  } else if (!machinistBefore && machinistAfter) {
    effects.push(before?.machinist?.skills.length
      ? { signal: 'done', text: 'They are offered as a machinist again, with the skills PPC set.' }
      : { signal: 'todo', text: 'They join PPC\'s machinists with no skills yet; PPC sets their skills.' })
  }
  return effects
}

/** The record's name from the form, as it will be saved. */
export const nameOf = (fields: EmployeeFields) => fullName(cleanEmployee(fields))
