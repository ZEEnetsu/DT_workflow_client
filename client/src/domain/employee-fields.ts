import { cleanEmail, cleanLine, cleanText, emailIssue, empIdIssue, lineIssue, LIMITS, phoneIssue, textIssue } from './input-rules'

/** One person in the Director's employee records (server: EmployeeRecord). Deleted records stay for history. */
export interface Employee {
  id: string; empId: string; name: string; role: string; email?: string; phone?: string; address?: string
  status: 'Active' | 'On hold'; revision: number
  addedAt: string; addedBy: string; updatedAt?: string; updatedBy?: string
  heldAt?: string; heldBy?: string
  removedAt?: string; removedBy?: string; restoredAt?: string; restoredBy?: string
}

/** What the Director types in the add / edit form. The EMP Id is typed once and never changes. */
export interface EmployeeFields { empId: string; name: string; role: string; email: string; phone: string; address: string }
export type EmployeeIssues = Partial<Record<keyof EmployeeFields, string>>

/** Common roles offered while typing; any other role can be written in. */
export const ROLE_SUGGESTIONS = ['Machinist', 'Helper', 'Designer', 'PPC', 'Quality', 'Assembly', 'Electrical', 'Purchase', 'Stores', 'Supervisor', 'Accounts', 'Office'] as const

export const emptyEmployee = (): EmployeeFields => ({ empId: '', name: '', role: '', email: '', phone: '', address: '' })
export const employeeFieldsOf = (employee: Employee): EmployeeFields => ({ empId: employee.empId, name: employee.name, role: employee.role, email: employee.email ?? '', phone: employee.phone ?? '', address: employee.address ?? '' })
/** The form as the server will store it. */
export const cleanEmployee = (fields: EmployeeFields): EmployeeFields => ({ empId: fields.empId.normalize('NFC').trim(), name: cleanLine(fields.name), role: cleanLine(fields.role), email: cleanEmail(fields.email), phone: cleanLine(fields.phone), address: cleanText(fields.address) })

/**
 * The server's checks and messages: EMP Id, name and role required; email, phone and address checked once filled in.
 * `others` are the records already saved (deleted ones included): an EMP Id is used once, in any case.
 */
export function employeeIssues(fields: EmployeeFields, others: readonly Employee[] = [], own?: string): EmployeeIssues {
  const issues: EmployeeIssues = {}
  const id = empIdIssue(fields.empId)
  const taken = !id && others.find((person) => person.id !== own && person.empId.toLowerCase() === fields.empId.trim().toLowerCase())
  if (id) issues.empId = id
  else if (taken) issues.empId = `EMP Id ${taken.empId} already belongs to ${taken.name}${taken.removedAt ? ' (deleted)' : ''}. Each EMP Id is used once.`
  const name = lineIssue('Name', fields.name, { min: 1, max: LIMITS.name })
  if (name) issues.name = name
  const role = lineIssue('Role', fields.role, { min: 2, max: LIMITS.role })
  if (role) issues.role = role
  const email = emailIssue(fields.email)
  if (email) issues.email = email
  const phone = phoneIssue(fields.phone)
  if (phone) issues.phone = phone
  const address = textIssue('Address', fields.address, { max: LIMITS.address })
  if (address) issues.address = address
  return issues
}

export const EMPLOYEE_LABELS: Record<keyof EmployeeFields, string> = { empId: 'EMP Id', name: 'Name', role: 'Role', email: 'Email', phone: 'Phone', address: 'Address' }

/** The edits an edit form would save, field by field, for the review before saving. */
export function employeeChanges(before: EmployeeFields, after: EmployeeFields): { field: keyof EmployeeFields; label: string; before: string; after: string }[] {
  const a = cleanEmployee(before), b = cleanEmployee(after)
  return (Object.keys(EMPLOYEE_LABELS) as (keyof EmployeeFields)[]).filter((field) => a[field] !== b[field]).map((field) => ({ field, label: EMPLOYEE_LABELS[field], before: a[field], after: b[field] }))
}
